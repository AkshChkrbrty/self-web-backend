# World of Akash: Backend

Building the Flutter apps? Read **FRONTEND_API_GUIDE.md** first.

Node.js + Express API for "Welcome to the World of Akash". Data lives in **Google Firestore** (Firebase, free plan).

## Firebase setup (once)
1. In the [Firebase console](https://console.firebase.google.com) create a project, then **Build → Firestore Database → Create database** (production mode, a region near you, e.g. `asia-south1` Mumbai).
2. **Project settings (gear) → Service accounts → Generate new private key.** This downloads a `.json` key. Keep it private: it gives full access to your data. Never put it in Git.
3. On your PC: set `FIREBASE_KEY_FILE=` in `.env` to that file's path. On Render: paste the whole file's contents as `FIREBASE_SERVICE_ACCOUNT`.
4. Copy your existing MySQL data across once: `npm run migrate -- --yes` (reads the `DB_*` settings).
5. No admin yet? `npm run create-admin`.

How it works: the server reads all documents once at startup and keeps them in memory, writes every change straight to Firestore, and checks once a minute whether a script changed data elsewhere. A personal site stays far inside Firestore's free daily quota.

> Sections below that mention MySQL describe the old setup; the API itself is unchanged.

## Run it

1. Install Node.js 18 or newer.
2. In this folder run: `npm install`
3. Copy `.env.example` to `.env` and set `DB_USER` and `DB_PASSWORD` to your MySQL login.
   Also set `JWT_SECRET` to a long random value (the command to generate one is in `.env.example`).
4. Make sure the `world_of_akash` database exists (you already ran `01_schema.sql`).
5. Start the server: `npm run dev` (auto-restarts on changes) or `npm start`.
6. Open http://localhost:4000/api/health. You should see `"status":"ok"`.

## Admin account

Run `npm run create-admin` once. It asks for a username, email and password (typed hidden) and
creates the single admin account. If an admin already exists (for example the placeholder from the
sample data) it is replaced after you confirm.

## Auth API

| Method | Route | Needs token | Purpose |
|---|---|---|---|
| POST | `/api/auth/login` | no | body `{ "login": "username or email", "password": "..." }`, returns a token |
| GET | `/api/auth/me` | yes | returns the logged-in admin |
| POST | `/api/auth/change-password` | yes | body `{ "currentPassword": "...", "newPassword": "..." }` |

Send the token on protected routes as the header `Authorization: Bearer <token>`.
Failed logins are limited to 10 per 15 minutes per IP address.

## Public API (no login, read-only)

| Route | Purpose |
|---|---|
| `GET /api/public/home` | Everything the homepage needs in one call: settings, carousel, categories, quotes, stories, videos, documents, featured |
| `GET /api/public/categories` | Active categories with the number of published posts and a cover image |
| `GET /api/public/posts` | Paginated list. Optional: `type` (IMAGE, VIDEO, STORY, QUOTE, PDF, EXTERNAL_LINK), `category` (slug), `featured=true`, `sort` (newest, oldest, custom), `page`, `limit` (1-50, default 12) |
| `GET /api/public/posts/:slug` | One post with full content, categories, media list and link |

Only PUBLISHED posts whose publish date has arrived are ever returned. Drafts, archived and scheduled
posts give a 404. Google Drive IDs are never exposed. Files are referred to by `/api/media/:id` URLs,
which are built in step 5. Videos have no `downloadUrl`; PDFs do.

Public settings: only keys starting with `site_` or `homepage_` are visible to visitors.
Any other key in `site_settings` stays private.

## Admin API (login required)

Send `Authorization: Bearer <token>` on every request. Responses are never cached.

| Route | Purpose |
|---|---|
| `GET /api/admin/stats` | Counts of posts by status and type, categories, media files |
| `GET /api/admin/posts` | All posts including drafts. Filters: `status`, `type`, `category` (id), `q` (title search), `page`, `limit` |
| `POST /api/admin/posts` | Create a post. Required: `title`, `contentType`. Optional: `slug`, `excerpt`, `content`, `status`, `isFeatured`, `displayOrder`, `publishedAt`, `thumbnailMediaId`, `categoryIds`, `mediaIds` (in display order), `link` |
| `GET/PATCH/DELETE /api/admin/posts/:id` | Read, edit (send only what changes) or delete one post |
| `POST /api/admin/posts/:id/publish` | Publish now, or schedule with `{ "publishedAt": "2027-01-01T09:00:00Z" }` |
| `POST /api/admin/posts/:id/unpublish` | Back to draft |
| `PUT /api/admin/posts/reorder` | `{ "items": [ { "id": 3, "displayOrder": 1 } ] }` |
| `GET/POST /api/admin/categories`, `GET/PATCH/DELETE /api/admin/categories/:id` | Manage categories (`name`, `slug`, `description`, `coverMediaId`, `displayOrder`, `isActive`) |
| `GET/POST /api/admin/media`, `GET/PATCH/DELETE /api/admin/media/:id` | Media records. POST registers a file that is already in Google Drive. |
| `GET/PUT /api/admin/settings`, `DELETE /api/admin/settings/:key` | Site settings. Keys starting with `site_` or `homepage_` are public. |

Rules the API enforces:
- A post's `contentType` cannot be changed after creation.
- IMAGE, VIDEO and PDF posts accept only files of that kind. QUOTE and EXTERNAL_LINK posts take no files.
- A post can be PUBLISHED only when complete (story/quote has content, link post has a link, image/video/pdf post has a file). Drafts can be incomplete.
- Dates must include a timezone, e.g. `2026-12-25T10:00:00Z` or `2026-12-25T15:30:00+05:30`. A future date schedules the post.
- Deleting a post or category never deletes media. A media record that is in use (in a post, as a thumbnail or as a cover) cannot be deleted.
- Nothing here ever deletes a file from Google Drive.
- If a slug is not supplied it is made from the title (`hello-world`, `hello-world-2`, ...).

## Link mode (easiest): play videos from Google Drive links

No sign-in, no tokens. You keep your videos in Drive, paste their share links into a spreadsheet, and the
backend streams them through your own player. Visitors never see the Drive link.

1. Google Cloud Console: create (or pick) a project, then enable the **Google Drive API**
   (APIs & Services -> Library).
2. APIs & Services -> Credentials -> **Create credentials -> API key**. Open the key, under
   "API restrictions" choose **Restrict key -> Google Drive API**, and save. (Do not add a website/referrer
   restriction: the server, not a browser, uses this key.)
3. Put it in `.env` as `GOOGLE_API_KEY=...` and restart the server.
4. In Google Drive, for each video: Share -> General access -> **Anyone with the link** -> Viewer.
   Keep "Viewers and commenters can see the option to download, print, and copy" switched ON. If it is off,
   Google refuses to hand the file to the server. Your website still offers no download for videos.
5. Test one link: `npm run drive-check -- "https://drive.google.com/file/d/XXXX/view?usp=sharing"`
6. Copy `templates/videos-template.xlsx` (or `.csv`), fill in one row per video, then run:
   `npm run import-links -- my-videos.xlsx`  (add `--dry-run` to check first, `--draft` to keep them private).

Spreadsheet columns: `title` and `link` are required; `description`, `category` (comma separated, created
automatically), `thumbnail` (Drive link of a cover image), `featured` (yes/no), `status` (published/draft) and
`date` (2026-12-25) are optional. Photos, PDFs and audio work too; the type is detected from the file.
Running it again updates existing items instead of creating copies; an empty cell leaves that field unchanged.
You can also paste a single link through the API: `POST /api/admin/media/import {"link": "..."}`.

Trade-off: a file shared as "Anyone with the link" can be opened by anyone who has the link, so keep the
spreadsheet private. The website itself never reveals the link.

## Connect Google Drive (optional): upload from the dashboard

Only needed if you want to upload files through the API instead of pasting links.

The app uses YOUR Google account (not a service account, which has no storage space on a personal Drive).
Visitors never touch Drive: files go Drive -> this server -> visitor.

1. Google Cloud Console (console.cloud.google.com): create a project, then enable the **Google Drive API**
   (APIs & Services -> Library).
2. Set up the OAuth consent screen (also called Google Auth Platform): app name, your email, user type **External**.
3. Set the publishing status to **In production**. If it stays on "Testing", Google expires the sign-in after 7 days.
   (No verification is needed for personal use; you will see an "unverified app" warning once, which is fine.)
4. Create an **OAuth client ID** of type **Desktop app**. Copy the Client ID and Client secret into `.env`
   as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
5. Run `npm run drive-auth`, approve in the browser, and paste the printed `GOOGLE_REFRESH_TOKEN=...` line into `.env`.
   - Default: the app can only see files it creates itself.
   - `npm run drive-auth -- --read-existing` also lets it read files already in your Drive (needed for `import`).
6. Run `npm run drive-setup`. It checks the connection and creates a private folder; paste the printed
   `GOOGLE_DRIVE_FOLDER_ID=...` line into `.env`. Run it again to confirm "Upload folder is ready".
7. Restart the server.

Keep `.env` private: the refresh token is a key to your Drive. If it leaks, remove the app at
https://myaccount.google.com/permissions and run `npm run drive-auth` again.

## Files API

| Route | Who | Purpose |
|---|---|---|
| `POST /api/admin/media/upload?fileName=photo.jpg&description=...` | admin | Body = the raw file; header `Content-Type` = the file's type. Streams it into Drive and creates the media record. |
| `POST /api/admin/media/import` | admin | `{ "link": "<Drive share link>" }` registers a file that is already in Drive (link mode, or full sign-in with `--read-existing`) |
| `GET /api/media/:id` | visitors | Shows or streams a file (supports Range, so video seeking works) |
| `GET /api/media/:id/download` | visitors | PDFs only, as a download |

A visitor can fetch a file only while it belongs to something public (a published post, a published post's
thumbnail or link thumbnail, or an active category cover). Unpublish a post and its files stop working at once.
An admin token also works on `/api/media/:id` so you can preview files in drafts.
Allowed files: JPEG, PNG, WebP, GIF, AVIF, MP4, WebM, MOV, PDF and audio (MP3, M4A, AAC, WAV, FLAC, OGG, Opus, WebM audio, 3GP, AMR). Not SVG.
Post types: IMAGE, VIDEO, STORY, QUOTE, PDF, EXTERNAL_LINK, AUDIO.
**Upgrading an existing database to get AUDIO:** run `04_migration_add_audio.sql` once in MySQL Workbench.
The size limit is `MAX_UPLOAD_MB` (default 2048).

## Folder layout

- `src/server.js`: starts the server, checks the database, shuts down cleanly
- `src/app.js`: security headers, CORS, rate limit, JSON parsing, routes, error handling
- `src/config/`: environment settings and the MySQL connection pool (UTC)
- `src/middleware/`: 404 handler, error handler, `requireAdmin` (protects admin routes)
- `src/routes/`: API routes (`/api/health`, `/api/auth/*`)
- `src/services/`: business logic (password hashing, tokens, Google Drive access)
- `scripts/`: one-off tools: `create-admin.js`, `import-links.js`, `drive-check.js`, `drive-auth.js`, `drive-setup.js`
- `templates/`: spreadsheet templates for `import-links`
- `src/utils/`: small helpers (`AppError`, `asyncHandler`)

## Response format

Success: `{ "success": true, "data": ... }`
Error:   `{ "success": false, "error": { "code": "...", "message": "..." } }`

## Notes

- Never commit `.env`. It is already in `.gitignore`.
- Always pass user input to `query(sql, params)` as parameters, never by joining strings into SQL.
- `DB_ALLOW_PUBLIC_KEY_RETRIEVAL=1` is for local MySQL only. For a hosted database use `DB_SSL=1` instead.
