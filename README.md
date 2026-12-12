# Docs Lite — a lightweight collaborative document editor

A small Google-Docs-style app: create, rename, edit and share rich-text documents, and import `.txt` / `.md` files as new documents.

**Live URL:** see `SUBMISSION.md`  
**Stack:** Node.js (built-ins only, no npm dependencies) · SQLite via `node:sqlite` · plain HTML/CSS/JS front end

## Run it

Requires **Node.js 22.5+** (tested on 22.23 and works on 24). No `npm install` is needed.

```bash
node server.js            # http://localhost:3000
PORT=8080 node server.js  # another port
DB_PATH=/data/app.db node server.js   # another database file
```

The database file (`data/app.db`) and the seeded users are created automatically on first start.

## Run the tests

```bash
node --test test/app.test.js
```

## Demo accounts (password for all: `demo1234`)

| User | Email |
|---|---|
| Ada Lovelace | ada@example.com |
| Ben Carter | ben@example.com |
| Cara Singh | cara@example.com |

Ada owns a "Welcome to the editor" document that is shared with Ben as an editor. To try sharing: sign in as Ada, open a document, click **Share**, add `cara@example.com` as *Can view*, then sign in as Cara and open **Shared with me**.

## Features

- **Documents:** create, rename (title box), edit, autosave (debounced, with Saving / Saved indicator), reopen, delete (owner only).
- **Rich text:** bold, italic, underline, Heading 1, Heading 2, normal text, bulleted list, numbered list (toolbar + Ctrl+B/I/U).
- **File upload:** **.txt, .md and .markdown** only (max 500,000 characters). The file becomes a new editable document. Markdown support covers `#`/`##`/`###` headings, `-`/`*` bullets, `1.` lists, `**bold**` and `*italic*`. `.docx` is **not** supported. The supported types are shown in the UI and rejected with a clear message otherwise.
- **Sharing:** the owner can grant another existing user *view* or *edit* access and remove it. The document list separates **My documents** from **Shared with me** (with owner name and role badge). Viewers get a read-only editor.
- **Persistence:** SQLite (`users`, `sessions`, `documents`, `shares`).
- **Validation and errors:** titles must be 1–120 characters; request bodies are capped at 2 MB; invalid JSON, wrong file types, unknown share targets and unauthorised actions all return clear JSON errors that the UI shows as a message.

## API (JSON)

| Method | Path | Notes |
|---|---|---|
| POST | `/api/login`, `/api/logout` | cookie session |
| GET | `/api/me` | current user |
| GET / POST | `/api/docs` | list `{owned, shared}` / create |
| GET / PUT / DELETE | `/api/docs/:id` | read / save / delete (owner) |
| POST / DELETE | `/api/docs/:id/share[/:userId]` | owner only |
| POST | `/api/upload` | `{filename, text}` |

## Not done / known limits

- **No real-time co-editing.** Two people editing the same document at once: last save wins. A next step would be a version counter with conflict detection, then OT/CRDT.
- Sign-up is not built; users are seeded. Sharing works with existing users only.
- `.docx` import is not built (needs a zip + XML parser; no dependency was allowed in this environment).
- The editor uses `contenteditable` and `document.execCommand`, which browsers have deprecated but still support everywhere. A library like ProseMirror/Tiptap would be the production choice.
- Sessions never expire server-side before 7 days and there is no rate limiting on login.
- On hosts with an ephemeral disk (for example a free tier), the database resets on restart and is re-seeded.

## Deploying

A `Dockerfile` (Node 24 image) and `render.yaml` are included. Any host that can run `node server.js` and expose `PORT` works.
