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

## Printing, pagination and error messages (latest round)

**Printouts and PDFs** (Print and Export → PDF)
- Coloured **SafeChat.** wordmark as the letterhead at the top, with a brand-colour rule, the report title, and who printed
  it and when.
- Your login logo as a **faded watermark in the centre of every page** (about 6 cm wide, 12% opacity).
- Print prints **all** results that match your filters (up to 3,000 newest), not just the page on screen.
- The browser's own Print (Ctrl+P) on any page now drops the sidebar and controls and adds the same letterhead and
  watermark.

**Print and Export on every list**: Users, Admin team, Access requests, Support tickets, Reports, Payments, Audit log and
Backups (Payments and Audit already had them). A single support ticket also has its own print icon (the whole
conversation). The Overview has a Print button too.

**Pagination, redesigned** (`Pager` in `ui.tsx`)
- "Showing 26–50 of 163", first / previous / numbered pages with "…" / next / last, and "Page 3 of 7" on phones.
- Rows per page: 25, 50 or 100 (Backups: 10, 25, 50).
- The current page is highlighted, buttons that can't be used are disabled, and a page past the end (after a filter or a
  refresh) corrects itself.
- Changing a filter, search or page size returns to page 1. Jumping from the bottom of a long page scrolls the table back
  into view.

**Things I added that you did not list**
- Filters, page and page size live in the address, so reload, back and shared links land on the same view
  (`#/users?status=banned&page=3`).
- Active filters show as removable tags with the result count (also announced to screen readers) and a "Reset filters"
  button. "No results for these filters" is now different from "nothing here yet".
- Clear login and request errors. A rate limit now says "Too many attempts, wait a minute", a sleeping or down server
  says so, and a wrong API address (`VITE_API_URL`) or CORS problem is named, instead of "Request failed (429)".

## Checks run (this round)

Typecheck and build pass. 33 new checks in a simulated browser: page window maths, every pager button, page-size change,
out-of-range correction, URL state, the Users list against a fake server (paging, filtering, no-results, reset), the
print page (wordmark, watermark, escaping), the PDF (5 pages: 1 letterhead + 5 watermarks drawn) and the error messages.
The earlier 28 chat and page checks still pass. I could not look at a printout or the screens in a real browser.

## Letterhead and pagination, second pass

**Letterhead** (Print, PDF, and the browser's own Print):
- Left to right: the **emblem**, then the coloured **SafeChat.** wordmark. On the right: "SafeChat Admin", then the company
  **email**, then the company **phone in bold**. A brand-colour rule closes the header, then the title and the rest.
- The email and phone come from `admin/.env`: `VITE_COMPANY_EMAIL` and `VITE_COMPANY_PHONE` (see `.env.example`). A line
  that is empty is left out. Rebuild or restart the portal after changing them (Vite reads them at build time).
- The faded logo watermark is unchanged (centre of every page).

**Pagination** (`Pager` in `ui.tsx`):
- **Rows per page** is now a proper dropdown (10, 25, 50, 100; Backups 10, 25, 50). It appears as soon as there is more
  data than the smallest size, works with the keyboard (arrows, Home, End, Esc) and opens upward from the bar.
- **Page box**: "Page [ 3 ] of 20". Type a number and press Enter (or click away) to jump. Letters are ignored and a number
  past the end goes to the last page. Shown on lists with more than 7 pages, and always on phones, where the numbered
  buttons give way to Previous, the page box and Next.
- The bar **sticks to the bottom of the screen** while a long table is on view, so you never scroll to reach it.
- Still included: "Showing 26–50 of 163", first / previous / numbered pages with "…" / next / last, automatic correction
  of a page past the end, and return to page 1 when a filter or the page size changes.

Checks: 49 simulated-browser checks pass for the pager, URL state, print page, PDF and error messages, plus the earlier
28 chat and page checks. I could not look at the screens or a printout in a real browser.
