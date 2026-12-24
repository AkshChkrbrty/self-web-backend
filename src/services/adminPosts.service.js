'use strict';
const { query, withTransaction } = require('../config/db');
const AppError = require('../utils/AppError');
const { badRequest, isValidSlug } = require('../utils/validators');
const input = require('../utils/input');
const { mapMedia } = require('../utils/mappers');
const { THUMB_COLS } = require('./public.service');
const mediaSvc = require('./adminMedia.service');
const { parseDriveLink } = require('../utils/driveLink');

const TYPES = ['IMAGE', 'VIDEO', 'STORY', 'QUOTE', 'PDF', 'EXTERNAL_LINK', 'AUDIO'];
const STATUSES = ['DRAFT', 'PUBLISHED', 'ARCHIVED'];

// Which kinds of files a post of each type may have attached.
const MEDIA_RULES = {
  IMAGE: ['IMAGE'],
  VIDEO: ['VIDEO'],
  PDF: ['PDF'],
  AUDIO: ['AUDIO'],
  STORY: ['IMAGE', 'VIDEO', 'PDF', 'AUDIO', 'OTHER'],
  QUOTE: [],
  EXTERNAL_LINK: [],
};

const COLUMN_FOR = {
  title: 'title', slug: 'slug', excerpt: 'excerpt', content: 'content', status: 'status',
  isFeatured: 'is_featured', displayOrder: 'display_order', publishedAt: 'published_at',
  thumbnailMediaId: 'thumbnail_media_id',
};

// ------------------------------------------------------------------ parsing

