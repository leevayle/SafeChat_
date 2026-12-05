# Settings redesign and Active sessions

## What changed for users

- **Home list** is grouped by job: Account (Profile, Privacy, Blocked contacts, Security), Preferences,
  Premium, Help and legal. Every row has an icon and a hint that says what is inside.
- **Log out** and **Deactivate my account** are separate cards at the bottom, away from everyday rows.
- **"Themes" is split in two.** *Chats* holds time format, Enter to send, new-chat button and typing indicator.
  *Appearance* holds font size, dark mode, liquid glass, brand color, chat bubble and wallpaper.
- **Security** now has Change password, **Active sessions**, App lock and Chat lock. Password and chat-lock
  steps open in one bottom sheet each instead of eight hand-built modals.
- **Active sessions** (new): lists the devices signed in (at most one phone, one tablet, one computer),
  marks "This device", and lets you sign out one device or all others. Signing out asks first and names the
  device. The list has loading, empty and error states.
- Pages scroll back to the top when you move between them. Hint text is darker for contrast. Toggles, rows and
  buttons have visible keyboard focus. Sheets are announced as dialogs, toasts as status messages.
- Copy fixes: deactivating now says "Account deactivated" (it said "Account deleted"); "Disable chat lock for
  all chats" is now "Turn off chat lock".

## New API routes (backend/ and admin/, identical)

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/v1/auth/sessions` | Live sessions for the signed-in user. Returns id, device type, label, masked IP, signed-in and last-active times, `is_current`. Never returns tokens. |
| DELETE | `/api/v1/auth/sessions/{id}` | Sign out one other device. Refuses the current one (use Log out). |
| POST | `/api/v1/auth/sessions/revoke-others` | Sign out every device except this one. |

Revoked sessions get `revoked_reason = "user_revoked"`, their live websocket is closed, and an entry is written to
`user_activity_logs`. The signed-out device sees "You were signed out from another device."

Tests: `backend/tests/unit/test_session_listing.py` (also copied to `admin/`).

## Files

New: `frontend/src/screens/settings/{parts,SecurityPage,SessionsPage}.tsx`
Changed: `frontend/src/screens/Settings.tsx`, `frontend/src/components/ui.tsx` (accessibility attributes only),
`frontend/src/api.ts` (3 methods and an `ApiSession` type), `*/app/api/v1/auth/router.py`,
`*/app/services/session_policy.py`.

## Not changed on purpose

Premium, M-Pesa, sponsor, profile, privacy, blocked and help pages keep their logic and copy.
The Notifications toggle labelled "Status notifications" is bound to `groupNotif`. I left the binding alone; check
whether it should read "Group notifications".

## Membership (second pass)

- **Membership is now one page**: your plan (Pro, Premium with the end date and time left, or Premium ended),
  a plan picker, checkout, and a "More" card with **Sponsor a friend** and **Premium features**.
- **Sponsor a friend moved** out of Premium features into Membership. The old "Subscription" (M-Pesa) page is gone;
  plan choice and payment live on Membership.
- **Plan picker** shows length and price per day. The old hints "best trial" and "best value" were not true by the
  numbers (weekly KES 71 a day, daily KES 99, monthly KES 100), so the picker now says "Lowest per day" on weekly.
  Check the monthly price, it costs more per day than weekly.
- **Checkout** (`PAYMENTS_OPEN` in `settings/MembershipPages.tsx`, currently `false`): while payments are off, the page
  says so and the pay button stays disabled with the reason beside it. Set it to `true` when the server accepts
  M-Pesa purchases. The flow is then ready: number check (07xx, 01xx, +254), prompt sent, waiting, paid, or
  timed-out and failed states, with the number kept for "Try again".
- **Sponsor page**: username search with Enter to search, a no-results and error state, a radio list of people
  (you are filtered out), then a plan and the same checkout.
- **Removed** the old "Upgrade to Premium" button on the Membership page. It called
  `POST /users/me/upgrade-premium`, which does not exist on the server, so it always failed. Premium features now
  shows a "See plans" button that opens Membership.

Before payments go live, two server gaps remain: `POST /payments/mpesa/stk` currently refuses every request, and its
request model has no `gift_username`, so a gifted payment would be treated as a purchase for the payer.

## Group info and contact info (third pass)

**Contact info** (mobile screen in the chat and the desktop right column) is now one shared component,
`components/ContactProfileView.tsx`. Before, the two were separate copies of the same layout.

- Header card with a larger avatar, name, verified badge, @username and a live status pill (Online, Typing,
  busy message, last seen).
- Action tiles: Message (hidden on desktop, where the chat is already open), Audio, Video and Mute. Mute shows its
  state and works as a toggle.
- About, then Details: Saved name (edit in a sheet with the reason shown if saving fails), Public name, Username
  and Phone (tap to copy), or "Not shared with you" when there is no number.
- Block or Unblock sits alone at the bottom and asks first. On desktop it now works; before it only showed
  "Block is available from chat options on mobile". The mobile screen keeps its existing block dialog.
- The unused `InfoDrawer.tsx` (stub buttons, not mounted anywhere) was left alone.

**Group info** (`screens/GroupInfo.tsx`) now has a stable header card and two tabs.

- Header card: group photo (camera button for anyone allowed to edit info), name, member count, who created it and
  when (only shown if the server sends it), a description that collapses after three lines, and tiles for Add,
  Invite link (share sheet, or copy where sharing is not available) and Mute.
- **Members** tab: list with Creator and Admin tags, "Not in your contacts" where it applies, and search that only
  appears once there are more than seven members. People who were invited but have not joined are in their own
  "Invited" list, and the member count no longer includes them.
- **Settings** tab: On this device (mute and pin, which are stored on this device only), Invite link with Copy and
  Share, Admin permissions (admins only; each hint says what the switch does right now), and Leave group at the
  bottom on its own.
- The tab you were on is remembered per group for the session.
- Removing a member now asks first and names the person. Before, it happened on tap. Leaving also names the group
  and the safe option is focused.
- Edit sheet has labelled fields, an error at the field when the name is empty, and "Remove group photo" moved here.
- Add members: choices are checkboxes for screen readers, the button says how many people it will invite, and
  search has a no-result message that quotes your text.
- The three copy-pasted permission handlers are one function. A failed permission change now says nothing was
  changed.

New files: `components/Tabs.tsx`, `components/ContactProfileView.tsx`. Shared `ActionTile` added to
`screens/settings/parts.tsx`. Changed: `GroupInfo.tsx`, `ChatWindow.tsx` (profile overlay and one shared mute
function), `components/desktop/ContactInfoPanel.tsx`.
