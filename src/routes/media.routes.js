'use strict';
const router = require('express').Router();
const rateLimit = require('express-rate-limit');
const { Readable, pipeline } = require('stream');

const store = require('../config/store');
const { publicPosts } = require('../services/public.service');
const AppError = require('../utils/AppError');
const asyncHandler = require('../utils/asyncHandler');
const { paramId } = require('../utils/input');
const optionalAdmin = require('../middleware/optionalAdmin');
const drive = require('../services/drive.service');
const poster = require('../services/poster.service');

// Pages load many images and videos make many small range requests, so media gets its own, roomier limit.
router.use(
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 6000,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, error: { code: 'RATE_LIMITED', message: 'Too many requests, slow down' } },
  })
);
router.use(optionalAdmin);

/**
 * Visitors may only fetch a file that belongs to something public: a published post
 * (attached file or thumbnail), a link thumbnail of a published post, or an active category cover.
 */
function isPubliclyAccessible(id) {
  const visible = new Set(publicPosts().map((p) => p.id));
  return (
    store.where('post_media', (pm) => pm.media_id === id && visible.has(pm.post_id)).length > 0 ||
    publicPosts().some((p) => p.thumbnail_media_id === id) ||
    store.where('external_links', (el) => el.thumbnail_media_id === id && visible.has(el.post_id)).length > 0 ||
    store.where('categories', (c) => c.is_active && c.cover_media_id === id).length > 0
  );
}

/** Safe value for the filename part of Content-Disposition (RFC 5987). */
function dispositionName(name) {
  const clean = name.replace(/[\u0000-\u001f\u007f"\\/]/g, '_');
  const ascii = clean.replace(/[^\x20-\x7e]/g, '_');
  return `filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(clean).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
}

function serve({ download }) {
  return asyncHandler(async (req, res) => {
    const id = paramId(req.params.id);
    const media = store.get('media_files', id);
    // Unknown, private and wrong-kind requests all look the same: "not found".
    if (!media) throw new AppError(404, 'File not found', 'NOT_FOUND');
    if (!req.admin && !poster.isInternal(req) && !isPubliclyAccessible(id)) throw new AppError(404, 'File not found', 'NOT_FOUND');
    if (download && media.file_type !== 'PDF') throw new AppError(404, 'File not found', 'NOT_FOUND');

    res.set({
      'Content-Type': media.mime_type,
      'Accept-Ranges': 'bytes',
      'Cache-Control': req.admin ? 'private, no-store' : 'public, max-age=3600, no-transform',
      'Content-Disposition':
        download ? `attachment; ${dispositionName(media.file_name)}`
        : media.file_type === 'VIDEO' ? 'inline'
        : `inline; ${dispositionName(media.file_name)}`,
    });

    if (req.method === 'HEAD') {
      if (media.file_size !== null && media.file_size !== undefined) res.set('Content-Length', String(media.file_size));
      return res.status(200).end();
    }

    // Only a plain single range such as "bytes=0-1023" is passed on; anything else gets the whole file.
    const range = /^bytes=\d*-\d*$/.test(req.get('range') || '') ? req.get('range') : undefined;

    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) controller.abort();
    });

    let upstream;
    try {
      upstream = await drive.openFile(media.drive_file_id, { range, signal: controller.signal });
    } catch (err) {
      if (err.code === 'DRIVE_FILE_NOT_FOUND') throw new AppError(404, 'File not found', 'NOT_FOUND');
      throw err;
    }

    res.status(upstream.status);
    for (const header of ['content-length', 'content-range']) {
      const value = upstream.headers.get(header);
      if (value) res.set(header, value);
    }
    if (!upstream.body) return res.end();
    pipeline(Readable.fromWeb(upstream.body), res, () => {}); // a closed browser tab is not an error
    return undefined;
  });
}

// GET /api/media/:id            show or stream the file (images, videos, PDFs)
router.get('/:id', serve({ download: false }));
// GET /api/media/:id/poster     the first frame of a video, as a JPEG (used as its thumbnail)
router.get(
  '/:id/poster',
  asyncHandler(async (req, res) => {
    const id = paramId(req.params.id);
    const media = store.get('media_files', id);
    if (!media || media.file_type !== 'VIDEO') throw new AppError(404, 'File not found', 'NOT_FOUND');
    if (!req.admin && !isPubliclyAccessible(id)) throw new AppError(404, 'File not found', 'NOT_FOUND');
    let jpeg;
    try {
      jpeg = await poster.posterFor(media);
    } catch (err) {
      console.error(err.message);
      throw new AppError(404, 'No thumbnail for this video', 'NOT_FOUND');
    }
    res.set({
      'Content-Type': 'image/jpeg',
      'Content-Length': String(jpeg.length),
      'Cache-Control': req.admin ? 'private, no-store' : 'public, max-age=86400',
    });
    return res.end(jpeg);
  })
);
// GET /api/media/:id/download   PDFs only. Videos and images have no download route by design.
router.get('/:id/download', serve({ download: true }));

module.exports = router;
