"""Conversation and messaging service."""
from datetime import datetime, timezone
from typing import List, Optional, Dict, Any, Tuple
from bson import ObjectId
from pymongo.errors import DuplicateKeyError
from app.core.database import get_database
from app.core.exceptions import (
    NotFoundError,
    ForbiddenError,
    ConflictError,
    ValidationError,
)
from app.models.messaging import ConversationType, MessageType, DeliveryStatus
from app.models.contact import ContactRequestStatus, ContactStatus
from app.core.security import generate_idempotency_key
import logging

logger = logging.getLogger(__name__)

def _utc_iso(v):
    if v is None:
        return None
    if isinstance(v, str):
        return v if v.endswith("Z") or "+" in v[10:] else (v + "Z" if "T" in v else v)
    if getattr(v, "tzinfo", None) is None:
        v = v.replace(tzinfo=timezone.utc)
    return v.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"



class MessagingService:
    @staticmethod
    async def _ensure_private_chat_allowed(
        db, user_id: str, other_id: str
    ) -> None:
        blocked = await db.blocked_users.find_one(
            {
                "$or": [
                    {"blocker_id": user_id, "blocked_id": other_id},
                    {"blocker_id": other_id, "blocked_id": user_id},
                ]
            }
        )
        if blocked:
            raise ForbiddenError("Cannot message this user while blocked")

        removed = await db.contact_requests.find_one(
            {
                "cancel_reason": "contact_removed",
                "$or": [
                    {"from_user_id": user_id, "to_user_id": other_id},
                    {"from_user_id": other_id, "to_user_id": user_id},
                ],
            }
        )
        if not removed:
            return

        accepted = [
            ContactRequestStatus.ACCEPTED.value,
            ContactRequestStatus.ACCEPTED.value.upper(),
        ]
        accepted_request = await db.contact_requests.find_one(
            {
                "status": {"$in": accepted},
                "$or": [
                    {"from_user_id": user_id, "to_user_id": other_id},
                    {"from_user_id": other_id, "to_user_id": user_id},
                ],
            }
        )
        accepted_contact = await db.contacts.find_one(
            {
                "$and": [
                    {
                        "$or": [
                            {
                                "contact_status": {
                                    "$in": [
                                        ContactStatus.ACCEPTED.value,
                                        ContactStatus.ACCEPTED.value.upper(),
                                    ]
                                }
                            },
                            {
                                "status": {
                                    "$in": [
                                        ContactStatus.ACCEPTED.value,
                                        ContactStatus.ACCEPTED.value.upper(),
                                    ]
                                }
                            },
                        ]
                    },
                    {
                        "$or": [
                            {"owner_user_id": user_id, "contact_user_id": other_id},
                            {"owner_user_id": other_id, "contact_user_id": user_id},
                        ]
                    },
                ],
            }
        )
        if not accepted_request and not accepted_contact:
            raise ForbiddenError(
                "A new save request must be accepted before messaging this user"
            )

    @staticmethod
    async def get_or_create_private_conversation(
        user_id: str,
        other_username: Optional[str] = None,
        peer_user_id: Optional[str] = None,
    ) -> dict:
        db = get_database()
        other = None
        if peer_user_id and ObjectId.is_valid(peer_user_id):
            other = await db.users.find_one({"_id": ObjectId(peer_user_id)})
        if other is None and other_username:
            other = await db.users.find_one({"username": other_username.lower().strip()})
        if not other:
            raise NotFoundError("User not found")
        other_id = str(other["_id"])
        if other_id == "000000000000000000000001" or other.get("username") == "safechat":
            raise ForbiddenError("Cannot start a chat with the official SafeChat account")

        # Self-chat (notes / message yourself)
        if other_id == user_id:
            existing_self = await db.conversations.find_one(
                {
                    "conversation_type": ConversationType.PRIVATE.value,
                    "is_self": True,
                    "participant_ids": [user_id],
                }
            )
            if existing_self:
                await MessagingService._unhide_membership(
                    db, str(existing_self["_id"]), user_id
                )
                return await MessagingService._serialize_conversation(
                    existing_self, user_id
                )
            now = datetime.now(timezone.utc)
            doc = {
                "conversation_type": ConversationType.PRIVATE.value,
                "participant_ids": [user_id],
                "is_self": True,
                "group_id": None,
                "created_at": now,
                "updated_at": now,
                "last_message_at": None,
                "last_message_id": None,
                "conversation_settings": {},
            }
            result = await db.conversations.insert_one(doc)
            doc["_id"] = result.inserted_id
            return await MessagingService._serialize_conversation(doc, user_id)

        await MessagingService._ensure_private_chat_allowed(db, user_id, other_id)

        participants = sorted([user_id, other_id])
        existing = await db.conversations.find_one(
            {
                "conversation_type": ConversationType.PRIVATE.value,
                "participant_ids": participants,
                "is_self": {"$ne": True},
            }
        )
        if existing:
            await MessagingService._unhide_membership(db, str(existing["_id"]), user_id)
            return await MessagingService._serialize_conversation(existing, user_id)

        now = datetime.now(timezone.utc)
        doc = {
            "conversation_type": ConversationType.PRIVATE.value,
            "participant_ids": participants,
            "is_self": False,
            "group_id": None,
            "created_at": now,
            "updated_at": now,
            "last_message_at": None,
            "last_message_id": None,
            "conversation_settings": {},
        }
        result = await db.conversations.insert_one(doc)
        doc["_id"] = result.inserted_id
        return await MessagingService._serialize_conversation(doc, user_id)

    @staticmethod
    async def list_conversations(
        user_id: str,
        limit: int = 50,
        cursor: Optional[str] = None,
        lean: bool = False,
    ) -> dict:
        """List conversations. lean=True omits profile photos for a fast first paint.

        Batched reads (no per-row N+1): users, last messages, members, unreads.
        Prefers denormalized last_message_* fields on the conversation doc.
        """
        db = get_database()
        # Inbox is private (1:1 + notes-to-self) only — never group threads
        query: Dict[str, Any] = {
            "participant_ids": user_id,
            "conversation_type": {"$ne": ConversationType.GROUP.value},
        }
        # Cursor = conversation id to page after (older last_message_at)
        cursor_time = None
        if cursor and ObjectId.is_valid(cursor):
            cur_doc = await db.conversations.find_one(
                {"_id": ObjectId(cursor)},
                {"last_message_at": 1, "updated_at": 1},
            )
            if cur_doc:
                cursor_time = cur_doc.get("last_message_at") or cur_doc.get("updated_at")
                if cursor_time:
                    query["$or"] = [
                        {"last_message_at": {"$lt": cursor_time}},
                        {
                            "last_message_at": cursor_time,
                            "_id": {"$lt": ObjectId(cursor)},
                        },
                    ]

        hidden_ids: set = set()
        async for mem in db.conversation_members.find(
            {"user_id": user_id, "hidden": True},
            {"conversation_id": 1},
        ):
            cid = mem.get("conversation_id")
            if cid:
                hidden_ids.add(str(cid))

        cursor_q = (
            db.conversations.find(query)
            .sort([("last_message_at", -1), ("updated_at", -1)])
            .limit(min(limit * 2, 200))
        )
        convs: list = []
        async for conv in cursor_q:
            cid = str(conv["_id"])
            if cid in hidden_ids:
                continue
            if conv.get("conversation_type") == ConversationType.GROUP.value or conv.get("group_id"):
                continue
            settings = conv.get("conversation_settings") or {}
            user_settings = settings.get(user_id, {}) if isinstance(settings, dict) else {}
            if user_settings.get("hidden") or user_settings.get("deleted"):
                continue
            convs.append(conv)
            if len(convs) >= min(limit, 100):
                break

        if not convs:
            return {"conversations": [], "next_cursor": None}

        # ---- batch users ----
        user_projection = (
            {"username": 1, "display_name": 1}
            if lean
            else {"username": 1, "display_name": 1, "profile_photo": 1}
        )
        pid_oids = []
        seen_pids = set()
        for conv in convs:
            for pid in conv.get("participant_ids", []):
                sp = str(pid)
                if sp in seen_pids or not ObjectId.is_valid(sp):
                    continue
                seen_pids.add(sp)
                pid_oids.append(ObjectId(sp))
        users_by_id: Dict[str, dict] = {}
        if pid_oids:
            async for u in db.users.find({"_id": {"$in": pid_oids}}, user_projection):
                users_by_id[str(u["_id"])] = u

        # ---- batch last messages only when denormalized preview missing ----
        need_lm: list = []
        for conv in convs:
            if conv.get("last_message_preview") is not None or not conv.get("last_message_id"):
                continue
            mid = str(conv["last_message_id"])
            if ObjectId.is_valid(mid):
                need_lm.append(ObjectId(mid))
        last_msgs: Dict[str, dict] = {}
        if need_lm:
            async for m in db.messages.find({"_id": {"$in": need_lm}}):
                last_msgs[str(m["_id"])] = m

        # ---- batch member rows (pinned + unread_count) ----
        cids = [str(c["_id"]) for c in convs]
        members_by_cid: Dict[str, dict] = {}
        async for mem in db.conversation_members.find(
            {"user_id": user_id, "conversation_id": {"$in": cids}},
            {"conversation_id": 1, "pinned": 1, "unread_count": 1},
        ):
            members_by_cid[str(mem.get("conversation_id"))] = mem

        # ---- unread fallback only for rows without stored unread_count ----
        need_unread = [
            cid for cid in cids
            if members_by_cid.get(cid) is None or "unread_count" not in (members_by_cid.get(cid) or {})
        ]
        unread_by_cid: Dict[str, int] = {}
        for cid, mem in members_by_cid.items():
            if "unread_count" in mem:
                unread_by_cid[cid] = int(mem.get("unread_count") or 0)
        if need_unread:
            pipeline = [
                {
                    "$match": {
                        "user_id": user_id,
                        "conversation_id": {"$in": need_unread},
                        "read_at": None,
                    }
                },
                {"$group": {"_id": "$conversation_id", "n": {"$sum": 1}}},
            ]
            async for row in db.message_receipts.aggregate(pipeline):
                unread_by_cid[str(row["_id"])] = int(row.get("n") or 0)

        items = []
        for conv in convs:
            items.append(
                await MessagingService._serialize_conversation(
                    conv,
                    user_id,
                    lean=lean,
                    users_by_id=users_by_id,
                    last_msgs=last_msgs,
                    members_by_cid=members_by_cid,
                    unread_by_cid=unread_by_cid,
                )
            )
        next_cursor = items[-1]["id"] if items and len(items) >= min(limit, 100) else None
        return {"conversations": items, "next_cursor": next_cursor}

    @staticmethod
    async def _unhide_membership(db, conversation_id: str, user_id: str) -> None:
        """Clear hidden/deleted flags so a reopened chat appears again."""
        now = datetime.now(timezone.utc)
        await db.conversation_members.update_one(
            {"conversation_id": conversation_id, "user_id": user_id},
            {
                "$set": {"hidden": False, "updated_at": now},
                "$unset": {"deleted_at": ""},
                "$setOnInsert": {
                    "conversation_id": conversation_id,
                    "user_id": user_id,
                    "created_at": now,
                },
            },
            upsert=True,
        )
        if ObjectId.is_valid(conversation_id):
            await db.conversations.update_one(
                {"_id": ObjectId(conversation_id)},
                {
                    "$set": {
                        f"conversation_settings.{user_id}.hidden": False,
                        "updated_at": now,
                    },
                    "$unset": {
                        f"conversation_settings.{user_id}.deleted_at": "",
                    },
                },
            )

    @staticmethod
    async def delete_conversation(conversation_id: str, user_id: str) -> None:
        """Delete a conversation thread for the current user.

        - Verifies membership
        - Marks conversation_members.hidden + deleted_at
        - Flags conversation_settings[user].hidden
        - Hard-deletes messages, receipts, and reactions for private chats
        - For group chats: only hides for this user (does not wipe group history)
        """
        db = get_database()
        if not ObjectId.is_valid(conversation_id):
            raise ValidationError("Invalid conversation id")

        conv = await db.conversations.find_one({"_id": ObjectId(conversation_id)})
        if not conv:
            raise NotFoundError("Conversation not found")
        if user_id not in [str(p) for p in conv.get("participant_ids", [])]:
            raise ForbiddenError("Not a participant")

        now = datetime.now(timezone.utc)
        cid = str(conv["_id"])

        await db.conversation_members.update_one(
            {"conversation_id": cid, "user_id": user_id},
            {
                "$set": {
                    "hidden": True,
                    "deleted_at": now,
                    "updated_at": now,
                },
                "$setOnInsert": {
                    "conversation_id": cid,
                    "user_id": user_id,
                    "created_at": now,
                },
            },
            upsert=True,
        )

        await db.conversations.update_one(
            {"_id": conv["_id"]},
            {
                "$set": {
                    f"conversation_settings.{user_id}.hidden": True,
                    f"conversation_settings.{user_id}.deleted_at": now,
                    "updated_at": now,
                }
            },
        )

        conv_type = conv.get("conversation_type")
        is_private = conv_type == ConversationType.PRIVATE.value or conv_type == "private"
        is_self = bool(conv.get("is_self"))

        if is_private or is_self:
            msg_ids: List[str] = []
            async for m in db.messages.find({"conversation_id": cid}, {"_id": 1}):
                msg_ids.append(str(m["_id"]))

            if msg_ids:
                oid_list = [ObjectId(mid) for mid in msg_ids if ObjectId.is_valid(mid)]
                if oid_list:
                    await db.messages.delete_many({"_id": {"$in": oid_list}})
                await db.message_receipts.delete_many({"conversation_id": cid})
                await db.message_reactions.delete_many({"message_id": {"$in": msg_ids}})
            else:
                await db.messages.delete_many({"conversation_id": cid})
                await db.message_receipts.delete_many({"conversation_id": cid})

            await db.conversations.update_one(
                {"_id": conv["_id"]},
                {
                    "$set": {
                        "last_message_id": None,
                        "last_message_at": None,
                        "updated_at": now,
                    }
                },
            )

        logger.info(
            "conversation deleted user=%s conversation=%s type=%s hard=%s",
            user_id,
            cid,
            conv_type,
            is_private or is_self,
        )

    @staticmethod
    async def get_conversation(conversation_id: str, user_id: str) -> dict:
        db = get_database()
        if not ObjectId.is_valid(conversation_id):
            raise ValidationError("Invalid conversation id")
        conv = await db.conversations.find_one({"_id": ObjectId(conversation_id)})
        if not conv:
            raise NotFoundError("Conversation not found")
        if user_id not in conv.get("participant_ids", []):
            raise ForbiddenError("Not a participant")
        return await MessagingService._serialize_conversation(conv, user_id)

    @staticmethod
    async def send_message(
        conversation_id: str,
        sender_id: str,
        content: Optional[str] = None,
        message_type: str = "text",
        reply_to_message_id: Optional[str] = None,
        media_attachments: Optional[List[Dict]] = None,
        idempotency_key: Optional[str] = None,
    ) -> dict:
        db = get_database()
        if not ObjectId.is_valid(conversation_id):
            raise ValidationError("Invalid conversation id")
        conv = await db.conversations.find_one({"_id": ObjectId(conversation_id)})
        if not conv:
            raise NotFoundError("Conversation not found")
        if sender_id not in conv.get("participant_ids", []):
            raise ForbiddenError("Not a participant")
        # Official SafeChat threads are one-way — users cannot reply
        if conv.get("is_official") and str(sender_id) != "000000000000000000000001":
            raise ForbiddenError("You cannot reply to official SafeChat messages")
        if (
            conv.get("conversation_type") == ConversationType.PRIVATE.value
            and not conv.get("is_self")
        ):
            other_ids = [
                str(participant)
                for participant in conv.get("participant_ids", [])
                if str(participant) != str(sender_id)
            ]
            if other_ids:
                await MessagingService._ensure_private_chat_allowed(
                    db, sender_id, other_ids[0]
                )

        # Idempotency
        if idempotency_key:
            existing = await db.messages.find_one(
                {
                    "idempotency_key": idempotency_key,
                    "conversation_id": conversation_id,
                    "sender_id": sender_id,
                }
            )
            if existing:
                return await MessagingService._serialize_message(existing)

        try:
            mt = MessageType(message_type)
        except ValueError:
            raise ValidationError(f"Invalid message_type: {message_type}")

        if mt == MessageType.TEXT and not content:
            raise ValidationError("Text messages require content")

        reply_to_text = None
        if reply_to_message_id:
            if not ObjectId.is_valid(reply_to_message_id):
                raise ValidationError("Invalid reply_to_message_id")
            reply = await db.messages.find_one(
                {"_id": ObjectId(reply_to_message_id), "conversation_id": conversation_id}
            )
            if not reply:
                raise NotFoundError("Reply target message not found")
            # Snapshot preview so both sides can render without a second fetch
            if reply.get("deleted_at"):
                reply_to_text = "Original message"
            else:
                body = (reply.get("content") or "").strip()
                if body:
                    # Strip status-reply encoding markers for preview
                    if body.startswith("⟦status⟧"):
                        import re
                        m = re.match(r"⟦status⟧(.*?)⟦t⟧(.*?)⟦/⟧(.*)", body, re.DOTALL)
                        body = (m.group(3) if m else body) or "Status"
                    reply_to_text = body[:180]
                elif reply.get("media_attachments"):
                    reply_to_text = "📷 Photo"
                else:
                    reply_to_text = "Message"

        now = datetime.now(timezone.utc)
        msg = {
            "conversation_id": conversation_id,
            "sender_id": sender_id,
            "message_type": mt.value,
            "content": content,
            "media_attachments": media_attachments or [],
            "reply_to_message_id": reply_to_message_id,
            "reply_to_text": reply_to_text,
            "forwarded_from": None,
            "created_at": now,
            "updated_at": now,
            "deleted_at": None,
            "delivery_status": DeliveryStatus.SENT.value,
            "idempotency_key": idempotency_key or generate_idempotency_key(),
            "edited": False,
        }
        try:
            result = await db.messages.insert_one(msg)
        except DuplicateKeyError:
            existing = await db.messages.find_one(
                {
                    "idempotency_key": msg["idempotency_key"],
                    "conversation_id": conversation_id,
                    "sender_id": sender_id,
                }
            )
            if existing:
                return await MessagingService._serialize_message(existing)
            raise ConflictError("Idempotency key has already been used")
        msg_id = str(result.inserted_id)
        msg["_id"] = result.inserted_id

        # Denormalized inbox preview (list path avoids loading messages)
        preview = (content or "").strip()
        if preview.startswith("⟦status⟧"):
            preview = "Status reply"
        if not preview:
            atts = media_attachments or []
            if mt == MessageType.IMAGE or any(
                (a or {}).get("type") == "image" for a in atts
            ):
                preview = "📷 Photo"
            elif any(
                str((a or {}).get("mime_type") or (a or {}).get("type") or "").startswith("audio")
                or str((a or {}).get("name") or "").lower().endswith(
                    (".webm", ".ogg", ".mp3", ".m4a", ".wav", ".aac")
                )
                for a in atts
            ):
                preview = "🎤 Voice note"
            elif atts or mt == MessageType.FILE:
                preview = "📎 Attachment"
            else:
                preview = ""
        preview = preview[:180]

        await db.conversations.update_one(
            {"_id": ObjectId(conversation_id)},
            {
                "$set": {
                    "last_message_at": now,
                    "last_message_id": msg_id,
                    "last_message_preview": preview,
                    "last_message_type": mt.value,
                    "last_message_sender_id": sender_id,
                    "last_message_status": DeliveryStatus.SENT.value,
                    "updated_at": now,
                }
            },
        )

        # Receipts for other participants + bump denormalized unread
        for pid in conv["participant_ids"]:
            if pid != sender_id:
                await db.message_receipts.update_one(
                    {"message_id": msg_id, "user_id": pid},
                    {
                        "$setOnInsert": {
                            "message_id": msg_id,
                            "user_id": pid,
                            "conversation_id": conversation_id,
                            "delivered_at": None,
                            "read_at": None,
                            "created_at": now,
                        }
                    },
                    upsert=True,
                )
                await db.conversation_members.update_one(
                    {"conversation_id": conversation_id, "user_id": pid},
                    {
                        "$inc": {"unread_count": 1},
                        "$set": {"updated_at": now},
                        "$setOnInsert": {
                            "conversation_id": conversation_id,
                            "user_id": pid,
                            "hidden": False,
                            "pinned": False,
                            "created_at": now,
                        },
                    },
                    upsert=True,
                )

        await db.user_activity_logs.insert_one(
            {
                "user_id": sender_id,
                "event_type": "message",
                "action": "sent",
                "resource_type": "message",
                "resource_id": msg_id,
                "timestamp": now,
                "metadata": {"conversation_id": conversation_id},
            }
        )
        serialized = await MessagingService._serialize_message(msg)
        # Live push to other participants (minimal packet)
        try:
            from app.websocket.manager import manager, packet_msg
            await manager.send_users(
                list(conv.get("participant_ids") or []),
                packet_msg(conversation_id, serialized),
                exclude=sender_id,
            )
        except Exception:
            logger.debug("ws fan-out failed for msg %s", msg_id, exc_info=True)
        return serialized

    @staticmethod
    async def get_messages(
        conversation_id: str,
        user_id: str,
        limit: int = 50,
        before_id: Optional[str] = None,
        after_id: Optional[str] = None,
    ) -> dict:
        """Load messages for a thread — batched, no per-row N+1.

        - before_id: page older history (scroll up)
        - after_id: delta sync — only messages newer than the client's cached tip
        """
        db = get_database()
        if not ObjectId.is_valid(conversation_id):
            raise ValidationError("Invalid conversation id")
        conv = await db.conversations.find_one({"_id": ObjectId(conversation_id)})
        if not conv:
            raise NotFoundError("Conversation not found")
        if user_id not in conv.get("participant_ids", []):
            raise ForbiddenError("Not a participant")

        page_limit = min(max(int(limit or 25), 1), 50)
        query: Dict[str, Any] = {"conversation_id": conversation_id}
        is_delta = bool(after_id and ObjectId.is_valid(after_id))
        if is_delta:
            query["_id"] = {"$gt": ObjectId(after_id)}
            cursor = db.messages.find(query).sort("created_at", 1).limit(page_limit)
        else:
            if before_id and ObjectId.is_valid(before_id):
                query["_id"] = {"$lt": ObjectId(before_id)}
            cursor = db.messages.find(query).sort("created_at", -1).limit(page_limit)

        raw: list = []
        async for m in cursor:
            raw.append(m)

        if not is_delta:
            raw.reverse()  # chronological

        # Bulk-mark delivered for peer messages (one write path, not N sequential upserts)
        now = datetime.now(timezone.utc)
        peer_ids = [
            str(m["_id"])
            for m in raw
            if m.get("sender_id") != user_id and m.get("_id")
        ]
        if peer_ids:
            try:
                ops = []
                from pymongo import UpdateOne
                for mid in peer_ids:
                    ops.append(
                        UpdateOne(
                            {"message_id": mid, "user_id": user_id},
                            {
                                "$set": {"delivered_at": now},
                                "$setOnInsert": {
                                    "message_id": mid,
                                    "user_id": user_id,
                                    "conversation_id": conversation_id,
                                    "read_at": None,
                                    "created_at": now,
                                },
                            },
                            upsert=True,
                        )
                    )
                if ops:
                    await db.message_receipts.bulk_write(ops, ordered=False)
            except Exception:
                logger.debug("bulk delivered mark failed", exc_info=True)

        messages = await MessagingService._serialize_messages_batch(raw, viewer_id=user_id)

        next_cursor = None
        if not is_delta and messages and len(messages) >= page_limit:
            next_cursor = messages[0]["id"]
        newest_id = messages[-1]["id"] if messages else None
        return {
            "messages": messages,
            "next_cursor": next_cursor,
            "newest_id": newest_id,
        }

    @staticmethod
    async def _serialize_messages_batch(
        msgs: list, viewer_id: Optional[str] = None
    ) -> list:
        """Serialize many messages with batched lookups (senders, reactions, receipts)."""
        if not msgs:
            return []
        db = get_database()
        sender_oids = []
        seen_senders = set()
        msg_ids: list = []
        for m in msgs:
            mid = str(m.get("_id") or "")
            if mid:
                msg_ids.append(mid)
            sid = str(m.get("sender_id") or "")
            if sid and ObjectId.is_valid(sid) and sid not in seen_senders:
                seen_senders.add(sid)
                sender_oids.append(ObjectId(sid))

        senders: Dict[str, dict] = {}
        if sender_oids:
            async for u in db.users.find(
                {"_id": {"$in": sender_oids}},
                {"username": 1, "display_name": 1},
            ):
                senders[str(u["_id"])] = u

        # Reactions for page
        reactions_by_mid: Dict[str, list] = {mid: [] for mid in msg_ids}
        if msg_ids:
            async for r in db.message_reactions.find({"message_id": {"$in": msg_ids}}):
                mid = str(r.get("message_id") or "")
                if mid in reactions_by_mid:
                    reactions_by_mid[mid].append(
                        {"emoji": r.get("emoji"), "user_id": r.get("user_id")}
                    )

        # Receipts only needed for viewer's own sends (tick state)
        own_mids = [
            str(m["_id"])
            for m in msgs
            if viewer_id and str(m.get("sender_id") or "") == str(viewer_id)
        ]
        receipt_state: Dict[str, str] = {}
        if own_mids:
            async for r in db.message_receipts.find({"message_id": {"$in": own_mids}}):
                mid = str(r.get("message_id") or "")
                if r.get("read_at"):
                    receipt_state[mid] = DeliveryStatus.READ.value
                elif r.get("delivered_at") and receipt_state.get(mid) != DeliveryStatus.READ.value:
                    receipt_state[mid] = DeliveryStatus.DELIVERED.value
                elif mid not in receipt_state:
                    receipt_state[mid] = DeliveryStatus.SENT.value

        out = []
        for m in msgs:
            mid = str(m["_id"])
            sender = senders.get(str(m.get("sender_id") or ""))
            status = m.get("delivery_status", DeliveryStatus.SENT.value)
            if viewer_id and str(m.get("sender_id") or "") == str(viewer_id):
                status = receipt_state.get(mid) or status
            out.append(
                {
                    "id": mid,
                    "conversation_id": m.get("conversation_id"),
                    "sender_id": m.get("sender_id"),
                    "sender_username": sender.get("username") if sender else None,
                    "sender_display_name": sender.get("display_name") if sender else None,
                    "message_type": m.get("message_type"),
                    "content": None if m.get("deleted_at") else m.get("content"),
                    "media_attachments": []
                    if m.get("deleted_at")
                    else (m.get("media_attachments") or []),
                    "reply_to_message_id": m.get("reply_to_message_id"),
                    "reply_to_text": m.get("reply_to_text"),
                    "forwarded_from": m.get("forwarded_from"),
                    "created_at": _utc_iso(m.get("created_at")),
                    "updated_at": m["updated_at"].isoformat()
                    if m.get("updated_at")
                    else None,
                    "deleted_at": m["deleted_at"].isoformat()
                    if m.get("deleted_at")
                    else None,
                    "delivery_status": status,
                    "edited": bool(m.get("edited")),
                    "client_key": m.get("idempotency_key") or m.get("client_key"),
                    "reactions": reactions_by_mid.get(mid) or [],
                }
            )
        return out

    @staticmethod
    async def edit_message(message_id: str, user_id: str, content: str) -> dict:
        db = get_database()
        if not ObjectId.is_valid(message_id):
            raise ValidationError("Invalid message id")
        msg = await db.messages.find_one({"_id": ObjectId(message_id)})
        if not msg or msg.get("deleted_at"):
            raise NotFoundError("Message not found")
        if msg["sender_id"] != user_id:
            raise ForbiddenError("Can only edit your own messages")
        if msg["message_type"] != MessageType.TEXT.value:
            raise ValidationError("Only text messages can be edited")

        now = datetime.now(timezone.utc)
        await db.messages.update_one(
            {"_id": ObjectId(message_id)},
            {"$set": {"content": content, "updated_at": now, "edited": True}},
        )
        msg["content"] = content
        msg["updated_at"] = now
        msg["edited"] = True
        serialized = await MessagingService._serialize_message(msg)
        # Fan-out edit so recipients update in place
        try:
            from app.websocket.manager import manager, packet_edit
            conv_id = str(msg["conversation_id"])
            payload = packet_edit(conv_id, str(msg["_id"]), content, user_id)
            for pid in (await db.conversations.find_one({"_id": ObjectId(conv_id)}) or {}).get("participant_ids", []):
                if str(pid) != str(user_id):
                    await manager.send_user(str(pid), payload)
        except Exception:
            pass
        return serialized

    @staticmethod
    async def delete_message(message_id: str, user_id: str) -> None:
        db = get_database()
        if not ObjectId.is_valid(message_id):
            raise ValidationError("Invalid message id")
        msg = await db.messages.find_one({"_id": ObjectId(message_id)})
        if not msg or msg.get("deleted_at"):
            raise NotFoundError("Message not found")
        if msg["sender_id"] != user_id:
            raise ForbiddenError("Can only delete your own messages")

        now = datetime.now(timezone.utc)
        await db.messages.update_one(
            {"_id": ObjectId(message_id)},
            {"$set": {"deleted_at": now, "content": None, "updated_at": now}},
        )

    @staticmethod
    async def mark_delivered(message_id: str, user_id: str) -> None:
        db = get_database()
        if not ObjectId.is_valid(message_id):
            raise ValidationError("Invalid message id")
        now = datetime.now(timezone.utc)
        await db.message_receipts.update_one(
            {"message_id": message_id, "user_id": user_id},
            {"$set": {"delivered_at": now}},
            upsert=True,
        )
        # Promote aggregate status if not already read
        msg = await db.messages.find_one({"_id": ObjectId(message_id)})
        if not msg:
            return
        current = msg.get("delivery_status")
        if current != DeliveryStatus.READ.value:
            await db.messages.update_one(
                {"_id": ObjectId(message_id)},
                {"$set": {"delivery_status": DeliveryStatus.DELIVERED.value, "updated_at": now}},
            )
        # Notify sender only
        try:
            from app.websocket.manager import manager, packet_rcpt
            sender_id = msg.get("sender_id")
            conv_id = msg.get("conversation_id")
            if sender_id and sender_id != user_id and conv_id:
                await manager.send_user(
                    sender_id,
                    packet_rcpt(conv_id, message_id, DeliveryStatus.DELIVERED.value),
                )
        except Exception:
            logger.debug("ws delivered notify failed for %s", message_id, exc_info=True)

    @staticmethod
    async def mark_read(conversation_id: str, user_id: str, up_to_message_id: Optional[str] = None) -> int:
        db = get_database()
        if not ObjectId.is_valid(conversation_id):
            raise ValidationError("Invalid conversation id")
        conv = await db.conversations.find_one({"_id": ObjectId(conversation_id)})
        if not conv or user_id not in conv.get("participant_ids", []):
            raise ForbiddenError("Not a participant")

        now = datetime.now(timezone.utc)
        query: Dict[str, Any] = {
            "conversation_id": conversation_id,
            "user_id": user_id,
            "read_at": None,
        }
        if up_to_message_id and ObjectId.is_valid(up_to_message_id):
            # mark all up to that message (by creation order is complex; mark all for simplicity)
            pass
        result = await db.message_receipts.update_many(
            query, {"$set": {"read_at": now, "delivered_at": now}}
        )
        # Denormalized unread badge
        await db.conversation_members.update_one(
            {"conversation_id": conversation_id, "user_id": user_id},
            {"$set": {"unread_count": 0, "updated_at": now}},
        )
        # Flip message.delivery_status so sender ticks update on poll
        if result.modified_count or result.matched_count:
            msg_ids = []
            async for r in db.message_receipts.find(
                {"conversation_id": conversation_id, "user_id": user_id, "read_at": {"$ne": None}}
            ):
                msg_ids.append(r["message_id"])
            if msg_ids:
                oids = [ObjectId(i) for i in msg_ids if ObjectId.is_valid(i)]
                if oids:
                    await db.messages.update_many(
                        {"_id": {"$in": oids}, "sender_id": {"$ne": user_id}},
                        {"$set": {"delivery_status": DeliveryStatus.READ.value}},
                    )
                    # Live receipt packets to each distinct sender
                    try:
                        from app.websocket.manager import manager, packet_rcpt
                        async for m in db.messages.find(
                            {"_id": {"$in": oids}, "sender_id": {"$ne": user_id}},
                            {"sender_id": 1, "conversation_id": 1},
                        ):
                            sid = m.get("sender_id")
                            cid = m.get("conversation_id") or conversation_id
                            mid = str(m["_id"])
                            if sid:
                                await manager.send_user(
                                    sid,
                                    packet_rcpt(cid, mid, DeliveryStatus.READ.value),
                                )
                    except Exception:
                        logger.debug("ws read notify failed", exc_info=True)
        return result.modified_count

    @staticmethod
    async def forward_message(
        message_id: str,
        user_id: str,
        to_conversation_id: str,
    ) -> dict:
        """Copy a message into another conversation the user belongs to."""
        db = get_database()
        if not ObjectId.is_valid(message_id) or not ObjectId.is_valid(to_conversation_id):
            raise ValidationError("Invalid id")
        src = await db.messages.find_one({"_id": ObjectId(message_id), "deleted_at": None})
        if not src:
            raise NotFoundError("Message not found")
        src_conv = await db.conversations.find_one({"_id": ObjectId(src["conversation_id"])})
        if not src_conv or user_id not in src_conv.get("participant_ids", []):
            raise ForbiddenError("Not a participant")
        dest = await db.conversations.find_one({"_id": ObjectId(to_conversation_id)})
        if not dest or user_id not in dest.get("participant_ids", []):
            raise ForbiddenError("Not a participant of destination")

        now = datetime.now(timezone.utc)
        msg = {
            "conversation_id": to_conversation_id,
            "sender_id": user_id,
            "message_type": src.get("message_type") or "text",
            "content": src.get("content"),
            "media_attachments": src.get("media_attachments") or [],
            "reply_to_message_id": None,
            "forwarded_from": {
                "message_id": message_id,
                "conversation_id": src["conversation_id"],
                "sender_id": src.get("sender_id"),
            },
            "created_at": now,
            "updated_at": now,
            "deleted_at": None,
            "delivery_status": DeliveryStatus.SENT.value,
            "edited": False,
            "idempotency_key": None,
        }
        result = await db.messages.insert_one(msg)
        msg_id = str(result.inserted_id)
        await db.conversations.update_one(
            {"_id": ObjectId(to_conversation_id)},
            {
                "$set": {
                    "last_message_id": msg_id,
                    "last_message_at": now,
                    "updated_at": now,
                }
            },
        )
        for pid in dest["participant_ids"]:
            if pid != user_id:
                await db.message_receipts.update_one(
                    {"message_id": msg_id, "user_id": pid},
                    {
                        "$setOnInsert": {
                            "message_id": msg_id,
                            "user_id": pid,
                            "conversation_id": to_conversation_id,
                            "delivered_at": None,
                            "read_at": None,
                            "created_at": now,
                        }
                    },
                    upsert=True,
                )
        msg["_id"] = result.inserted_id
        return await MessagingService._serialize_message(msg, viewer_id=user_id)

    @staticmethod
    async def react_to_message(message_id: str, user_id: str, emoji: str) -> dict:
        db = get_database()
        if not ObjectId.is_valid(message_id):
            raise ValidationError("Invalid message id")
        msg = await db.messages.find_one({"_id": ObjectId(message_id), "deleted_at": None})
        if not msg:
            raise NotFoundError("Message not found")
        conv = await db.conversations.find_one({"_id": ObjectId(msg["conversation_id"])})
        if not conv or user_id not in conv.get("participant_ids", []):
            raise ForbiddenError("Not a participant")

        now = datetime.now(timezone.utc)
        # Official threads: only thumbs up / fist bump / thumbs down
        is_official = bool(msg.get("is_official") or (conv or {}).get("is_official"))
        allowed = msg.get("allowed_reactions") or ["👍", "👊", "👎"]
        if is_official and emoji not in allowed:
            raise ValidationError("This reaction is not allowed on official messages")

        # One reaction per user: remove previous then set new
        prev = await db.message_reactions.find_one(
            {"message_id": message_id, "user_id": user_id}
        )
        prev_emoji = prev.get("emoji") if prev else None
        await db.message_reactions.delete_many({"message_id": message_id, "user_id": user_id})
        await db.message_reactions.insert_one(
            {
                "message_id": message_id,
                "user_id": user_id,
                "emoji": emoji,
                "created_at": now,
            }
        )
        # Roll up feedback on the official communication document
        comm_id = msg.get("official_communication_id")
        if is_official and comm_id:
            try:
                from app.services.communication_service import CommunicationService
                if prev_emoji and prev_emoji != emoji:
                    await CommunicationService.record_reaction(str(comm_id), prev_emoji, -1)
                if not prev_emoji or prev_emoji != emoji:
                    await CommunicationService.record_reaction(str(comm_id), emoji, 1)
            except Exception:
                pass
        try:
            from app.websocket.manager import manager, packet_react
            conv_id = str(msg["conversation_id"])
            payload = packet_react(conv_id, message_id, emoji, user_id, removed=False)
            for pid in (conv or {}).get("participant_ids", []):
                await manager.send_user(str(pid), payload)
        except Exception:
            pass
        return {"message_id": message_id, "emoji": emoji, "user_id": user_id}

    @staticmethod
    async def remove_reaction(message_id: str, user_id: str, emoji: str) -> None:
        db = get_database()
        msg = await db.messages.find_one({"_id": ObjectId(message_id)}) if ObjectId.is_valid(message_id) else None
        await db.message_reactions.delete_one(
            {"message_id": message_id, "user_id": user_id, "emoji": emoji}
        )
        if msg:
            try:
                from app.websocket.manager import manager, packet_react
                conv_id = str(msg["conversation_id"])
                payload = packet_react(conv_id, message_id, emoji, user_id, removed=True)
                conv = await db.conversations.find_one({"_id": ObjectId(conv_id)})
                for pid in (conv or {}).get("participant_ids", []):
                    await manager.send_user(str(pid), payload)
            except Exception:
                pass

    @staticmethod
    async def _serialize_message(msg: dict, viewer_id: Optional[str] = None) -> dict:
        db = get_database()
        sender = await db.users.find_one({"_id": ObjectId(msg["sender_id"])}) if msg.get("sender_id") and ObjectId.is_valid(msg["sender_id"]) else None
        msg_id = str(msg["_id"])
        status = msg.get("delivery_status", DeliveryStatus.SENT.value)

        # Derive status from receipts so the sender sees delivered/read ticks
        if viewer_id and msg.get("sender_id") == viewer_id:
            receipts = []
            async for r in db.message_receipts.find({"message_id": msg_id}):
                receipts.append(r)
            if receipts:
                if any(r.get("read_at") for r in receipts):
                    status = DeliveryStatus.READ.value
                elif any(r.get("delivered_at") for r in receipts):
                    status = DeliveryStatus.DELIVERED.value
                else:
                    status = DeliveryStatus.SENT.value
            # Keep message document roughly in sync for list previews
            if status != msg.get("delivery_status"):
                await db.messages.update_one(
                    {"_id": msg["_id"]},
                    {"$set": {"delivery_status": status}},
                )

        reactions = msg.get("_reactions")
        if reactions is None:
            reactions = []
            async for r in db.message_reactions.find({"message_id": msg_id}):
                reactions.append({"emoji": r.get("emoji"), "user_id": r.get("user_id")})

        return {
            "id": msg_id,
            "conversation_id": msg["conversation_id"],
            "sender_id": msg["sender_id"],
            "sender_username": sender["username"] if sender else None,
            "sender_display_name": sender["display_name"] if sender else None,
            "message_type": msg["message_type"],
            "content": None if msg.get("deleted_at") else msg.get("content"),
            "media_attachments": [] if msg.get("deleted_at") else (msg.get("media_attachments") or []),
            "reply_to_message_id": msg.get("reply_to_message_id"),
            "reply_to_text": msg.get("reply_to_text"),
            "forwarded_from": msg.get("forwarded_from"),
            "created_at": _utc_iso(msg.get("created_at")),
            "updated_at": msg["updated_at"].isoformat() if msg.get("updated_at") else None,
            "deleted_at": msg["deleted_at"].isoformat() if msg.get("deleted_at") else None,
            "deleted": bool(msg.get("deleted_at")),
            "delivery_status": status,
            "client_key": msg.get("idempotency_key"),
            "edited": msg.get("edited", False),
            "reactions": reactions,
        }

    @staticmethod
    async def _serialize_conversation(
        conv: dict,
        viewer_id: str,
        lean: bool = False,
        *,
        users_by_id: Optional[Dict[str, dict]] = None,
        last_msgs: Optional[Dict[str, dict]] = None,
        members_by_cid: Optional[Dict[str, dict]] = None,
        unread_by_cid: Optional[Dict[str, int]] = None,
    ) -> dict:
        """Serialize one conversation.

        When batch maps are provided (list path), performs zero extra DB calls.
        Standalone callers still work (loads what it needs).
        """
        db = get_database()
        cid = str(conv["_id"])

        # Participants
        participants = []
        user_projection = (
            {"username": 1, "display_name": 1}
            if lean
            else {"username": 1, "display_name": 1, "profile_photo": 1}
        )
        for pid in conv.get("participant_ids", []):
            sp = str(pid)
            if not ObjectId.is_valid(sp):
                continue
            u = None
            if users_by_id is not None:
                u = users_by_id.get(sp)
            else:
                u = await db.users.find_one({"_id": ObjectId(sp)}, user_projection)
            if u:
                participants.append(
                    {
                        "id": str(u["_id"]),
                        "username": u.get("username"),
                        "display_name": u.get("display_name"),
                        "profile_photo": None if lean else u.get("profile_photo"),
                    }
                )

        from app.services.communication_service import (
            SAFECHAT_OFFICIAL_ID,
            SAFECHAT_DISPLAY_NAME,
            SAFECHAT_USERNAME,
        )
        pids = [str(p) for p in (conv.get("participant_ids") or [])]
        is_official = bool(conv.get("is_official")) or SAFECHAT_OFFICIAL_ID in pids
        if is_official:
            # Ensure SafeChat official identity is present for the client
            if not any(str(p.get("id")) == SAFECHAT_OFFICIAL_ID for p in participants):
                participants.append(
                    {
                        "id": SAFECHAT_OFFICIAL_ID,
                        "username": SAFECHAT_USERNAME,
                        "display_name": SAFECHAT_DISPLAY_NAME,
                        "profile_photo": None,
                        "is_official": True,
                        "verified": True,
                    }
                )
            else:
                for p in participants:
                    if str(p.get("id")) == SAFECHAT_OFFICIAL_ID:
                        p["display_name"] = SAFECHAT_DISPLAY_NAME
                        p["username"] = SAFECHAT_USERNAME
                        p["is_official"] = True
                        p["verified"] = True

        # Last message — prefer denormalized fields written on send
        last_message = None
        if conv.get("last_message_id") and (
            conv.get("last_message_preview") is not None
            or conv.get("last_message_sender_id") is not None
        ):
            created = conv.get("last_message_at")
            last_message = {
                "id": str(conv.get("last_message_id")),
                "content": conv.get("last_message_preview"),
                "message_type": conv.get("last_message_type") or MessageType.TEXT.value,
                "sender_id": conv.get("last_message_sender_id"),
                "created_at": created.isoformat() if hasattr(created, "isoformat") else (created or None),
                "delivery_status": conv.get("last_message_status")
                or DeliveryStatus.SENT.value,
            }
        elif conv.get("last_message_id") and ObjectId.is_valid(str(conv["last_message_id"])):
            mid = str(conv["last_message_id"])
            m = None
            if last_msgs is not None:
                m = last_msgs.get(mid)
            else:
                m = await db.messages.find_one({"_id": ObjectId(mid)})
            if m and not m.get("deleted_at"):
                lm_status = m.get("delivery_status", DeliveryStatus.SENT.value)
                if m.get("sender_id") == viewer_id and last_msgs is None:
                    # Only do receipt walk on standalone path
                    receipts = [
                        r
                        async for r in db.message_receipts.find({"message_id": mid})
                    ]
                    if any(r.get("read_at") for r in receipts):
                        lm_status = DeliveryStatus.READ.value
                    elif any(r.get("delivered_at") for r in receipts):
                        lm_status = DeliveryStatus.DELIVERED.value
                last_message = {
                    "id": str(m["_id"]),
                    "content": m.get("content"),
                    "message_type": m.get("message_type"),
                    "sender_id": m.get("sender_id"),
                    "created_at": m["created_at"].isoformat() if m.get("created_at") else None,
                    "delivery_status": lm_status,
                }

        # Unread
        if unread_by_cid is not None and cid in unread_by_cid:
            unread = int(unread_by_cid.get(cid) or 0)
        else:
            mem = None
            if members_by_cid is not None:
                mem = members_by_cid.get(cid)
            else:
                mem = await db.conversation_members.find_one(
                    {"conversation_id": cid, "user_id": viewer_id},
                    {"unread_count": 1, "pinned": 1},
                )
            if mem is not None and "unread_count" in mem:
                unread = int(mem.get("unread_count") or 0)
            else:
                unread = await db.message_receipts.count_documents(
                    {
                        "conversation_id": cid,
                        "user_id": viewer_id,
                        "read_at": None,
                    }
                )

        settings = conv.get("conversation_settings") or {}
        user_settings = settings.get(viewer_id, {}) if isinstance(settings, dict) else {}
        pinned = bool(user_settings.get("pinned", False))
        mem = members_by_cid.get(cid) if members_by_cid is not None else None
        if mem is None and members_by_cid is None:
            mem = await db.conversation_members.find_one(
                {"conversation_id": cid, "user_id": viewer_id},
                {"pinned": 1},
            )
        if mem is not None and "pinned" in mem:
            pinned = bool(mem.get("pinned"))

        return {
            "id": cid,
            "conversation_type": conv["conversation_type"],
            "is_self": bool(conv.get("is_self")),
            "is_official": bool(conv.get("is_official")),
            "participant_ids": conv.get("participant_ids", []),
            "participants": participants,
            "group_id": conv.get("group_id"),
            "last_message": last_message,
            "last_message_at": conv["last_message_at"].isoformat()
            if conv.get("last_message_at")
            else None,
            "unread_count": unread,
            "created_at": conv["created_at"].isoformat() if conv.get("created_at") else None,
            "settings": user_settings,
            "pinned": pinned,
        }
