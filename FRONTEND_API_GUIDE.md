# World of Akash: API guide for the Flutter apps

This is everything the controller website and the viewer website/app need to talk to the backend.
All examples below come from real responses of the tested backend.

```
Controller website ──► /api/auth/*  and  /api/admin/*   (needs the admin token)
Viewer website/app ──► /api/public/*  and  /api/media/* (no login)
```

## 1. Basics

| Thing | Value |
|---|---|
| API base URL | `http://localhost:4000/api` while developing |
| Media files | `http://localhost:4000` + the `url` field, for example `http://localhost:4000/api/media/8` |
| Format | JSON in, JSON out. Send `Content-Type: application/json` on POST/PATCH/PUT |
| Success | `{ "success": true, "data": ... }` (lists also have `"meta"`) |
| Error | `{ "success": false, "error": { "code": "NOT_FOUND", "message": "Post not found" } }` |
| Dates | ISO 8601 in UTC, for example `2026-12-24T04:53:27.000Z`. Convert to local time for display |
| Pagination | `?page=1&limit=12`. `meta` = `{ page, limit, total, totalPages }` |
| Health check | `GET /api/health` |

**Flutter Web and CORS.** The browser only talks to the API if the website's address is listed in the
backend's `.env` under `CORS_ORIGINS`. `flutter run -d chrome` picks a random port every time, so pin it:
`flutter run -d chrome --web-port=3000` and keep `http://localhost:3000` in `CORS_ORIGINS`.
When you deploy, add the real website address. Mobile apps are not affected by CORS.

**Media URLs.** Every file in a response has a relative `url` such as `/api/media/8`. Put the server address
in front of it. Never try to build file URLs yourself and never expect a Google Drive link: the backend
never reveals Drive links or ids.

## 2. Viewer endpoints (public, no login)

### Homepage in one call: `GET /api/public/home`
```json
{
  "success": true,
  "data": {
    "settings": { "site_title": "Welcome to the World of Akash", "homepage_welcome_text": "Welcome to the World of Akash", "homepage_carousel_count": "6" },
    "carousel":   [ { "post": { "id": 1, "title": "Rivers and Mornings", "slug": "rivers-and-mornings" },
                      "image": { "id": 1, "type": "IMAGE", "mimeType": "image/jpeg", "fileName": "sunrise.jpg", "description": "Sunrise by the river", "size": 2480112, "url": "/api/media/1" } } ],
    "categories": [ { "id": 1, "name": "Images", "slug": "images", "description": "Photographs and illustrations", "postCount": 1, "cover": { "id": 1, "url": "/api/media/1" } } ],
    "quotes":     [ { "id": 12, "title": "On beginnings", "slug": "on-beginnings", "type": "QUOTE", "excerpt": "Akash", "quote": "Every large thing began as a small, stubborn attempt.", "isFeatured": true, "publishedAt": "2026-12-24T04:53:27.000Z", "thumbnail": null } ],
    "stories":    [ "...post items..." ],
    "videos":     [ "...post items..." ],
    "documents":  [ "...post items..." ],
    "featured":   [ "...post items..." ]
  }
}
```
- Sections: `carousel` (photos from featured image posts), `categories` (the navigation tiles), `quotes` (featured),
  `stories` (latest), `videos` (latest), `documents` (featured PDFs), `featured` (other featured posts).
- `settings` values are always **strings** (`"6"`, not `6`). Only keys starting with `site_` or `homepage_` appear.
- The owner controls what shows up (and how many) from the controller site, so never hard-code it.

