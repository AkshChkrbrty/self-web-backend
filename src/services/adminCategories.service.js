'use strict';
const { query, withTransaction } = require('../config/db');
const AppError = require('../utils/AppError');
const { badRequest, isValidSlug } = require('../utils/validators');
const input = require('../utils/input');
const { mapMedia } = require('../utils/mappers');

const SELECT = `SELECT c.id, c.name, c.slug, c.description, c.display_order, c.is_active, c.created_at, c.updated_at,
    (SELECT COUNT(*) FROM post_categories pc WHERE pc.category_id = c.id) AS post_count,
    m.id AS cover_id, m.file_type AS cover_file_type, m.mime_type AS cover_mime_type,
    m.file_name AS cover_file_name, m.description AS cover_description, m.file_size AS cover_file_size
  FROM categories c LEFT JOIN media_files m ON m.id = c.cover_media_id`;

function map(row) {
  return {
    id: row.id, name: row.name, slug: row.slug, description: row.description || null,
    displayOrder: row.display_order, isActive: Boolean(row.is_active),
    postCount: Number(row.post_count), cover: mapMedia(row, 'cover_'),
    createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

function parse(body, { creating }) {
  input.requireObject(body);
  const d = {};
  const set = (k, v) => { if (v !== undefined) d[k] = v; };
  set('name', input.readString(body, 'name', { max: 100, required: creating }));
  set('slug', input.readString(body, 'slug', { max: 120 }));
  if (d.slug !== undefined && !isValidSlug(d.slug)) throw badRequest('"slug" may contain only lowercase letters, numbers and single hyphens');
  set('description', input.readString(body, 'description', { max: 500, nullable: true }));
  set('coverMediaId', input.readId(body, 'coverMediaId', { nullable: true }));
  set('displayOrder', input.readInt(body, 'displayOrder', { min: -1000000, max: 1000000 }));
  set('isActive', input.readBool(body, 'isActive'));
  return d;
}

async function checkCover(conn, id) {
  const [rows] = await conn.execute('SELECT file_type FROM media_files WHERE id = ?', [id]);
  if (!rows[0]) throw badRequest(`Cover media file ${id} not found`);
  if (rows[0].file_type !== 'IMAGE') throw badRequest('A cover must be an image file');
}

async function list() {
  return (await query(`${SELECT} ORDER BY c.display_order ASC, c.name ASC`)).map(map);
}

async function get(id) {
  const rows = await query(`${SELECT} WHERE c.id = ?`, [id]);
  if (!rows[0]) throw new AppError(404, 'Category not found', 'NOT_FOUND');
  return map(rows[0]);
}

async function create(body) {
  const d = parse(body, { creating: true });
  const id = await withTransaction(async (conn) => {
    if (d.coverMediaId) await checkCover(conn, d.coverMediaId);
    const slug = d.slug || (await input.uniqueSlug(conn, 'categories', input.slugify(d.name) || 'category'));
    const [res] = await conn.execute(
      'INSERT INTO categories (name, slug, description, cover_media_id, display_order, is_active) VALUES (?, ?, ?, ?, ?, ?)',
      [d.name, slug, d.description ?? null, d.coverMediaId ?? null, d.displayOrder ?? 0, d.isActive === false ? 0 : 1]
    );
    return res.insertId;
  });
  return get(id);
}

async function update(id, body) {
  const d = parse(body, { creating: false });
  const columns = { name: 'name', slug: 'slug', description: 'description', coverMediaId: 'cover_media_id', displayOrder: 'display_order', isActive: 'is_active' };
  const sets = [];
  const params = [];
  for (const [field, column] of Object.entries(columns)) {
    if (d[field] === undefined) continue;
    sets.push(`${column} = ?`);
    params.push(typeof d[field] === 'boolean' ? (d[field] ? 1 : 0) : d[field]);
  }
  if (!sets.length) throw badRequest('Nothing to update');
  await withTransaction(async (conn) => {
    if (d.coverMediaId) await checkCover(conn, d.coverMediaId);
    const [res] = await conn.execute(`UPDATE categories SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
    if (!res.affectedRows) throw new AppError(404, 'Category not found', 'NOT_FOUND');
  });
  return get(id);
}

/** Only the links between this category and its posts are removed. The posts themselves stay. */
async function remove(id) {
  const [row] = await query('SELECT COUNT(*) AS n FROM post_categories WHERE category_id = ?', [id]);
  const res = await query('DELETE FROM categories WHERE id = ?', [id]);
  if (!res.affectedRows) throw new AppError(404, 'Category not found', 'NOT_FOUND');
  return { deleted: true, postsUnlinked: Number(row.n) };
}

module.exports = { list, get, create, update, remove };
