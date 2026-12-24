'use strict';
const { query } = require('../config/db');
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

const USAGE_SQL = `
  (SELECT COUNT(*) FROM post_media pm WHERE pm.media_id = m.id) AS in_posts,
  (SELECT COUNT(*) FROM posts p WHERE p.thumbnail_media_id = m.id) AS as_thumbnail,
  (SELECT COUNT(*) FROM categories c WHERE c.cover_media_id = m.id) AS as_cover,
  (SELECT COUNT(*) FROM external_links e WHERE e.thumbnail_media_id = m.id) AS as_link_thumbnail`;

function map(row) {
  return {
    id: row.id,
    driveFileId: row.drive_file_id, // visible to the admin only
    fileName: row.file_name,
    mimeType: row.mime_type,
    type: row.file_type,
    size: row.file_size === null ? null : Number(row.file_size),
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

const escapeLike = (s) => s.replace(/[\\%_]/g, '\\$&');

async function list({ type, q, page, limit }) {
  const where = [];
  const params = [];
  if (type) { where.push('m.file_type = ?'); params.push(type); }
  if (q) { where.push('m.file_name LIKE ?'); params.push(`%${escapeLike(q)}%`); }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const offset = (page - 1) * limit;
  const [countRows, rows] = await Promise.all([
    query(`SELECT COUNT(*) AS total FROM media_files m ${whereSql}`, params),
    query(`SELECT m.*, ${USAGE_SQL} FROM media_files m ${whereSql} ORDER BY m.id DESC LIMIT ${limit} OFFSET ${offset}`, params),
  ]);
  const total = Number(countRows[0].total);
  return { items: rows.map(map), meta: { page, limit, total, totalPages: Math.ceil(total / limit) } };
}

async function get(id) {
  const rows = await query(`SELECT m.*, ${USAGE_SQL} FROM media_files m WHERE m.id = ?`, [id]);
  if (!rows[0]) throw new AppError(404, 'Media file not found', 'NOT_FOUND');
  return map(rows[0]);
}

/** Registers a file that already exists in Google Drive. (Uploading arrives in step 5.) */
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

  const res = await query(
    `INSERT INTO media_files (drive_file_id, file_name, mime_type, file_type, file_size, description, storage_provider)
     VALUES (?, ?, ?, ?, ?, ?, 'GOOGLE_DRIVE')`,
    [driveFileId, fileName, mimeType.toLowerCase(), fileType, fileSize ?? null, description ?? null]
  );
  return get(res.insertId);
}

async function update(id, body) {
  input.requireObject(body);
  const fileName = input.readString(body, 'fileName', { max: 255 });
  const description = input.readString(body, 'description', { max: 500, nullable: true });
  const sets = [];
  const params = [];
  if (fileName !== undefined) { sets.push('file_name = ?'); params.push(fileName); }
  if (description !== undefined) { sets.push('description = ?'); params.push(description); }
  if (!sets.length) throw badRequest('Nothing to update (only fileName and description can be changed)');
  const res = await query(`UPDATE media_files SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
  if (!res.affectedRows) throw new AppError(404, 'Media file not found', 'NOT_FOUND');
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
  await query('DELETE FROM media_files WHERE id = ?', [id]);
  return { deleted: true, note: 'The file in Google Drive was not deleted' };
}

async function findByDriveId(fileId) {
  const rows = await query(
    `SELECT m.*, ${USAGE_SQL} FROM media_files m WHERE m.storage_provider = 'GOOGLE_DRIVE' AND m.drive_file_id = ?`,
    [fileId]
  );
  return rows[0] ? map(rows[0]) : null;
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
