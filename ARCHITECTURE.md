# Architecture note

## Shape
One Node process serves both the JSON API and the static front end.

```
Browser (index.html + app.js + style.css)
   │  fetch JSON, cookie "sid"
   ▼
server.js  ── lib/content.js (sanitiser, txt/md → HTML)
   │
   ▼
SQLite (node:sqlite)  users · sessions · documents · shares
```

## Decisions and why
- **Zero dependencies.** The build environment had no package installs, and reviewers should not need `npm install` or paid services. Node's built-in `http`, `node:sqlite`, `crypto` and `node:test` cover everything needed.
- **SQLite.** One file, real constraints (`CHECK role IN ('view','edit')`, foreign keys with cascade deletes), trivial to run anywhere.
- **Auth.** Seeded users with scrypt-hashed passwords and random server-side session tokens in an `HttpOnly; SameSite=Lax` cookie. Enough for the sharing flows; a real product would add sign-up, password reset and CSRF tokens.
- **Authorisation in one place.** `need(docId, user, level)` resolves owner / edit / view and is used by every document route. A user with no access gets **404** (the document's existence is not revealed); a user with too little access gets **403**.
- **Documents are stored as sanitised HTML.** The editor is `contenteditable`; on every save the server runs an allow-list sanitiser (only p, br, b/strong, i/em, u, h1–h3, ul/ol/li, div, span, blockquote; **all attributes stripped**; script/style/iframe removed), so a malicious client cannot store script. Pasting into the editor is forced to plain text.
- **Autosave.** 700 ms debounce after typing, flush on navigation back, warning on tab close while unsaved, visible Saving / Saved / Not saved state.
- **Import.** The browser reads the file and sends `{filename, text}`; the server checks extension and size, converts `.txt` (paragraphs) or `.md` (small Markdown subset) to HTML and creates a document owned by the uploader.

## Trade-offs
- Last-write-wins instead of real-time collaboration (called out in the README).
- `execCommand` instead of an editor framework (smaller, but deprecated API).
- No pagination on the document list; fine for a demo.

## Testing
`test/app.test.js` (node:test, in-memory SQLite, real HTTP) covers: sanitiser, Markdown conversion, login failure and session requirement, create/rename/edit/reopen with sanitising, validation, the full sharing matrix (stranger 404, viewer 403, editor allowed, non-owner cannot share, unknown user, self-share, owned vs shared listings, revoking access) and upload accept/reject. A separate headless-Chrome run drove the real UI once (login, create, format, autosave, reload, share, sign in as the viewer and confirm the editor is read-only).