### Lists: `GET /api/public/posts`
Query (all optional): `type` (IMAGE, VIDEO, STORY, QUOTE, PDF, EXTERNAL_LINK, AUDIO), `category` (slug),
`featured=true`, `sort` (`newest` default, `oldest`, `custom` = the owner's own order), `page`, `limit` (1 to 50, default 12).
```json
{ "success": true,
  "data": [ { "id": 17, "title": "A poem", "slug": "a-poem", "type": "PDF", "excerpt": null, "isFeatured": false,
              "publishedAt": "2026-12-24T04:53:28.000Z", "thumbnail": null, "categories": [] } ],
  "meta": { "page": 1, "limit": 2, "total": 14, "totalPages": 7 } }
```
Quote items also carry `"quote"` (the text). `excerpt` holds the attribution (author).
Stories are not included in full here, only in the detail call.

### One post: `GET /api/public/posts/:slug`
```json
{ "success": true,
  "data": {
    "id": 13, "title": "Beach day", "slug": "beach-day", "type": "VIDEO", "excerpt": "Sun and sand",
    "isFeatured": false, "publishedAt": "2026-12-24T04:53:27.000Z", "updatedAt": "2026-12-24T04:53:27.000Z",
    "thumbnail": { "id": 9, "type": "IMAGE", "mimeType": "image/jpeg", "fileName": "cover.jpg", "description": null, "size": 500, "url": "/api/media/9" },
    "content": null, "contentFormat": null,
    "media": [ { "id": 8, "type": "VIDEO", "mimeType": "video/mp4", "fileName": "Beach day.mp4", "description": null, "size": 30000, "url": "/api/media/8" } ],
    "link": null,
    "categories": []
  } }
```
How to show each type:

| `type` | What to render |
|---|---|
| `IMAGE` | `media[]` is the gallery in display order. Use `thumbnail` for cards. Full screen = the same `url` |
| `VIDEO` | Play `media[0].url` in a video player. Seeking works (the server supports range requests). There is no download |
| `STORY` | `content` is **Markdown** (`contentFormat: "markdown"`). Render with a Markdown widget |
| `QUOTE` | `quote` / `content` is the text, `excerpt` is the author |
| `PDF` | View: open `media[0].url`. Download: `media[0].downloadUrl` (PDFs only) |
| `EXTERNAL_LINK` | `link` = `{ url, title, description, thumbnail }`. Open `link.url` in the browser |
| `AUDIO` | Play `media[0].url` in an audio player (voice recordings, music). Seeking works. There is no download |

A post that is a draft, archived, scheduled for later, or does not exist all answer **404**.

### Categories: `GET /api/public/categories`
Active categories with `postCount` and `cover`. Open one with `GET /api/public/posts?category=<slug>`.

## 3. Files: `/api/media/:id`

| Route | Use |
|---|---|
| `GET /api/media/:id` | Show or stream an image, video or PDF. Supports `Range` (video seeking) and `HEAD` |
| `GET /api/media/:id/download` | PDFs only, as a download. Videos, photos and audio give 404 |

A visitor can open a file only while it belongs to something public. If the owner unpublishes a post,
its files immediately answer 404. Possible errors: `404` (not available), `503` (Google Drive busy, retry later),
`502` (file temporarily unavailable).

## 4. Controller endpoints (admin, login required)

### Login: `POST /api/auth/login`
```json
{ "login": "yourusername or email", "password": "..." }
```
```json
{ "success": true, "data": { "token": "<JWT>", "tokenType": "Bearer", "expiresIn": "12h",
                             "admin": { "id": 1, "username": "tester", "email": "t@example.com" } } }
```
Send the token on every admin request: `Authorization: Bearer <token>`.
- It lasts 12 hours. After that you get `401` with code `TOKEN_EXPIRED`: send the owner back to the login screen.
- 10 wrong passwords from one network address lock login for 15 minutes (`429`, code `TOO_MANY_ATTEMPTS`).
- `GET /api/auth/me` returns the logged-in admin. `POST /api/auth/change-password` takes `{ currentPassword, newPassword }` (10 to 72 characters).
- There is no logout call: just delete the token on the device.

### Creating posts: `POST /api/admin/posts`
This is the "Create Post" box in your diagram. Common fields:

| Field | Meaning |
|---|---|
| `title` | required, up to 255 characters |
| `contentType` | required: IMAGE, VIDEO, STORY, QUOTE, PDF, EXTERNAL_LINK, AUDIO. Cannot be changed later |
| `status` | `DRAFT` (default), `PUBLISHED`, `ARCHIVED` |
| `excerpt` | short text (up to 500). For quotes: the author |
| `content` | the text of a story (Markdown) or a quote |
| `isFeatured` | true/false: shows it in the homepage's featured sections |
| `displayOrder` | whole number, lower = earlier when sorting by `custom` |
| `publishedAt` | optional date **with timezone**, e.g. `2027-01-01T09:00:00Z`. A future date schedules the post |
| `categoryIds` | list of category ids |
| `mediaLinks` | list of Google Drive share links, in display order (the diagram's "upload google drive link") |
| `thumbnailLink` | Drive link of a cover image (or send `thumbnailMediaId`) |
| `slug` | optional. Made from the title if missing |

The recipes:

```jsonc
// Quote: simple text
{ "title": "On beginnings", "contentType": "QUOTE", "content": "Every large thing began as a small, stubborn attempt.", "excerpt": "Akash", "status": "PUBLISHED", "isFeatured": true }

// Video: a Drive link
{ "title": "Beach day", "contentType": "VIDEO", "status": "PUBLISHED", "excerpt": "Sun and sand",
  "mediaLinks": ["https://drive.google.com/file/d/FILE_ID/view?usp=sharing"],
  "thumbnailLink": "https://drive.google.com/file/d/COVER_ID/view?usp=sharing" }

// Photo gallery: several links, in order
{ "title": "Rivers and mornings", "contentType": "IMAGE", "status": "PUBLISHED", "mediaLinks": ["<link 1>", "<link 2>", "<link 3>"] }

// Audio / voice recording
{ "title": "Morning thought", "contentType": "AUDIO", "status": "PUBLISHED", "excerpt": "Recorded on the terrace", "mediaLinks": ["<link>"] }

// PDF
{ "title": "Travel notes", "contentType": "PDF", "status": "PUBLISHED", "mediaLinks": ["<link>"] }

// Story (Markdown)
{ "title": "Why I started writing", "contentType": "STORY", "status": "PUBLISHED", "content": "# Hello\n\nIt began with a notebook..." }

// External link
{ "title": "A star map", "contentType": "EXTERNAL_LINK", "status": "PUBLISHED",
  "link": { "url": "https://stellarium-web.org", "title": "Stellarium Web", "description": "A free planetarium", "thumbnailLink": "<optional Drive link>" } }
```
The reply is the full post (`201`). Rules the backend enforces (the messages are readable, show them to the owner):
- A **published** post must be complete: a story or quote needs text, a link post needs a link, an image/video/PDF post needs a file. Otherwise `422 NOT_READY_TO_PUBLISH`. Drafts may be incomplete.
- IMAGE posts accept only images, VIDEO only videos, PDF only PDFs, AUDIO only audio files. QUOTE and EXTERNAL_LINK take no files. A story may carry attachments of any kind.
- Every Drive file must be shared as **"Anyone with the link"**, with Drive's "viewers can download" option left on. If not, the owner sees `404 DRIVE_FILE_NOT_FOUND` with instructions.
- Use either `mediaLinks` or `mediaIds` (ids of files already registered), never both.

### Everything else for the controller

| Call | Purpose |
|---|---|
| `GET /api/admin/posts?status=&type=&category=<id>&q=&page=&limit=` | All posts, drafts included (newest edits first) |
| `GET /api/admin/posts/:id` | One post for the edit form (includes `status`, `displayOrder`, categories with `isActive`) |
| `PATCH /api/admin/posts/:id` | Edit. Send only the fields that change. `mediaLinks` replaces the file list |
| `DELETE /api/admin/posts/:id` | Delete the post. Files in Google Drive are never deleted |
| `POST /api/admin/posts/:id/publish` | Publish now. Body `{ "publishedAt": "<future date>" }` schedules it |
| `POST /api/admin/posts/:id/unpublish` | Back to draft |
| `PUT /api/admin/posts/reorder` | Body `{ "items": [ { "id": 3, "displayOrder": 1 }, ... ] }` for drag-and-drop ordering |
| `GET/POST /api/admin/categories`, `GET/PATCH/DELETE /api/admin/categories/:id` | Categories: `name`, `slug`, `description`, `coverMediaId`, `displayOrder`, `isActive`. Deleting one never deletes its posts |
| `GET /api/admin/media`, `POST /api/admin/media/import` `{ "link": "..." }`, `PATCH/DELETE /api/admin/media/:id` | Files library. A file used anywhere cannot be deleted (`409 IN_USE`) |
| `GET /api/admin/settings`, `PUT /api/admin/settings` `{ "settings": { "homepage_latest_stories": 5 } }` | Homepage options. Keys starting `site_`/`homepage_` are public |
| `GET /api/admin/stats` | Dashboard numbers: posts by status and type, categories, files |

Admin responses are never cached. To preview a draft's files, the request to `/api/media/:id` must carry the
admin `Authorization` header (see tips below).

## 5. Error codes you will meet

| HTTP | `error.code` | Meaning |
|---|---|---|
| 400 | `VALIDATION_ERROR`, `INVALID_JSON`, `INVALID_REFERENCE` | Something in the request is wrong. `message` says what |
| 401 | `UNAUTHORIZED`, `TOKEN_EXPIRED`, `INVALID_CREDENTIALS` | Not logged in, session over, or wrong password |
| 404 | `NOT_FOUND`, `DRIVE_FILE_NOT_FOUND` | Missing/hidden item, or Drive cannot read the file |
| 409 | `CONFLICT`, `IN_USE` | Duplicate slug/name, or the item is still used elsewhere |
| 413/415 | `PAYLOAD_TOO_LARGE`, `UNSUPPORTED_TYPE` | Request too big, or file type not allowed |
| 422 | `NOT_READY_TO_PUBLISH` | Post is incomplete for publishing |
| 429 | `RATE_LIMITED`, `TOO_MANY_ATTEMPTS` | Slow down |
| 502/503 | `DRIVE_*` | Google Drive problem. Try again later |
| 500 | `INTERNAL_ERROR` | Server fault |

Always read `error.message` for the text to show a person, and `error.code` for logic.

## 6. Flutter tips (examples, not compiled here)

```dart
const host = 'http://localhost:4000';
const apiBase = '$host/api';
String mediaUrl(String path) => '$host$path';   // path = media['url']

// login
final res = await http.post(Uri.parse('$apiBase/auth/login'),
    headers: {'Content-Type': 'application/json'},
    body: jsonEncode({'login': user, 'password': pass}));
final json = jsonDecode(res.body);
if (json['success'] == true) token = json['data']['token']; // keep it in flutter_secure_storage

// authenticated call
final r = await http.get(Uri.parse('$apiBase/admin/posts'),
    headers: {'Authorization': 'Bearer $token'});
```
- **Video:** `VideoPlayerController.networkUrl(Uri.parse(mediaUrl(media['url'])))` (package `video_player`; for a nicer UI `chewie`).
- **Stories:** `MarkdownBody(data: post['content'])` (package `flutter_markdown`).
- **Images:** `Image.network(mediaUrl(thumb['url']))`. Use `thumbnail` for cards and the gallery's `url` for full screen.
- **PDF download:** `launchUrl(Uri.parse(mediaUrl(media['downloadUrl'])))` (package `url_launcher`).
- **Previewing unpublished files in the controller:** the request needs the header. `Image.network(url, headers: {'Authorization': 'Bearer $token'})` and
  `VideoPlayerController.networkUrl(uri, httpHeaders: {...})` work on mobile. On Flutter Web the browser's image/video tags cannot add headers, so
  fetch the bytes yourself with `http.get` and use `Image.memory`, or preview after publishing/scheduling.
- **After an edit, refresh lists** from the server rather than editing local copies.
- Treat any `401` on an admin call as "log in again".

## 7. Limits worth knowing
- Slugs are lowercase letters, numbers and hyphens. Titles up to 255 characters, excerpts and descriptions up to 500, categories names up to 100.
- Story text up to about 900,000 characters. Request bodies up to 1 MB.
- General rate limit: 600 requests per 15 minutes per address. File streaming has its own, higher limit.
- Allowed file types: JPEG, PNG, WebP, GIF, AVIF, MP4, WebM, MOV, PDF, and audio (MP3, M4A, AAC, WAV, FLAC, OGG, Opus, WebM audio, 3GP, AMR). No SVG.