function parseLink(link) {
  if (link === null) return null;
  if (typeof link !== 'object' || Array.isArray(link)) throw badRequest('"link" must be an object or null');
  const url = input.readString(link, 'url', { max: 2048, required: true });
  let parsed;
  try {
    parsed = new URL(url);
  } catch (e) {
    throw badRequest('"link.url" is not a valid URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw badRequest('"link.url" must start with http:// or https://');
  return {
    url,
    title: input.readString(link, 'title', { max: 255, required: true }),
    description: input.readString(link, 'description', { max: 500, nullable: true }) ?? null,
    thumbnailMediaId: input.readId(link, 'thumbnailMediaId', { nullable: true }) ?? null,
    thumbnailLink: input.readString(link, 'thumbnailLink', { max: 2048, nullable: true }),
  };
}

function parsePostBody(body, { creating }) {
  input.requireObject(body);
  const d = {};
  const set = (key, value) => {
    if (value !== undefined) d[key] = value;
  };
  set('title', input.readString(body, 'title', { max: 255, required: creating }));
  set('slug', input.readString(body, 'slug', { max: 255 }));
  if (d.slug !== undefined && !isValidSlug(d.slug)) {
    throw badRequest('"slug" may contain only lowercase letters, numbers and single hyphens');
  }
  set('contentType', input.readEnum(body, 'contentType', TYPES, { required: creating }));
  set('excerpt', input.readString(body, 'excerpt', { max: 500, nullable: true }));
  set('content', input.readString(body, 'content', { max: 900000, nullable: true, trim: false }));
  set('status', input.readEnum(body, 'status', STATUSES));
  set('isFeatured', input.readBool(body, 'isFeatured'));
  set('displayOrder', input.readInt(body, 'displayOrder', { min: -1000000, max: 1000000 }));
  set('publishedAt', input.readDate(body, 'publishedAt', { nullable: true }));
  set('thumbnailMediaId', input.readId(body, 'thumbnailMediaId', { nullable: true }));
  set('categoryIds', input.readIdArray(body, 'categoryIds', { max: 50 }));
  set('mediaIds', input.readIdArray(body, 'mediaIds', { max: 200 }));
  set('thumbnailLink', input.readString(body, 'thumbnailLink', { max: 2048, nullable: true }));
  if (input.has(body, 'mediaLinks')) {
    const links = body.mediaLinks;
    if (!Array.isArray(links) || links.length > 50 || !links.every((l) => typeof l === 'string' && l.trim() && l.length <= 2048)) {
      throw badRequest('"mediaLinks" must be a list of up to 50 Google Drive links');
    }
    d.mediaLinks = links.map((l) => l.trim());
  }
  if (input.has(body, 'link')) d.link = parseLink(body.link);
  return d;
}

// ------------------------------------------------------ Google Drive links

/** Turns a pasted Drive link into a media record: reuses it if known, otherwise checks it with Google and adds it. */
async function mediaFromLink(link, label) {
  const parsed = parseDriveLink(link);
  if (!parsed) throw badRequest(`${label}: that is not a Google Drive file link`);
  if (parsed.error === 'folder') throw badRequest(`${label}: that link is a folder, use the link of a single file`);
  return (await mediaSvc.findByDriveId(parsed.fileId)) || mediaSvc.importFromDrive(parsed.fileId);
}

/** Replaces mediaLinks / thumbnailLink (and link.thumbnailLink) with the matching media ids. */
async function resolveLinks(d) {
  if (d.mediaLinks !== undefined) {
    if (d.mediaIds !== undefined) throw badRequest('Send either "mediaIds" or "mediaLinks", not both');
    const ids = [];
    for (const l of d.mediaLinks) ids.push((await mediaFromLink(l, 'mediaLinks')).id);
    if (new Set(ids).size !== ids.length) throw badRequest('The same file appears twice in "mediaLinks"');
    d.mediaIds = ids;
  }
  delete d.mediaLinks;

  if (d.thumbnailLink !== undefined) {
    if (d.thumbnailMediaId !== undefined) throw badRequest('Send either "thumbnailMediaId" or "thumbnailLink", not both');
    d.thumbnailMediaId = d.thumbnailLink === null ? null : (await mediaFromLink(d.thumbnailLink, 'thumbnailLink')).id;
  }
  delete d.thumbnailLink;

  if (d.link && d.link.thumbnailLink !== undefined) {
    if (d.link.thumbnailMediaId) throw badRequest('Send either "link.thumbnailMediaId" or "link.thumbnailLink", not both');
    d.link.thumbnailMediaId = d.link.thumbnailLink === null ? null : (await mediaFromLink(d.link.thumbnailLink, 'link.thumbnailLink')).id;
  }
  if (d.link) delete d.link.thumbnailLink;
}

// --------------------------------------------------------------- validation

async function checkMedia(conn, ids, postType) {
  if (!ids.length) return [];
  const allowed = MEDIA_RULES[postType];
  const [rows] = await conn.execute(
    `SELECT id, file_type FROM media_files WHERE id IN (${ids.map(() => '?').join(',')})`,
    ids
  );
  const typeById = new Map(rows.map((r) => [r.id, r.file_type]));
  const missing = ids.filter((id) => !typeById.has(id));
  if (missing.length) throw badRequest(`Media file(s) not found: ${missing.join(', ')}`);
  const wrong = ids.filter((id) => !allowed.includes(typeById.get(id)));
  if (wrong.length) {
    throw badRequest(
      allowed.length
        ? `A ${postType} post can only have ${allowed.join('/')} files attached (not ids: ${wrong.join(', ')})`
        : `A ${postType} post cannot have files attached`
    );
  }
  return ids.map((id) => typeById.get(id));
}

async function checkThumbnail(conn, id) {
  const [rows] = await conn.execute('SELECT file_type FROM media_files WHERE id = ?', [id]);
  if (!rows[0]) throw badRequest(`Thumbnail media file ${id} not found`);
  if (rows[0].file_type !== 'IMAGE') throw badRequest('A thumbnail must be an image file');
}

async function checkCategories(conn, ids) {
  if (!ids.length) return;
  const [rows] = await conn.execute(
    `SELECT id FROM categories WHERE id IN (${ids.map(() => '?').join(',')})`,
    ids
  );
  const found = new Set(rows.map((r) => r.id));
  const missing = ids.filter((id) => !found.has(id));
  if (missing.length) throw badRequest(`Category id(s) not found: ${missing.join(', ')}`);
}

/** A draft can be incomplete. A published post must have what visitors need to see. */
function assertPublishable({ type, content, mediaCount, hasLink }) {
  const problems = [];
  if ((type === 'STORY' || type === 'QUOTE') && !(content && content.trim())) problems.push('it has no content');
  if (type === 'EXTERNAL_LINK' && !hasLink) problems.push('it has no link');
  if (['IMAGE', 'VIDEO', 'PDF', 'AUDIO'].includes(type) && mediaCount < 1) problems.push(`it has no ${type.toLowerCase()} file attached`);
  if (problems.length) {
    throw new AppError(422, `This post cannot be published yet: ${problems.join(' and ')}`, 'NOT_READY_TO_PUBLISH');
  }
}

// ---------------------------------------------------------------- relations

async function replaceCategories(conn, postId, ids) {
  await conn.execute('DELETE FROM post_categories WHERE post_id = ?', [postId]);
  if (ids.length) await conn.query('INSERT INTO post_categories (post_id, category_id) VALUES ?', [ids.map((c) => [postId, c])]);
}

async function replaceMedia(conn, postId, ids) {
  await conn.execute('DELETE FROM post_media WHERE post_id = ?', [postId]);
  if (ids.length) await conn.query('INSERT INTO post_media (post_id, media_id, display_order) VALUES ?', [ids.map((m, i) => [postId, m, i + 1])]);
}

async function saveLink(conn, postId, link) {
  if (link === null) {
    await conn.execute('DELETE FROM external_links WHERE post_id = ?', [postId]);
    return;
  }
  await conn.execute(
    `INSERT INTO external_links (post_id, destination_url, link_title, link_description, thumbnail_media_id)
     VALUES (?, ?, ?, ?, ?) AS new
     ON DUPLICATE KEY UPDATE destination_url = new.destination_url, link_title = new.link_title,
       link_description = new.link_description, thumbnail_media_id = new.thumbnail_media_id`,
    [postId, link.url, link.title, link.description, link.thumbnailMediaId]
  );
}

// -------------------------------------------------------------------- reads

async function attachCategories(items) {
  if (!items.length) return items;
  const ids = items.map((i) => i.id);
  const rows = await query(
    `SELECT pc.post_id, c.id, c.name, c.slug, c.is_active
       FROM post_categories pc JOIN categories c ON c.id = pc.category_id
      WHERE pc.post_id IN (${ids.map(() => '?').join(',')})
      ORDER BY c.display_order ASC, c.name ASC`,
    ids
  );
  const byPost = new Map();
  for (const r of rows) {
    if (!byPost.has(r.post_id)) byPost.set(r.post_id, []);
    byPost.get(r.post_id).push({ id: r.id, name: r.name, slug: r.slug, isActive: Boolean(r.is_active) });
  }
  for (const item of items) item.categories = byPost.get(item.id) || [];
  return items;
}

function mapSummary(row) {
  return {
    id: row.id,
    title: row.title,
    slug: row.slug,
    type: row.content_type,
    status: row.status,
    excerpt: row.excerpt || null,
    isFeatured: Boolean(row.is_featured),
    displayOrder: row.display_order,
    publishedAt: row.published_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    thumbnail: mapMedia(row, 'thumb_'),
  };
}

async function getAdminPost(id) {
  const rows = await query(
    `SELECT p.*, ${THUMB_COLS} FROM posts p
       LEFT JOIN media_files t ON t.id = p.thumbnail_media_id WHERE p.id = ?`,
    [id]
  );
  if (!rows[0]) throw new AppError(404, 'Post not found', 'NOT_FOUND');
  const post = mapSummary(rows[0]);
  post.content = rows[0].content;

  const [mediaRows, linkRows] = await Promise.all([
    query(
      `SELECT m.id, m.file_type, m.mime_type, m.file_name, m.description, m.file_size, pm.display_order
         FROM post_media pm JOIN media_files m ON m.id = pm.media_id
        WHERE pm.post_id = ? ORDER BY pm.display_order ASC, pm.id ASC`,
      [id]
    ),
    query(
      `SELECT el.destination_url, el.link_title, el.link_description,
              t.id AS thumb_id, t.file_type AS thumb_file_type, t.mime_type AS thumb_mime_type,
              t.file_name AS thumb_file_name, t.description AS thumb_description, t.file_size AS thumb_file_size
         FROM external_links el LEFT JOIN media_files t ON t.id = el.thumbnail_media_id
        WHERE el.post_id = ?`,
      [id]
    ),
  ]);
  post.media = mediaRows.map((m) => ({ ...mapMedia(m), displayOrder: m.display_order }));
  post.link = linkRows[0]
    ? {
        url: linkRows[0].destination_url,
        title: linkRows[0].link_title,
        description: linkRows[0].link_description || null,
        thumbnail: mapMedia(linkRows[0], 'thumb_'),
      }
    : null;
  await attachCategories([post]);
  return post;
}

const escapeLike = (s) => s.replace(/[\\%_]/g, '\\$&');

async function listAdminPosts({ status, type, categoryId, q, page, limit }) {
  const where = [];
  const params = [];
  let join = '';
  if (categoryId) {
    join = 'JOIN post_categories pc ON pc.post_id = p.id AND pc.category_id = ?';
    params.push(categoryId);
  }
  if (status) { where.push('p.status = ?'); params.push(status); }
  if (type) { where.push('p.content_type = ?'); params.push(type); }
  if (q) { where.push('p.title LIKE ?'); params.push(`%${escapeLike(q)}%`); }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const offset = (page - 1) * limit; // integers validated by the route

  const [countRows, rows] = await Promise.all([
    query(`SELECT COUNT(*) AS total FROM posts p ${join} ${whereSql}`, params),
    query(
      `SELECT p.id, p.title, p.slug, p.content_type, p.status, p.excerpt, p.is_featured, p.display_order,
              p.published_at, p.created_at, p.updated_at, ${THUMB_COLS}
         FROM posts p ${join} LEFT JOIN media_files t ON t.id = p.thumbnail_media_id ${whereSql}
        ORDER BY p.updated_at DESC, p.id DESC LIMIT ${limit} OFFSET ${offset}`,
      params
    ),
  ]);
  const total = Number(countRows[0].total);
  const items = await attachCategories(rows.map(mapSummary));
  return { items, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } };
}

// ------------------------------------------------------------------- writes

async function createPost(body) {
  const d = parsePostBody(body, { creating: true });
  await resolveLinks(d);
  const id = await withTransaction(async (conn) => {
    const type = d.contentType;
    const status = d.status || 'DRAFT';
    const slug = d.slug || (await input.uniqueSlug(conn, 'posts', input.slugify(d.title) || 'post'));

    const mediaIds = d.mediaIds || [];
    await checkMedia(conn, mediaIds, type);
    if (d.thumbnailMediaId) await checkThumbnail(conn, d.thumbnailMediaId);
    if (d.categoryIds) await checkCategories(conn, d.categoryIds);
    if (d.link) {
      if (type !== 'EXTERNAL_LINK') throw badRequest('Only EXTERNAL_LINK posts can have a link');
      if (d.link.thumbnailMediaId) await checkThumbnail(conn, d.link.thumbnailMediaId);
    }

    let publishedAt = d.publishedAt || null;
    if (status === 'PUBLISHED') {
      if (!publishedAt) publishedAt = input.nowUtc();
      assertPublishable({ type, content: d.content, mediaCount: mediaIds.length, hasLink: Boolean(d.link) });
    }

    const [res] = await conn.execute(
      `INSERT INTO posts (title, slug, content_type, excerpt, content, thumbnail_media_id,
                          status, is_featured, display_order, published_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [d.title, slug, type, d.excerpt ?? null, d.content ?? null, d.thumbnailMediaId ?? null,
       status, d.isFeatured ? 1 : 0, d.displayOrder ?? 0, publishedAt]
    );
    const postId = res.insertId;
    if (d.categoryIds && d.categoryIds.length) await replaceCategories(conn, postId, d.categoryIds);
    if (mediaIds.length) await replaceMedia(conn, postId, mediaIds);
    if (d.link) await saveLink(conn, postId, d.link);
    return postId;
  });
  return getAdminPost(id);
}

async function updatePost(id, body) {
  const d = parsePostBody(body, { creating: false });
  await resolveLinks(d);
  await withTransaction(async (conn) => {
    const [rows] = await conn.execute('SELECT * FROM posts WHERE id = ? FOR UPDATE', [id]);
    const row = rows[0];
    if (!row) throw new AppError(404, 'Post not found', 'NOT_FOUND');

    if (d.contentType !== undefined && d.contentType !== row.content_type) {
      throw badRequest('The content type of an existing post cannot be changed. Create a new post instead.');
    }
    delete d.contentType;
    const type = row.content_type;

    let mediaCount;
    if (d.mediaIds !== undefined) {
      await checkMedia(conn, d.mediaIds, type);
      mediaCount = d.mediaIds.length;
    } else {
      const [c] = await conn.execute('SELECT COUNT(*) AS n FROM post_media WHERE post_id = ?', [id]);
      mediaCount = Number(c[0].n);
    }
    if (d.thumbnailMediaId) await checkThumbnail(conn, d.thumbnailMediaId);
    if (d.categoryIds) await checkCategories(conn, d.categoryIds);

    let hasLink;
    if (d.link !== undefined) {
      if (d.link !== null && type !== 'EXTERNAL_LINK') throw badRequest('Only EXTERNAL_LINK posts can have a link');
      if (d.link && d.link.thumbnailMediaId) await checkThumbnail(conn, d.link.thumbnailMediaId);
      hasLink = d.link !== null;
    } else {
      const [c] = await conn.execute('SELECT COUNT(*) AS n FROM external_links WHERE post_id = ?', [id]);
      hasLink = Number(c[0].n) > 0;
    }

    const status = d.status !== undefined ? d.status : row.status;
    const content = d.content !== undefined ? d.content : row.content;
    if (status === 'PUBLISHED') {
      assertPublishable({ type, content, mediaCount, hasLink });
      const effectiveDate = d.publishedAt !== undefined ? d.publishedAt : row.published_at;
      if (!effectiveDate) d.publishedAt = input.nowUtc();
    }

    const sets = [];
    const params = [];
    for (const [field, column] of Object.entries(COLUMN_FOR)) {
      if (d[field] === undefined) continue;
      sets.push(`${column} = ?`);
      params.push(typeof d[field] === 'boolean' ? (d[field] ? 1 : 0) : d[field]);
    }
    if (sets.length) await conn.execute(`UPDATE posts SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);

    if (d.categoryIds !== undefined) await replaceCategories(conn, id, d.categoryIds);
    if (d.mediaIds !== undefined) await replaceMedia(conn, id, d.mediaIds);
    if (d.link !== undefined) await saveLink(conn, id, d.link);
    if (!sets.length && d.categoryIds === undefined && d.mediaIds === undefined && d.link === undefined) {
      throw badRequest('Nothing to update');
    }
  });
  return getAdminPost(id);
}

/** Removes the post and its links. Media records and Google Drive files are never touched. */
async function deletePost(id) {
  const rows = await query('DELETE FROM posts WHERE id = ?', [id]);
  if (!rows.affectedRows) throw new AppError(404, 'Post not found', 'NOT_FOUND');
}

async function reorderPosts(items) {
  if (!Array.isArray(items) || !items.length || items.length > 200) throw badRequest('"items" must be a list of 1 to 200 entries');
  const pairs = items.map((it) => {
    if (!it || !Number.isInteger(it.id) || it.id < 1) throw badRequest('Each item needs a positive whole number "id"');
    if (!Number.isInteger(it.displayOrder) || Math.abs(it.displayOrder) > 1000000) throw badRequest('Each item needs a whole number "displayOrder"');
    return [it.id, it.displayOrder];
  });
  if (new Set(pairs.map((p) => p[0])).size !== pairs.length) throw badRequest('Each post may appear only once');
  await withTransaction(async (conn) => {
    const ids = pairs.map((p) => p[0]);
    const [found] = await conn.execute(`SELECT id FROM posts WHERE id IN (${ids.map(() => '?').join(',')})`, ids);
    if (found.length !== ids.length) throw badRequest('One or more posts do not exist');
    for (const [id, order] of pairs) await conn.execute('UPDATE posts SET display_order = ? WHERE id = ?', [order, id]);
  });
  return { updated: pairs.length };
}

async function getStats() {
  const [byStatus, byType] = await Promise.all([
    query('SELECT status, COUNT(*) AS n FROM posts GROUP BY status'),
    query('SELECT content_type, COUNT(*) AS n FROM posts GROUP BY content_type'),
  ]);
  const [counts] = await query(
    'SELECT (SELECT COUNT(*) FROM categories) AS categories, (SELECT COUNT(*) FROM media_files) AS media'
  );
  return {
    posts: {
      byStatus: Object.fromEntries(STATUSES.map((s) => [s, Number(byStatus.find((r) => r.status === s)?.n || 0)])),
      byType: Object.fromEntries(TYPES.map((t) => [t, Number(byType.find((r) => r.content_type === t)?.n || 0)])),
    },
    categories: Number(counts.categories),
    mediaFiles: Number(counts.media),
  };
}

module.exports = {
  TYPES, STATUSES, listAdminPosts, getAdminPost, createPost, updatePost, deletePost, reorderPosts, getStats,
};
