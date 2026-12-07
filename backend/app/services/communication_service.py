"""Official SafeChat communications — inbox, notifications, email, scheduling, reactions."""
from __future__ import annotations

import logging
import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Literal, Optional

from bson import ObjectId

from app.core.database import get_database
from app.core.exceptions import NotFoundError, ValidationError
from app.core.security import generate_idempotency_key
from app.models.messaging import ConversationType, DeliveryStatus, MessageType

logger = logging.getLogger(__name__)

SAFECHAT_OFFICIAL_ID = "000000000000000000000001"
SAFECHAT_DISPLAY_NAME = "SafeChat"
SAFECHAT_USERNAME = "safechat"

# Allowed feedback reactions on official messages
OFFICIAL_REACTIONS = ("👍", "👊", "👎")
REACTION_KEYS = {"👍": "thumbs_up", "👊": "fist_bump", "👎": "thumbs_down"}

Audience = Literal["all", "premium", "pro", "custom"]
# Multi-select channels stored as list of: inbox | notification | email
ChannelName = Literal["inbox", "notification", "email"]

MAX_BODY_LEN = 8000
MAX_TITLE_LEN = 120
MAX_CUSTOM_IDS = 5000
BATCH_SIZE = 200


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _premium_active_query(now: datetime) -> Dict[str, Any]:
    return {
        "subscription_plan": "premium",
        "$or": [
            {"premium_expires_at": None},
            {"premium_expires_at": {"$gt": now}},
        ],
    }


def _pro_query(now: datetime) -> Dict[str, Any]:
    return {
        "$or": [
            {"subscription_plan": {"$ne": "premium"}},
            {"subscription_plan": "premium", "premium_expires_at": {"$lte": now}},
            {"subscription_plan": {"$exists": False}},
        ],
    }


def personalize(template: str, user: dict, *, now: Optional[datetime] = None) -> str:
    """Replace {{tokens}} for a recipient. Unknown tokens left as-is."""
    if not template:
        return template or ""
    now = now or _now()
    username = (user.get("username") or "").strip()
    display = (user.get("display_name") or username or "there").strip()
    first = display.split()[0] if display else "there"
    mapping = {
        "username": username or first,
        "user": username or first,
        "display_name": display,
        "name": display,
        "first_name": first,
        "time": now.strftime("%H:%M"),
        "date": now.strftime("%Y-%m-%d"),
        "datetime": now.strftime("%Y-%m-%d %H:%M"),
        "day": now.strftime("%A"),
    }

    def repl(m: re.Match) -> str:
        raw = (m.group(1) or "").strip()
        key = raw.lower()
        if key.startswith("link:"):
            rest = raw[5:]  # preserve original case for URL/label
            if "|" in rest:
                url, label = rest.split("|", 1)
                return f"{label.strip()} ({url.strip()})"
            return rest.strip()
        return mapping.get(key, m.group(0))

    return re.sub(r"\{\{\s*([^{}]+?)\s*\}\}", repl, template)


def _strip_format(text: str) -> str:
    """Plain-text preview from simple markdown (**bold**, *italic*, __underline__)."""
    if not text:
        return ""
    t = re.sub(r"\*\*(.+?)\*\*", r"\1", text)
    t = re.sub(r"\*(.+?)\*", r"\1", t)
    t = re.sub(r"__(.+?)__", r"\1", t)
    return t


