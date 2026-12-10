# Mnemo — skill notes that stick

Save what you learn, organised by **skill**, in a rich editor with real code and terminal blocks — then revise it with **spaced repetition**, **flashcards** and a progress **dashboard**.

## Features

- **Accounts** — sign in with a user ID and password. The admin creates accounts for other people on the **Users** page (and can reset their passwords or delete them). Each account has its own private skills, notes, index trackers, PDF and revision history; nobody sees anyone else's, the admin included. Flashcards are the admin's feature — other accounts have everything else.
- **Skills** — one per technology or subject, each with its own colour, icon, mastery score and revision queue.
- **Rich editor** (Tiptap, Quill-style toolbar) — headings, bold/italic/underline/strike, text colour, highlights, sub/superscript, alignment, bullet/numbered/check lists, quotes, links, images (upload, URL or paste a screenshot), tables and dividers. Type `/` for a block menu.
- **Code snippets** — syntax highlighting for 30+ languages, language picker and one-click copy.
- **Terminal command blocks** — Bash, Zsh, PowerShell or CMD, styled like a terminal window with per-line prompts. Comments and `\` continuations are detected, pasted prompts (`$ `, `PS> `) are stripped, and every command has its own copy button.
- **Callouts** — Info, Tip, Remember, Warning, Gotcha, Note.
- **Index trackers** — a second note type for following a course: list its topics (grouped into sections if it has them) and tick each one off as you finish it.
  - A progress bar shows the percentage complete for the whole course and for each section. The tracker page also shows topics left, topics done this week, a projected finish date at your recent pace, and what's up next.
  - Building the list is quick: paste the course's table of contents (lines like `Section 2: …` or `# Heading` become sections, `- [x]` lines arrive ticked), add *Lecture 1 … N* in one go, or type topics and press Enter. Rows can be reordered by dragging or with `Alt ↑ / ↓`.
  - Trackers appear in your notes and search with their progress, and the dashboard has a Course progress card. They aren't revised, so they stay out of due counts, sessions and mastery.
- **Lesson order** — put a skill's notes in the order you study them.
  - Drag and drop: on the skill's Notes tab (in *Lesson order*), pick up a card and drop it in its new place. The grid makes room as you drag, and the new order is saved straight away, with *Undo*. A mouse can drag the whole card; on touch screens use the grip handle; from the keyboard, focus the handle, press `Space`, move with the arrow keys and press `Space` again. You can also drag lessons in the PDF export dialog.
  - *Arrange* opens a list view for bigger changes: arrows or `Alt ↑ / ↓`, move to top or bottom, or sort by title (Lecture 2 before Lecture 10) or by date, then save.
  - The order numbers the lessons (*Lesson 3 of 12*), and Previous / Next on each note, Quick revise, the cheat sheet and PDF exports follow it. New notes go to the end.
- **PDF export** — download a whole skill, or a single note or tracker, as one PDF, built in your browser.
  - A skill export lets you pick which lessons to include and keeps your lesson order. It can add a cover page and a contents page whose entries link to their pages, and the PDF gets bookmarks for each lesson and its headings.
  - Notes keep their formatting: code with syntax colours, terminal blocks, callouts, tables, task lists, highlights, links and images. Trackers become checklists with progress bars. Key takeaways and flashcards are optional, as are A4 or US Letter paper and starting each lesson on a new page.
  - It uses the app's fonts (Geist, JetBrains Mono), with fallbacks for symbols, Greek, arrows and emoji. Text in scripts the bundled fonts don't cover (such as Hindi or Chinese) and images from sites that block downloads are flagged when you export.
- **Revision**
  - SM-2 spaced repetition per note and per flashcard (Again / Hard / Good / Easy, with the next interval shown on each button).
  - Sessions for *due*, *all*, *weak spots* or *important* notes, with a recall-first step before the note is shown.
  - **Recall mode** blurs bold text, highlights and code until you click them.
  - **Quick revise** shows every key takeaway in a skill on one page; the **cheat sheet** collects every command and snippet in a skill (copy all, export to Markdown).
- **Dashboard** — due count, streak, today's progress, 53-week activity heatmap, mastery breakdown, per-skill progress, a 14-day review forecast, and trends for 7/30/90 days.
- **PDF reader** — keep one PDF (up to 50 MB) per account and read it next to your notes. Uploading another PDF replaces it, but only once the new one has fully uploaded. The PDF is stored in MongoDB (GridFS), so no S3 or Azure Blob storage is needed.
  - Uploads go up in ~3.7 MB parts with progress, retries and cancel, so they also work on hosts that cap requests at 4.5 MB (Vercel). An upload keeps going while you use other pages.
  - The reader (PDF.js) loads only the pages you're viewing, then saves a copy in the browser so the PDF opens instantly next time.
  - It remembers your page across devices and adds search (`Ctrl F`), a clickable outline, zoom (buttons, `Ctrl` + scroll, pinch), dark pages, focus mode and download.
