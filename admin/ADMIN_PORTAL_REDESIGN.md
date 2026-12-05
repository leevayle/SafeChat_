# Admin portal redesign

## What is new

**Look and feel.** New design system in `src/styles.css`: Plus Jakarta Sans and Inter, softer surfaces, one brand
gradient used sparingly, pill statuses with a dot, light and dark themes, a split login screen, and a responsive
layout that works on phones (slide-in menu, one-pane inbox and chat).

**Navigation.** Grouped sidebar with your account card at the bottom. **Ctrl or ⌘ + K** opens a jump menu: go to any
page, open your chats, or type a name to search users.

**Overview.** Greets you, says how many items need attention, links straight to each one, and has quick actions.

**Users.** Click a row to open an account drawer (details, presence, plan, ID) with every action in one place. The
filters are now status tabs plus search and plan. Jumping in from the menu pre-fills the search.

**Admins** (replaces "Access control"). Three tabs:
- *Team*: every administrator with online status, role and since when. Message a teammate in one click. Superadmins can
  revoke. **Add an admin** finds a user and sends the request for superadmin review.
- *Access requests*: the old approve and reject table, with a badge for superadmins.
- *My chats*: your own SafeChat inbox (see below).

**Support inbox.** Two panes: list on the left, ticket on the right, drafts kept per ticket, Ctrl+Enter to send.

**Payments** shows paid, pending and failed counts for the page. **Audit log** has a quick filter by admin, action
or resource. Reports, Backups and My account keep their features with the new look.

## Admin chat ("My chats")

Your own SafeChat conversations, signed in as you. Nothing here lets you read anyone else's chats.

- Private chats, groups and your saved-messages chat, with search, Unread and Groups filters and unread badges.
- Read and mark as read, send text, photos (resized) and files up to 5 MB, paste an image, reply, edit your text
  messages, delete for everyone (asks first), forward, react, copy, load earlier messages, retry a failed send.
- Start a new chat by searching a username.
- Updates by polling: new messages every 3 seconds, a full refresh of the latest page every 20 seconds (so edits,
  deletes and reactions appear), the chat list every 8 seconds. Polling pauses in a hidden tab.

Things to know:
- Signing in to the portal uses your device slot (computer, tablet or phone). Signing in on the same kind of device
  elsewhere signs the older one out, as everywhere in SafeChat.
- Chat activity does not count against the 30 minute idle sign-out, so a left-open chat still signs you out.

## Server change (small)

`GET /api/v1/admin/users` accepts `role=staff` to return administrators and superadmins only (used by the Team tab).
It is in both `admin/app` and `backend/app` (`api/v1/admin/router.py`). The portal also filters on its side, so an
older server still works, but with up to 100 users per request.

## Checks run

Typecheck (strict) and production build pass. The chat window and the Admins, Support, Users and Overview pages were
exercised in a simulated browser against a fake server (list, open, mark read, reply, send, react, search, team
filtering, ticket reply, user drawer). I could not look at the screens in a real browser.
