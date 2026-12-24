'use strict';
const store = require('../config/store');
const AppError = require('../utils/AppError');
const { badRequest, isValidSlug } = require('../utils/validators');
const input = require('../utils/input');
const { mapMedia } = require('../utils/mappers');
const { prefixed } = require('./public.service');

/** A category with its post count and cover, as the old SQL query returned it. */
function full(c) {
  return {
    ...c,
    post_count: store.where('post_categories', (pc) => pc.category_id === c.id).length,
    ...prefixed(store.get('media_files', c.cover_media_id), 'cover_'),
  };
}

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

function checkCover(id) {
  const m = store.get('media_files', id);
  if (!m) throw badRequest(`Cover media file ${id} not found`);
  if (m.file_type !== 'IMAGE') throw badRequest('A cover must be an image file');
}

const byOrder = (a, b) => (a.display_order || 0) - (b.display_order || 0) || String(a.name).localeCompare(String(b.name));

async function list() {
  return store.all('categories').sort(byOrder).map((c) => map(full(c)));
}

async function get(id) {
  const c = store.get('categories', id);
  if (!c) throw new AppError(404, 'Category not found', 'NOT_FOUND');
  return map(full(c));
}

async function create(body) {
  const d = parse(body, { creating: true });
  if (d.coverMediaId) checkCover(d.coverMediaId);
  const id = await store.tx((t) => {
    const slug = d.slug || input.uniqueSlug(t, 'categories', input.slugify(d.name) || 'category');
    return t.insert('categories', {
      name: d.name,
      slug,
      description: d.description ?? null,
      cover_media_id: d.coverMediaId ?? null,
      display_order: d.displayOrder ?? 0,
      is_active: d.isActive === false ? 0 : 1,
    });
  });
  return get(id);
}

async function update(id, body) {
  const d = parse(body, { creating: false });
  const columns = { name: 'name', slug: 'slug', description: 'description', coverMediaId: 'cover_media_id', displayOrder: 'display_order', isActive: 'is_active' };
  const patch = {};
  for (const [field, column] of Object.entries(columns)) {
    if (d[field] === undefined) continue;
    patch[column] = typeof d[field] === 'boolean' ? (d[field] ? 1 : 0) : d[field];
  }
  if (!Object.keys(patch).length) throw badRequest('Nothing to update');
  if (d.coverMediaId) checkCover(d.coverMediaId);
  const found = await store.tx((t) => t.update('categories', id, patch));
  if (!found) throw new AppError(404, 'Category not found', 'NOT_FOUND');
  return get(id);
}

/** Only the links between this category and its posts are removed. The posts themselves stay. */
async function remove(id) {
  const links = store.where('post_categories', (pc) => pc.category_id === Number(id));
  const found = await store.tx((t) => {
    if (!t.remove('categories', id)) return false;
    for (const pc of links) t.remove('post_categories', pc.id);
    return true;
  });
  if (!found) throw new AppError(404, 'Category not found', 'NOT_FOUND');
  return { deleted: true, postsUnlinked: links.length };
}

module.exports = { list, get, create, update, remove };
