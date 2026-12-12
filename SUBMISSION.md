# Submission — Docs Lite (collaborative document editor)

Candidate: Terhemba Jonathan Alumo · alumoterhemba@gmail.com

## Included in this folder
| File | What it is |
|---|---|
| `server.js`, `lib/content.js` | Node server (API, auth, SQLite, sharing, upload) and content helpers |
| `public/` | Front end (`index.html`, `app.js`, `style.css`) |
| `test/app.test.js` | Automated tests (`node --test test/app.test.js`) |
| `README.md` | Setup, run, features, demo users, limits |
| `ARCHITECTURE.md` | Architecture note |
| `AI_WORKFLOW.md` | AI-native workflow note |
| `Dockerfile`, `render.yaml`, `package.json` | Deployment / run files |
| `WALKTHROUGH_VIDEO_URL.txt` | Link to the 3–5 minute walkthrough video |

## Live product URL
LIVE_URL_HERE

## Walkthrough video
VIDEO_URL_HERE

## Test credentials (seeded; password for all `demo1234`)
- ada@example.com (owns a doc shared with Ben)
- ben@example.com (editor on Ada's welcome doc)
- cara@example.com (use to test view-only sharing)

## What works
Create / rename / edit / autosave / reopen / delete documents; bold, italic, underline, H1, H2, bullets, numbered lists; `.txt` / `.md` upload to a new document; sharing (view or edit) with owned vs shared lists and read-only mode; SQLite persistence; validation and error messages; 6 passing automated tests.

## Incomplete / not built
No real-time co-editing (last save wins), no `.docx` import, no sign-up, `execCommand`-based editor. See README "Not done".

## Next with 2–4 more hours
Version counter with conflict warning on save, `.docx` import, share-by-link, document search, Playwright UI tests.