class CommunicationService:
    @staticmethod
    async def resolve_audience(
        audience: Audience,
        user_ids: Optional[List[str]] = None,
    ) -> List[str]:
        db = get_database()
        now = _now()
        base: Dict[str, Any] = {
            "account_status": {"$nin": ["banned", "deleted", "deactivated"]},
        }

        if audience == "custom":
            if not user_ids:
                raise ValidationError("Custom audience requires at least one user id")
            oids: List[ObjectId] = []
            usernames: List[str] = []
            seen = set()
            for raw in user_ids:
                s = str(raw).strip().lstrip("@")
                if not s or s in seen:
                    continue
                seen.add(s)
                if ObjectId.is_valid(s) and len(s) == 24:
                    oids.append(ObjectId(s))
                else:
                    usernames.append(s.lower())
                if len(oids) + len(usernames) >= MAX_CUSTOM_IDS:
                    break
            if not oids and not usernames:
                raise ValidationError("No valid user ids or usernames in custom selection")
            or_clauses: List[Dict[str, Any]] = []
            if oids:
                or_clauses.append({"_id": {"$in": oids}})
            if usernames:
                or_clauses.append({"username": {"$in": usernames}})
            cursor = db.users.find({**base, "$or": or_clauses}, {"_id": 1})
            return [str(u["_id"]) async for u in cursor]

        query: Dict[str, Any] = dict(base)
        if audience == "premium":
            query.update(_premium_active_query(now))
        elif audience == "pro":
            query.update(_pro_query(now))
        elif audience != "all":
            raise ValidationError("Invalid audience")

        return [str(u["_id"]) async for u in db.users.find(query, {"_id": 1})]

    @staticmethod
    async def audience_counts() -> Dict[str, int]:
        db = get_database()
        now = _now()
        base = {"account_status": {"$nin": ["banned", "deleted", "deactivated"]}}
        all_n = await db.users.count_documents(base)
        premium_n = await db.users.count_documents({**base, **_premium_active_query(now)})
        return {"all": int(all_n), "premium": int(premium_n), "pro": max(0, int(all_n) - int(premium_n))}

    @staticmethod
    async def _get_or_create_official_conversation(db, user_id: str) -> str:
        uid = str(user_id)
        existing = await db.conversations.find_one(
            {"is_official": True, "participant_ids": {"$all": [uid, SAFECHAT_OFFICIAL_ID]}}
        )
        if not existing:
            existing = await db.conversations.find_one({"is_official": True, "participant_ids": uid})
        if existing:
            cid = str(existing["_id"])
            await db.conversation_members.update_one(
                {"conversation_id": cid, "user_id": uid},
                {
                    "$set": {"hidden": False, "updated_at": _now()},
                    "$setOnInsert": {
                        "conversation_id": cid,
                        "user_id": uid,
                        "created_at": _now(),
                        "pinned": True,
                        "unread_count": 0,
                    },
                },
                upsert=True,
            )
            return cid

        now = _now()
        doc = {
            "conversation_type": ConversationType.PRIVATE.value,
            "participant_ids": [uid, SAFECHAT_OFFICIAL_ID],
            "is_official": True,
            "is_self": False,
            "group_id": None,
            "created_at": now,
            "updated_at": now,
            "last_message_at": None,
            "last_message_id": None,
            "conversation_settings": {},
        }
        try:
            res = await db.conversations.insert_one(doc)
            cid = str(res.inserted_id)
        except Exception:
            existing = await db.conversations.find_one({"is_official": True, "participant_ids": uid})
            if existing:
                return str(existing["_id"])
            raise

        await db.conversation_members.update_one(
            {"conversation_id": cid, "user_id": uid},
            {
                "$set": {
                    "conversation_id": cid,
                    "user_id": uid,
                    "hidden": False,
                    "pinned": True,
                    "unread_count": 0,
                    "updated_at": now,
                },
                "$setOnInsert": {"created_at": now},
            },
            upsert=True,
        )
        return cid

    @staticmethod
    async def _deliver_inbox(
        db,
        user_ids: List[str],
        body: str,
        title: Optional[str],
        actor_id: str,
        communication_id: str,
        media: Optional[List[Dict[str, Any]]] = None,
        format_mode: str = "markdown",
    ) -> int:
        now = _now()
        media = media or []
        body_t = (body or "").strip()
        title_t = (title or "").strip() if title else ""

        users_by_id: Dict[str, dict] = {}
        oids = [ObjectId(u) for u in user_ids if ObjectId.is_valid(u)]
        for i in range(0, len(oids), BATCH_SIZE):
            async for u in db.users.find(
                {"_id": {"$in": oids[i : i + BATCH_SIZE]}},
                {"username": 1, "display_name": 1, "email": 1},
            ):
                users_by_id[str(u["_id"])] = u

        delivered = 0
        for i in range(0, len(user_ids), BATCH_SIZE):
            batch = user_ids[i : i + BATCH_SIZE]
            for uid in batch:
                try:
                    u = users_by_id.get(uid) or {}
                    p_body = personalize(body_t, u, now=now)
                    p_title = personalize(title_t, u, now=now) if title_t else ""
                    content = p_body
                    if p_title:
                        content = f"{p_title}\n\n{p_body}" if p_body else p_title
                    msg_type = MessageType.TEXT.value
                    if media and not content:
                        first = media[0] if media else {}
                        mime = str(first.get("mime_type") or first.get("mime") or "")
                        if mime.startswith("image/") or first.get("type") == "image":
                            msg_type = MessageType.IMAGE.value
                        else:
                            msg_type = MessageType.FILE.value
                    cid = await CommunicationService._get_or_create_official_conversation(db, uid)
                    msg = {
                        "conversation_id": cid,
                        "sender_id": SAFECHAT_OFFICIAL_ID,
                        "message_type": msg_type,
                        "content": content,
                        "media_attachments": media,
                        "reply_to_message_id": None,
                        "reply_to_text": None,
                        "forwarded_from": None,
                        "created_at": now,
                        "updated_at": now,
                        "deleted_at": None,
                        "delivery_status": DeliveryStatus.SENT.value,
                        "idempotency_key": generate_idempotency_key(),
                        "edited": False,
                        "is_official": True,
                        "official_communication_id": communication_id,
                        "format": format_mode,
                        "allowed_reactions": list(OFFICIAL_REACTIONS),
                    }
                    ins = await db.messages.insert_one(msg)
                    mid = str(ins.inserted_id)

                    preview = _strip_format(content or "")[:180] or ("📷 Photo" if media else "Message")
                    await db.conversations.update_one(
                        {"_id": ObjectId(cid)},
                        {
                            "$set": {
                                "last_message_id": mid,
                                "last_message_at": now,
                                "last_message_preview": preview,
                                "last_message_sender_id": SAFECHAT_OFFICIAL_ID,
                                "last_message_type": msg_type,
                                "last_message_status": DeliveryStatus.SENT.value,
                                "updated_at": now,
                            }
                        },
                    )
                    await db.conversation_members.update_one(
                        {"conversation_id": cid, "user_id": uid},
                        {
                            "$inc": {"unread_count": 1},
                            "$set": {
                                "conversation_id": cid,
                                "user_id": uid,
                                "hidden": False,
                                "pinned": True,
                                "updated_at": now,
                            },
                            "$setOnInsert": {"created_at": now},
                        },
                        upsert=True,
                    )
                    await db.message_receipts.update_one(
                        {"message_id": mid, "user_id": uid},
                        {
                            "$setOnInsert": {
                                "message_id": mid,
                                "conversation_id": cid,
                                "user_id": uid,
                                "delivered_at": now,
                                "read_at": None,
                                "created_at": now,
                            }
                        },
                        upsert=True,
                    )
                    delivered += 1
                    try:
                        from app.websocket.manager import manager, packet_msg

                        serialized = {
                            "id": mid,
                            "conversation_id": cid,
                            "sender_id": SAFECHAT_OFFICIAL_ID,
                            "message_type": msg_type,
                            "content": content,
                            "media_attachments": media,
                            "created_at": now.isoformat(),
                            "delivery_status": DeliveryStatus.SENT.value,
                            "is_official": True,
                            "format": format_mode,
                            "allowed_reactions": list(OFFICIAL_REACTIONS),
                            "official_communication_id": communication_id,
                        }
                        await manager.send_user(uid, packet_msg(cid, serialized))
                    except Exception:
                        pass
                except Exception as exc:
                    logger.warning("official inbox deliver failed for %s: %s", uid, exc)
        return delivered

    @staticmethod
    async def _deliver_notifications(
        db,
        user_ids: List[str],
        title: str,
        body: str,
        actor_id: str,
        communication_id: str,
    ) -> int:
        now = _now()
        users_by_id: Dict[str, dict] = {}
        oids = [ObjectId(u) for u in user_ids if ObjectId.is_valid(u)]
        for i in range(0, len(oids), BATCH_SIZE):
            async for u in db.users.find(
                {"_id": {"$in": oids[i : i + BATCH_SIZE]}},
                {"username": 1, "display_name": 1},
            ):
                users_by_id[str(u["_id"])] = u
        docs = []
        for uid in user_ids:
            u = users_by_id.get(uid) or {}
            p_title = personalize(title or "SafeChat", u, now=now)
            p_body = _strip_format(personalize(body or "", u, now=now))
            docs.append(
                {
                    "user_id": uid,
                    "type": "official",
                    "title": p_title or "SafeChat",
                    "body": p_body,
                    "actor_id": SAFECHAT_OFFICIAL_ID,
                    "actor_name": SAFECHAT_DISPLAY_NAME,
                    "actor_photo": None,
                    "metadata": {
                        "official": True,
                        "sent_by": actor_id,
                        "communication_id": communication_id,
                    },
                    "read": False,
                    "created_at": now,
                    "expires_at": None,
                }
            )
        if not docs:
            return 0
        inserted = 0
        for i in range(0, len(docs), BATCH_SIZE):
            batch = docs[i : i + BATCH_SIZE]
            try:
                res = await db.notifications.insert_many(batch, ordered=False)
                inserted += len(res.inserted_ids)
            except Exception as exc:
                logger.warning("notification batch insert failed: %s", exc)
                for d in batch:
                    try:
                        await db.notifications.insert_one(d)
                        inserted += 1
                    except Exception:
                        pass
        try:
            from app.websocket.manager import manager

            for d in docs:
                try:
                    await manager.send_user(
                        str(d["user_id"]),
                        {
                            "t": "notif",
                            "type": "official",
                            "title": d.get("title") or "SafeChat",
                            "body": d.get("body") or "",
                            "actor_id": SAFECHAT_OFFICIAL_ID,
                            "actor_name": SAFECHAT_DISPLAY_NAME,
                            "created_at": now.isoformat(),
                        },
                    )
                except Exception:
                    pass
        except Exception:
            pass
        return inserted

    @staticmethod
    async def _deliver_email(
        db,
        user_ids: List[str],
        title: str,
        body: str,
    ) -> int:
        """Best-effort email to users who have an address. Skips if SMTP not configured."""
        from app.services.email_service import EmailService

        try:
            EmailService.ensure_configured()
        except Exception:
            logger.warning("email channel skipped: SMTP not configured")
            return 0

        plain = _strip_format(body)
        subject = title or "Message from SafeChat"
        sent = 0
        oids = [ObjectId(u) for u in user_ids if ObjectId.is_valid(u)]
        for i in range(0, len(oids), BATCH_SIZE):
            batch = oids[i : i + BATCH_SIZE]
            async for u in db.users.find(
                {"_id": {"$in": batch}, "email": {"$exists": True, "$nin": [None, ""]}},
                {"email": 1, "username": 1, "display_name": 1},
            ):
                email = (u.get("email") or "").strip()
                if not email or "@" not in email:
                    continue
                try:
                    p_subject = personalize(subject, u, now=_now())
                    p_body = _strip_format(personalize(body or "", u, now=_now()))
                    await EmailService.send_official(
                        recipient=email,
                        username=u.get("username") or "there",
                        subject=p_subject,
                        body=p_body,
                    )
                    sent += 1
                except Exception as exc:
                    logger.warning("official email failed for %s: %s", email, exc)
        return sent

    @staticmethod
    def _normalize_channels(channels: Optional[List[str]], legacy_channel: Optional[str] = None) -> List[str]:
        out: List[str] = []
        if channels:
            for c in channels:
                c = str(c).strip().lower()
                if c in ("inbox", "notification", "email") and c not in out:
                    out.append(c)
        elif legacy_channel:
            lc = str(legacy_channel).strip().lower()
            if lc == "both":
                out = ["inbox", "notification"]
            elif lc in ("inbox", "notification", "email"):
                out = [lc]
        if not out:
            out = ["inbox"]
        return out

    @staticmethod
    async def send(
        *,
        audience: Audience,
        body: str,
        title: Optional[str] = None,
        user_ids: Optional[List[str]] = None,
        actor: dict,
        channels: Optional[List[str]] = None,
        channel: Optional[str] = None,
        media: Optional[List[Dict[str, Any]]] = None,
        format_mode: str = "markdown",
        schedule_at: Optional[datetime] = None,
        submit_only: bool = False,
    ) -> Dict[str, Any]:
        body = (body or "").strip()
        title = (title or "").strip() or None
        media = media or []
        if not body and not title and not media:
            raise ValidationError("Message body, title, or media is required")
        if body and len(body) > MAX_BODY_LEN:
            raise ValidationError(f"Body must be at most {MAX_BODY_LEN} characters")
        if title and len(title) > MAX_TITLE_LEN:
            raise ValidationError(f"Title must be at most {MAX_TITLE_LEN} characters")

        chans = CommunicationService._normalize_channels(channels, channel)
        targets = await CommunicationService.resolve_audience(audience, user_ids)
        if not targets:
            raise ValidationError("No matching users for this audience")

        db = get_database()
        actor_id = str(actor.get("id") or "")
        now = _now()
        actor_role = str(actor.get("account_role") or actor.get("role") or "").upper()
        is_super = actor_role == "SUPER_ADMIN"
        # Non-superadmins always need approval; superadmins may still submit_only
        needs_approval = submit_only or not is_super

        # Pending approval (optionally with a future schedule_at)
        if needs_approval:
            record = {
                "audience": audience,
                "channels": chans,
                "title": title,
                "body": body,
                "media_attachments": media,
                "format": format_mode,
                "target_count": len(targets),
                "inbox_delivered": 0,
                "notifications_delivered": 0,
                "email_delivered": 0,
                "reactions": {"thumbs_up": 0, "fist_bump": 0, "thumbs_down": 0},
                "actor_id": actor_id,
                "actor_username": actor.get("username"),
                "created_at": now,
                "status": "pending_approval",
                "schedule_at": schedule_at,
                "custom_user_ids": user_ids if audience == "custom" else None,
            }
            ins = await db.official_communications.insert_one(record)
            return {
                "id": str(ins.inserted_id),
                "audience": audience,
                "channels": chans,
                "title": title,
                "body": body,
                "target_count": len(targets),
                "status": "pending_approval",
                "schedule_at": schedule_at.isoformat() if schedule_at else None,
                "created_at": now.isoformat(),
                "reactions": record["reactions"],
            }

        # Schedule for later (superadmin direct)
        if schedule_at is not None:
            if schedule_at.tzinfo is None:
                schedule_at = schedule_at.replace(tzinfo=timezone.utc)
            if schedule_at <= now:
                raise ValidationError("schedule_at must be in the future")
            record = {
                "audience": audience,
                "channels": chans,
                "title": title,
                "body": body,
                "media_attachments": media,
                "format": format_mode,
                "target_count": len(targets),
                "inbox_delivered": 0,
                "notifications_delivered": 0,
                "email_delivered": 0,
                "reactions": {"thumbs_up": 0, "fist_bump": 0, "thumbs_down": 0},
                "actor_id": actor_id,
                "actor_username": actor.get("username"),
                "created_at": now,
                "status": "scheduled",
                "schedule_at": schedule_at,
                "custom_user_ids": user_ids if audience == "custom" else None,
            }
            ins = await db.official_communications.insert_one(record)
            return {
                "id": str(ins.inserted_id),
                "audience": audience,
                "channels": chans,
                "title": title,
                "body": body,
                "target_count": len(targets),
                "status": "scheduled",
                "schedule_at": schedule_at.isoformat(),
                "created_at": now.isoformat(),
                "reactions": record["reactions"],
            }

        # Insert record first so messages can reference communication_id
        record = {
            "audience": audience,
            "channels": chans,
            "title": title,
            "body": body,
            "media_attachments": media,
            "format": format_mode,
            "target_count": len(targets),
            "inbox_delivered": 0,
            "notifications_delivered": 0,
            "email_delivered": 0,
            "reactions": {"thumbs_up": 0, "fist_bump": 0, "thumbs_down": 0},
            "actor_id": actor_id,
            "actor_username": actor.get("username"),
            "created_at": now,
            "status": "sending",
            "schedule_at": None,
            "custom_user_ids": user_ids if audience == "custom" else None,
        }
        ins = await db.official_communications.insert_one(record)
        cid = str(ins.inserted_id)

        inbox_n = notif_n = email_n = 0
        if "inbox" in chans:
            inbox_n = await CommunicationService._deliver_inbox(
                db, targets, body, title, actor_id, cid, media, format_mode
            )
        if "notification" in chans:
            notif_n = await CommunicationService._deliver_notifications(
                db, targets, title or "SafeChat", body or title or "", actor_id, cid
            )
        if "email" in chans:
            email_n = await CommunicationService._deliver_email(
                db, targets, title or "SafeChat", body or title or ""
            )

        await db.official_communications.update_one(
            {"_id": ins.inserted_id},
            {
                "$set": {
                    "status": "sent",
                    "inbox_delivered": inbox_n,
                    "notifications_delivered": notif_n,
                    "email_delivered": email_n,
                    "sent_at": _now(),
                }
            },
        )
        return {
            "id": cid,
            "audience": audience,
            "channels": chans,
            "title": title,
            "body": body,
            "target_count": len(targets),
            "inbox_delivered": inbox_n,
            "notifications_delivered": notif_n,
            "email_delivered": email_n,
            "status": "sent",
            "created_at": now.isoformat(),
            "reactions": {"thumbs_up": 0, "fist_bump": 0, "thumbs_down": 0},
        }

    @staticmethod
    async def process_due_scheduled() -> int:
        """Send any scheduled communications that are due. Returns count processed."""
        db = get_database()
        now = _now()
        due = await db.official_communications.find(
            {"status": "scheduled", "schedule_at": {"$lte": now}}
        ).to_list(length=50)
        processed = 0
        for row in due:
            try:
                # Mark processing to avoid double-send
                res = await db.official_communications.update_one(
                    {"_id": row["_id"], "status": "scheduled"},
                    {"$set": {"status": "sending"}},
                )
                if res.modified_count == 0:
                    continue
                actor = {
                    "id": row.get("actor_id"),
                    "username": row.get("actor_username"),
                }
                targets = await CommunicationService.resolve_audience(
                    row.get("audience") or "all",
                    row.get("custom_user_ids"),
                )
                chans = row.get("channels") or ["inbox"]
                body = row.get("body") or ""
                title = row.get("title")
                media = row.get("media_attachments") or []
                fmt = row.get("format") or "markdown"
                cid = str(row["_id"])
                inbox_n = notif_n = email_n = 0
                if "inbox" in chans and targets:
                    inbox_n = await CommunicationService._deliver_inbox(
                        db, targets, body, title, str(actor.get("id") or ""), cid, media, fmt
                    )
                if "notification" in chans and targets:
                    notif_n = await CommunicationService._deliver_notifications(
                        db, targets, title or "SafeChat", body or title or "", str(actor.get("id") or ""), cid
                    )
                if "email" in chans and targets:
                    email_n = await CommunicationService._deliver_email(
                        db, targets, title or "SafeChat", body or title or ""
                    )
                await db.official_communications.update_one(
                    {"_id": row["_id"]},
                    {
                        "$set": {
                            "status": "sent",
                            "target_count": len(targets),
                            "inbox_delivered": inbox_n,
                            "notifications_delivered": notif_n,
                            "email_delivered": email_n,
                            "sent_at": _now(),
                        }
                    },
                )
                processed += 1
            except Exception as exc:
                logger.exception("scheduled communication failed %s: %s", row.get("_id"), exc)
                await db.official_communications.update_one(
                    {"_id": row["_id"]},
                    {"$set": {"status": "failed", "error": str(exc)[:300]}},
                )
        return processed

    @staticmethod
    async def record_reaction(communication_id: str, emoji: str, delta: int = 1) -> None:
        key = REACTION_KEYS.get(emoji)
        if not key or not ObjectId.is_valid(communication_id):
            return
        db = get_database()
        field = f"reactions.{key}"
        await db.official_communications.update_one(
            {"_id": ObjectId(communication_id)},
            {"$inc": {field: int(delta)}},
        )


    @staticmethod
    async def approve(communication_id: str, actor: dict) -> Dict[str, Any]:
        """Superadmin approves a pending communication → send or schedule."""
        role = str(actor.get("account_role") or actor.get("role") or "").upper()
        if role != "SUPER_ADMIN":
            raise ValidationError("Only a superadmin can approve communications")
        if not ObjectId.is_valid(communication_id):
            raise ValidationError("Invalid communication id")
        db = get_database()
        row = await db.official_communications.find_one({"_id": ObjectId(communication_id)})
        if not row:
            raise NotFoundError("Communication not found")
        if row.get("status") != "pending_approval":
            raise ValidationError(f"Cannot approve status={row.get('status')}")

        schedule_at = row.get("schedule_at")
        now = _now()
        if schedule_at is not None:
            if getattr(schedule_at, "tzinfo", None) is None and hasattr(schedule_at, "replace"):
                schedule_at = schedule_at.replace(tzinfo=timezone.utc)
            if isinstance(schedule_at, datetime) and schedule_at > now:
                await db.official_communications.update_one(
                    {"_id": row["_id"]},
                    {
                        "$set": {
                            "status": "scheduled",
                            "approved_by": actor.get("id"),
                            "approved_by_username": actor.get("username"),
                            "approved_at": now,
                        }
                    },
                )
                return {
                    "id": communication_id,
                    "status": "scheduled",
                    "schedule_at": schedule_at.isoformat(),
                }

        # Send immediately
        res = await db.official_communications.update_one(
            {"_id": row["_id"], "status": "pending_approval"},
            {"$set": {"status": "sending", "approved_by": actor.get("id"), "approved_by_username": actor.get("username"), "approved_at": now}},
        )
        if res.modified_count == 0:
            raise ValidationError("Communication already processed")

        targets = await CommunicationService.resolve_audience(
            row.get("audience") or "all",
            row.get("custom_user_ids"),
        )
        chans = row.get("channels") or ["inbox"]
        body = row.get("body") or ""
        title = row.get("title")
        media = row.get("media_attachments") or []
        fmt = row.get("format") or "markdown"
        cid = str(row["_id"])
        actor_id = str(row.get("actor_id") or "")
        inbox_n = notif_n = email_n = 0
        if "inbox" in chans and targets:
            inbox_n = await CommunicationService._deliver_inbox(
                db, targets, body, title, actor_id, cid, media, fmt
            )
        if "notification" in chans and targets:
            notif_n = await CommunicationService._deliver_notifications(
                db, targets, title or "SafeChat", body or title or "", actor_id, cid
            )
        if "email" in chans and targets:
            email_n = await CommunicationService._deliver_email(
                db, targets, title or "SafeChat", body or title or ""
            )
        await db.official_communications.update_one(
            {"_id": row["_id"]},
            {
                "$set": {
                    "status": "sent",
                    "target_count": len(targets),
                    "inbox_delivered": inbox_n,
                    "notifications_delivered": notif_n,
                    "email_delivered": email_n,
                    "sent_at": _now(),
                }
            },
        )
        return {
            "id": cid,
            "status": "sent",
            "target_count": len(targets),
            "inbox_delivered": inbox_n,
            "notifications_delivered": notif_n,
            "email_delivered": email_n,
        }

    @staticmethod
    async def reject(communication_id: str, actor: dict, reason: str = "") -> Dict[str, Any]:
        role = str(actor.get("account_role") or actor.get("role") or "").upper()
        if role != "SUPER_ADMIN":
            raise ValidationError("Only a superadmin can reject communications")
        if not ObjectId.is_valid(communication_id):
            raise ValidationError("Invalid communication id")
        db = get_database()
        res = await db.official_communications.update_one(
            {"_id": ObjectId(communication_id), "status": "pending_approval"},
            {
                "$set": {
                    "status": "rejected",
                    "rejected_by": actor.get("id"),
                    "rejected_by_username": actor.get("username"),
                    "rejected_at": _now(),
                    "reject_reason": (reason or "")[:500],
                }
            },
        )
        if res.modified_count == 0:
            raise ValidationError("Communication not pending approval")
        return {"id": communication_id, "status": "rejected"}

    @staticmethod
    async def list_history(
        limit: int = 30,
        page: int = 1,
        status: Optional[str] = None,
    ) -> Dict[str, Any]:
        await CommunicationService.process_due_scheduled()
        db = get_database()
        limit = max(1, min(limit, 100))
        page = max(1, page)
        skip = (page - 1) * limit
        q: Dict[str, Any] = {}
        if status:
            q["status"] = status
        total = await db.official_communications.count_documents(q)
        rows = (
            await db.official_communications.find(q)
            .sort([("created_at", -1)])
            .skip(skip)
            .limit(limit)
            .to_list(length=limit)
        )
        items = []
        for r in rows:
            created = r.get("created_at")
            schedule_at = r.get("schedule_at")
            reactions = r.get("reactions") or {}
            items.append(
                {
                    "id": str(r["_id"]),
                    "audience": r.get("audience"),
                    "channels": r.get("channels")
                    or (
                        ["inbox", "notification"]
                        if r.get("channel") == "both"
                        else [r.get("channel") or "inbox"]
                    ),
                    "channel": r.get("channel"),  # legacy
                    "title": r.get("title"),
                    "body": r.get("body"),
                    "media_attachments": r.get("media_attachments") or [],
                    "format": r.get("format") or "markdown",
                    "target_count": r.get("target_count") or 0,
                    "inbox_delivered": r.get("inbox_delivered") or 0,
                    "notifications_delivered": r.get("notifications_delivered") or 0,
                    "email_delivered": r.get("email_delivered") or 0,
                    "reactions": {
                        "thumbs_up": int(reactions.get("thumbs_up") or 0),
                        "fist_bump": int(reactions.get("fist_bump") or 0),
                        "thumbs_down": int(reactions.get("thumbs_down") or 0),
                    },
                    "status": r.get("status") or "sent",
                    "schedule_at": schedule_at.isoformat()
                    if hasattr(schedule_at, "isoformat")
                    else schedule_at,
                    "actor_id": r.get("actor_id"),
                    "actor_username": r.get("actor_username"),
                    "created_at": created.isoformat()
                    if hasattr(created, "isoformat")
                    else created,
                }
            )
        return {
            "items": items,
            "total": int(total),
            "page": page,
            "page_size": limit,
            "pages": max(1, (int(total) + limit - 1) // limit),
        }

    @staticmethod
    async def dashboard() -> Dict[str, Any]:
        await CommunicationService.process_due_scheduled()
        db = get_database()
        now = _now()
        week_ago = now.replace(hour=0, minute=0, second=0, microsecond=0)
        # rough 7 days
        from datetime import timedelta

        week_ago = now - timedelta(days=7)

        sent_total = await db.official_communications.count_documents({"status": "sent"})
        scheduled = await db.official_communications.count_documents({"status": "scheduled"})
        pending = await db.official_communications.count_documents({"status": "pending_approval"})
        recent = (
            await db.official_communications.find({"status": "sent"})
            .sort("created_at", -1)
            .limit(5)
            .to_list(length=5)
        )
        upcoming = (
            await db.official_communications.find({"status": "scheduled"})
            .sort("schedule_at", 1)
            .limit(5)
            .to_list(length=5)
        )
        pending_list = (
            await db.official_communications.find({"status": "pending_approval"})
            .sort("created_at", -1)
            .limit(10)
            .to_list(length=10)
        )

        # Aggregate reactions across all
        pipeline = [
            {"$match": {"status": "sent"}},
            {
                "$group": {
                    "_id": None,
                    "thumbs_up": {"$sum": {"$ifNull": ["$reactions.thumbs_up", 0]}},
                    "fist_bump": {"$sum": {"$ifNull": ["$reactions.fist_bump", 0]}},
                    "thumbs_down": {"$sum": {"$ifNull": ["$reactions.thumbs_down", 0]}},
                    "targets": {"$sum": {"$ifNull": ["$target_count", 0]}},
                    "week": {
                        "$sum": {
                            "$cond": [
                                {"$gte": ["$created_at", week_ago]},
                                1,
                                0,
                            ]
                        }
                    },
                }
            },
        ]
        agg = await db.official_communications.aggregate(pipeline).to_list(length=1)
        totals = agg[0] if agg else {}
        counts = await CommunicationService.audience_counts()

        def _item(r: dict) -> dict:
            reactions = r.get("reactions") or {}
            return {
                "id": str(r["_id"]),
                "title": r.get("title") or (r.get("body") or "")[:60],
                "body": r.get("body"),
                "audience": r.get("audience"),
                "channels": r.get("channels") or ["inbox"],
                "status": r.get("status"),
                "target_count": r.get("target_count") or 0,
                "reactions": {
                    "thumbs_up": int(reactions.get("thumbs_up") or 0),
                    "fist_bump": int(reactions.get("fist_bump") or 0),
                    "thumbs_down": int(reactions.get("thumbs_down") or 0),
                },
                "schedule_at": r["schedule_at"].isoformat()
                if isinstance(r.get("schedule_at"), datetime)
                else r.get("schedule_at"),
                "created_at": r["created_at"].isoformat()
                if isinstance(r.get("created_at"), datetime)
                else r.get("created_at"),
            }

        return {
            "audience": counts,
            "sent_total": int(sent_total),
            "scheduled_total": int(scheduled),
            "pending_total": int(pending),
            "sent_this_week": int(totals.get("week") or 0),
            "reactions": {
                "thumbs_up": int(totals.get("thumbs_up") or 0),
                "fist_bump": int(totals.get("fist_bump") or 0),
                "thumbs_down": int(totals.get("thumbs_down") or 0),
            },
            "targets_reached": int(totals.get("targets") or 0),
            "latest": [_item(r) for r in recent],
            "upcoming": [_item(r) for r in upcoming],
            "pending": [_item(r) for r in pending_list],
        }
