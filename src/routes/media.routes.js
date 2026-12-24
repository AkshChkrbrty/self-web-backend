'use strict';
const router = require('express').Router();
const rateLimit = require('express-rate-limit');
const { Readable, pipeline } = require('stream');

const { query } = require('../config/db');
const AppError = require('../utils/AppError');
const asyncHandler = require('../utils/asyncHandler');
const { paramId } = require('../utils/input');
const optionalAdmin = require('../middleware/optionalAdmin');
const drive = require('../services/drive.service');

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
async function isPubliclyAccessible(id) {
  const rows = await query(
    `SELECT (
        EXISTS (SELECT 1 FROM post_media pm JOIN v_public_posts p ON p.id = pm.post_id WHERE pm.media_id = ?)
     OR EXISTS (SELECT 1 FROM v_public_posts p WHERE p.thumbnail_media_id = ?)
     OR EXISTS (SELECT 1 FROM external_links el JOIN v_public_posts p ON p.id = el.post_id WHERE el.thumbnail_media_id = ?)
     OR EXISTS (SELECT 1 FROM v_public_categories c WHERE c.cover_media_id = ?)
     ) AS ok`,
    [id, id, id, id]
  );
  return Boolean(rows[0].ok);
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
    const rows = await query(
      'SELECT id, drive_file_id, file_name, mime_type, file_type, file_size FROM media_files WHERE id = ?',
      [id]
    );
    const media = rows[0];
    // Unknown, private and wrong-kind requests all look the same: "not found".
    if (!media) throw new AppError(404, 'File not found', 'NOT_FOUND');
    if (!req.admin && !(await isPubliclyAccessible(id))) throw new AppError(404, 'File not found', 'NOT_FOUND');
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
      if (media.file_size !== null) res.set('Content-Length', String(media.file_size));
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
// GET /api/media/:id/download   PDFs only. Videos and images have no download route by design.
router.get('/:id/download', serve({ download: true }));

module.exports = router;
