'use strict';
const store = require('../config/store');
const AppError = require('../utils/AppError');
const { badRequest } = require('../utils/validators');
const input = require('../utils/input');
const env = require('../config/env');
const drive = require('./drive.service');
const { ALLOWED_UPLOAD_TYPES } = require('../config/mediaTypes');
const { ID_RE } = require('../utils/driveLink');

const FILE_TYPES = ['IMAGE', 'VIDEO', 'PDF', 'AUDIO', 'OTHER'];
const DRIVE_ID_RE = /^[A-Za-z0-9_-]{10,255}$/;
const MIME_RE = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i;

function typeFromMime(mime) {
  if (mime.startsWith('image/')) return 'IMAGE';
  if (mime.startsWith('video/')) return 'VIDEO';
  if (mime.startsWith('audio/')) return 'AUDIO';
  if (mime === 'application/pdf') return 'PDF';
  return 'OTHER';
}

/** How many posts, thumbnails and covers use this file. */
function usage(id) {
  return {
    in_posts: store.where('post_media', (pm) => pm.media_id === id).length,
    as_thumbnail: store.where('posts', (p) => p.thumbnail_media_id === id).length,
    as_cover: store.where('categories', (c) => c.cover_media_id === id).length,
    as_link_thumbnail: store.where('external_links', (e) => e.thumbnail_media_id === id).length,
  };
}

const withUsage = (m) => ({ ...m, ...usage(m.id) });

function map(row) {
  return {
    id: row.id,
    driveFileId: row.drive_file_id, // visible to the admin only
    fileName: row.file_name,
    mimeType: row.mime_type,
    type: row.file_type,
    size: row.file_size === null || row.file_size === undefined ? null : Number(row.file_size),
    description: row.description || null,
    storageProvider: row.storage_provider,
    usage: {
      posts: Number(row.in_posts),
      thumbnails: Number(row.as_thumbnail),
      categoryCovers: Number(row.as_cover),
      linkThumbnails: Number(row.as_link_thumbnail),
    },
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function list({ type, q, page, limit }) {
  const needle = q ? q.toLowerCase() : null;
  const rows = store
    .where('media_files', (m) => (!type || m.file_type === type) && (!needle || String(m.file_name).toLowerCase().includes(needle)))
    .sort((a, b) => b.id - a.id);
  const total = rows.length;
  const offset = (page - 1) * limit;
  const items = rows.slice(offset, offset + limit).map((m) => map(withUsage(m)));
  return { items, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } };
}

async function get(id) {
  const m = store.get('media_files', id);
  if (!m) throw new AppError(404, 'Media file not found', 'NOT_FOUND');
  return map(withUsage(m));
}

/** Registers a file that already exists in Google Drive. */
async function register(body) {
  input.requireObject(body);
  const driveFileId = input.readString(body, 'driveFileId', { max: 255, required: true });
  if (!DRIVE_ID_RE.test(driveFileId)) throw badRequest('"driveFileId" does not look like a Google Drive file id');
  const fileName = input.readString(body, 'fileName', { max: 255, required: true });
  const mimeType = input.readString(body, 'mimeType', { max: 127, required: true });
  if (!MIME_RE.test(mimeType)) throw badRequest('"mimeType" is not a valid MIME type, e.g. image/jpeg');
  const fileType = input.readEnum(body, 'fileType', FILE_TYPES) || typeFromMime(mimeType.toLowerCase());
  const fileSize = input.readInt(body, 'fileSize', { min: 0, max: Number.MAX_SAFE_INTEGER });
  const description = input.readString(body, 'description', { max: 500, nullable: true });

  const id = await store.tx((t) =>
    t.insert('media_files', {
      drive_file_id: driveFileId,
      file_name: fileName,
      mime_type: mimeType.toLowerCase(),
      file_type: fileType,
      file_size: fileSize ?? null,
      description: description ?? null,
      storage_provider: 'GOOGLE_DRIVE',
    })
  );
  return get(id);
}

async function update(id, body) {
  input.requireObject(body);
  const fileName = input.readString(body, 'fileName', { max: 255 });
  const description = input.readString(body, 'description', { max: 500, nullable: true });
  const patch = {};
  if (fileName !== undefined) patch.file_name = fileName;
  if (description !== undefined) patch.description = description;
  if (!Object.keys(patch).length) throw badRequest('Nothing to update (only fileName and description can be changed)');
  const found = await store.tx((t) => t.update('media_files', id, patch));
  if (!found) throw new AppError(404, 'Media file not found', 'NOT_FOUND');
  return get(id);
}

/** Deletes only the database record, and only if nothing uses it. The Drive file is never touched. */
async function remove(id) {
  const media = await get(id);
  const u = media.usage;
  if (u.posts || u.thumbnails || u.categoryCovers || u.linkThumbnails) {
    const err = new AppError(409, 'This file is still in use. Remove it from its posts, thumbnails and covers first.', 'IN_USE');
    err.usage = u;
    throw err;
  }
  await store.tx((t) => t.remove('media_files', id));
  return { deleted: true, note: 'The file in Google Drive was not deleted' };
}

async function findByDriveId(fileId) {
  const m = store.find('media_files', (x) => x.storage_provider === 'GOOGLE_DRIVE' && x.drive_file_id === fileId);
  return m ? map(withUsage(m)) : null;
}

/** Looks the file up in Google Drive, checks it, and registers it. This is what pasting a link does. */
async function importFromDrive(fileId, { description } = {}) {
  if (!ID_RE.test(fileId)) throw badRequest('That does not look like a Google Drive file id');
  let meta;
  try {
    meta = await drive.getFileMetadata(fileId);
  } catch (err) {
    if (err.code === 'DRIVE_FILE_NOT_FOUND') {
      throw new AppError(
        404,
        'Google Drive could not find or read this file. Check the link, and make sure sharing is set to "Anyone with the link can view".',
        'DRIVE_FILE_NOT_FOUND'
      );
    }
    throw err;
  }
  if (meta.trashed) throw badRequest('That file is in the Drive trash');
  if (meta.mimeType.startsWith('application/vnd.google-apps.')) {
    throw badRequest('Folders and Google Docs/Sheets/Slides cannot be used, only real files (videos, photos, PDFs)');
  }
  if (!ALLOWED_UPLOAD_TYPES.has(meta.mimeType)) throw new AppError(415, `This file type is not allowed (${meta.mimeType})`, 'UNSUPPORTED_TYPE');
  if (!env.google.isConfigured && meta.copyRequiresWriterPermission) {
    throw badRequest(
      'Downloading is switched off for this file in Google Drive, so the website cannot stream it. ' +
      'In Drive open Share, then the settings (gear) and tick "Viewers and commenters can see the option to download, print, and copy". ' +
      'Visitors still cannot download it from your website.'
    );
  }
  return register({
    driveFileId: meta.id,
    fileName: meta.name,
    mimeType: meta.mimeType,
    fileSize: meta.size !== undefined ? Number(meta.size) : undefined,
    description,
  });
}

module.exports = { FILE_TYPES, typeFromMime, list, get, register, update, remove, findByDriveId, importFromDrive };
