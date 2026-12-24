'use strict';
const router = require('express').Router();
const asyncHandler = require('../utils/asyncHandler');
const { intParam, badRequest } = require('../utils/validators');
const { paramId } = require('../utils/input');
const svc = require('../services/adminMedia.service');
const drive = require('../services/drive.service');
const env = require('../config/env');
const AppError = require('../utils/AppError');

const { ALLOWED_UPLOAD_TYPES } = require('../config/mediaTypes');
const { parseDriveLink } = require('../utils/driveLink');

const cleanName = (name) => name.replace(/[\u0000-\u001f\u007f\\/]/g, '_').trim();

// POST /api/admin/media/upload?fileName=photo.jpg&description=optional
// Body: the raw file bytes. Header Content-Type must be the file's type (e.g. image/jpeg).
router.post('/upload', asyncHandler(async (req, res) => {
  const fileName = typeof req.query.fileName === 'string' ? cleanName(req.query.fileName) : '';
  if (!fileName || fileName.length > 255) throw badRequest('"fileName" is required (up to 255 characters) as a query parameter');
  if (req.query.description !== undefined && (typeof req.query.description !== 'string' || req.query.description.length > 500)) {
    throw badRequest('"description" must be text of at most 500 characters');
  }

  const mimeType = (req.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!ALLOWED_UPLOAD_TYPES.has(mimeType)) {
    throw new AppError(415, `This file type is not allowed. Allowed: ${[...ALLOWED_UPLOAD_TYPES].join(', ')}`, 'UNSUPPORTED_TYPE');
  }

  const lengthHeader = req.get('content-length');
  if (!lengthHeader || !/^\d+$/.test(lengthHeader)) throw new AppError(411, 'Content-Length header is required', 'LENGTH_REQUIRED');
  const size = Number(lengthHeader);
  if (size < 1) throw badRequest('The file is empty');
  if (size > env.maxUploadBytes) {
    throw new AppError(413, `File is too large (limit ${Math.floor(env.maxUploadBytes / 1024 / 1024)} MB)`, 'PAYLOAD_TOO_LARGE');
  }

  const uploaded = await drive.uploadFile({ stream: req, name: fileName, mimeType, size });
  try {
    const media = await svc.register({
      driveFileId: uploaded.id, fileName, mimeType, fileSize: uploaded.size,
      description: req.query.description || null,
    });
    res.status(201).json({ success: true, data: media });
  } catch (err) {
    console.error(`Uploaded to Drive (id ${uploaded.id}) but saving the record failed:`, err.message);
    throw err;
  }
}));

// POST /api/admin/media/import   body: { "link": "https://drive.google.com/file/d/.../view", "description": "optional" }
// (or { "driveFileId": "..." }). Registers a file that is already in Google Drive and shared as
// "Anyone with the link", reading its name, type and size from Google.
router.post('/import', asyncHandler(async (req, res) => {
  const body = req.body || {};
  let fileId = body.driveFileId;
  if (body.link !== undefined) {
    const parsed = parseDriveLink(body.link);
    if (!parsed) throw badRequest('That is not a Google Drive file link. Use the Share link of a file in Drive.');
    if (parsed.error === 'folder') throw badRequest('That link is a folder. Use the link of a single file.');
    fileId = parsed.fileId;
  }
  if (typeof fileId !== 'string' || !fileId) throw badRequest('"link" (or "driveFileId") is required');
  if (body.description !== undefined && (typeof body.description !== 'string' || body.description.length > 500)) {
    throw badRequest('"description" must be text of at most 500 characters');
  }
  const media = await svc.importFromDrive(fileId, { description: body.description });
  res.status(201).json({ success: true, data: media });
}));

// GET /api/admin/media?type=IMAGE&q=sunrise&page=1&limit=20
router.get('/', asyncHandler(async (req, res) => {
  const q = req.query;
  let type;
  if (q.type !== undefined) {
    type = typeof q.type === 'string' ? q.type.toUpperCase() : '';
    if (!svc.FILE_TYPES.includes(type)) throw badRequest(`"type" must be one of: ${svc.FILE_TYPES.join(', ')}`);
  }
  if (q.q !== undefined && typeof q.q !== 'string') throw badRequest('"q" must be text');
  const result = await svc.list({
    type,
    q: q.q ? q.q.trim().slice(0, 100) : undefined,
    page: intParam(q.page, { name: 'page', min: 1, max: 100000, fallback: 1 }),
    limit: intParam(q.limit, { name: 'limit', min: 1, max: 100, fallback: 20 }),
  });
  res.json({ success: true, data: result.items, meta: result.meta });
}));

router.post('/', asyncHandler(async (req, res) => res.status(201).json({ success: true, data: await svc.register(req.body) })));
router.get('/:id', asyncHandler(async (req, res) => res.json({ success: true, data: await svc.get(paramId(req.params.id)) })));
router.patch('/:id', asyncHandler(async (req, res) => res.json({ success: true, data: await svc.update(paramId(req.params.id), req.body) })));
router.delete('/:id', asyncHandler(async (req, res) => res.json({ success: true, data: await svc.remove(paramId(req.params.id)) })));

module.exports = router;