- **AI (optional)** — drafts key takeaways and flashcards from a note using Claude (`claude-opus-5-5`). Only runs when you click *Generate with AI*.
- **Search & command palette** (`Ctrl K`) across titles, tags, takeaways and note content.
- **Safety** — local draft autosave, unsaved-changes warning, JSON backup/restore, Markdown and PDF export.
- Light/dark/system themes, reduced-motion setting, responsive layout.

## Getting started

Requires Node.js 20.9+ and a MongoDB database (Atlas works).

```bash
npm install
cp .env.example .env   # then fill in the values
npm run dev            # http://localhost:3000
```

| Variable | Required | Purpose |
| --- | --- | --- |
| `MONGODB_URI` | yes | MongoDB connection string |
| `MONGODB_DB` | no | Database name (overrides the one in the URI) |
| `ANTHROPIC_API_KEY` | no | Enables AI takeaways and flashcards |
| `ADMIN_ID` | no | The admin's user ID (default `admin`) |
| `ADMIN_PASSWORD` | first start | The admin's first password (see below) |
| `ADMIN_RESET` | no | `true` for one start resets the admin password to `ADMIN_PASSWORD` |

### Accounts

The first time the app starts with no admin account, it creates one from `ADMIN_ID` and `ADMIN_PASSWORD`, and gives it everything saved before accounts existed — so an existing database simply becomes the admin's. After that, `ADMIN_PASSWORD` is no longer used: change the password in **Settings → Account**. If the admin password is ever lost, set `ADMIN_RESET=true` with a new `ADMIN_PASSWORD`, restart once, then remove `ADMIN_RESET`.

The admin adds people under **Users** (user ID + password — the dialog suggests a password and shows sign-in details to pass on). Passwords are stored as salted scrypt hashes; sessions are HttpOnly cookies, kept for 30 days while in use and revoked when a password changes or an account is deleted. Wrong passwords are throttled.

If your network refuses `mongodb+srv` DNS lookups (`querySrv ECONNREFUSED`, common on Windows), the app automatically retries through public DNS.

`npm install` (and `npm run dev` / `npm run build`) copies the PDF.js runtime files — workers, fonts, character maps and image decoders — from `node_modules` into `public/pdfjs`. That folder is generated, so it's git-ignored.

The PDF counts toward your database storage: up to 50 MB, and briefly up to twice that while a new PDF replaces the old one. The free Atlas tier has 512 MB in total.

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Development server |
| `npm run build` | Production build (includes type-checking) |
| `npm start` | Serve the production build |
| `npm run typecheck` | TypeScript only |

## Keyboard shortcuts

| Keys | Action |
| --- | --- |
| `Ctrl K` | Search & commands |
| `N` / `R` / `P` | New note / start revising / open the PDF reader |
| `Ctrl S` | Save note (in the editor) |
| `/` | Block menu (in the editor) |
| `Ctrl Alt C` / `Ctrl Alt T` | Code block / terminal block |
| `Space` | Reveal note or flip flashcard |
| `1`–`4` | Rate Again / Hard / Good / Easy |
| `E` | Edit the open note |
| `←` / `→`, `Ctrl F`, `+` / `−`, `F` | PDF reader: previous / next page, find, zoom, focus mode |
| `?` | All shortcuts |

## Tech

Next.js 16 (App Router) · React 19 · TypeScript · Tailwind CSS 4 · Tiptap 3 · PDF.js 6 · pdfmake (PDF export) · dnd-kit (drag and drop) · MongoDB/Mongoose 9 (GridFS for the PDF) · SWR · Motion · Recharts · Radix UI · Anthropic SDK.

```
app/            routes (pages + /api route handlers); proxy.ts sends signed-out visitors to /login
components/     UI: editor, reader, pdf, export (PDF export), charts, views, shell
lib/            shared logic (spaced repetition, dates, document utils, PDF limits)
lib/client/     data hooks, PDF upload / range loading / on-device copy
lib/server/     database models, validation, API helpers, accounts & sessions, PDF storage, AI
scripts/        copy-pdfjs.mjs (PDF.js runtime files → public/pdfjs),
                copy-pdf-fonts.mjs (fonts embedded in PDF exports → public/pdf-fonts)
```
