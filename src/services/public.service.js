'use strict';
const { query } = require('../config/db');
const AppError = require('../utils/AppError');
const { mapMedia, mapPostItem, mapCategory } = require('../utils/mappers');

// Every query here reads from v_public_posts / v_public_categories, so drafts,
// archived posts, scheduled posts and inactive categories can never leak.

const POST_TYPES = ['IMAGE', 'VIDEO', 'STORY', 'QUOTE', 'PDF', 'EXTERNAL_LINK', 'AUDIO'];

const SORTS = {
  newest: 'p.published_at DESC, p.id DESC',
  oldest: 'p.published_at ASC, p.id ASC',
  custom: 'p.display_order ASC, p.published_at DESC, p.id DESC', // your own ordering from the dashboard
};

const THUMB_COLS = `t.id AS thumb_id, t.file_type AS thumb_file_type, t.mime_type AS thumb_mime_type,
  t.file_name AS thumb_file_name, t.description AS thumb_description, t.file_size AS thumb_file_size`;
const THUMB_JOIN = 'LEFT JOIN media_files t ON t.id = p.thumbnail_media_id';
const LIST_COLS = `p.id, p.title, p.slug, p.content_type, p.excerpt, p.is_featured, p.published_at,
  CASE WHEN p.content_type = 'QUOTE' THEN p.content END AS quote_text, ${THUMB_COLS}`;

function clampInt(value, fallback, min, max) {
  const n = parseInt(value, 10);
  if (Number.isNaN(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/** Adds a `categories` array to each item with a single query. */
async function attachCategories(items) {
  if (!items.length) return items;
  const ids = items.map((i) => i.id);
  const rows = await query(
    `SELECT pc.post_id, c.id, c.name, c.slug
       FROM post_categories pc
       JOIN v_public_categories c ON c.id = pc.category_id
      WHERE pc.post_id IN (${ids.map(() => '?').join(',')})
      ORDER BY c.display_order ASC, c.name ASC`,
    ids
  );
  const byPost = new Map();
  for (const r of rows) {
    if (!byPost.has(r.post_id)) byPost.set(r.post_id, []);
    byPost.get(r.post_id).push({ id: r.id, name: r.name, slug: r.slug });
  }
  for (const item of items) item.categories = byPost.get(item.id) || [];
  return items;
}

/** Only settings whose key starts with site_ or homepage_ are public. Everything else stays private. */
async function getPublicSettings() {
  const rows = await query(
    `SELECT setting_key, setting_value FROM site_settings
      WHERE LEFT(setting_key, 5) = 'site_' OR LEFT(setting_key, 9) = 'homepage_'`
  );
  return Object.fromEntries(rows.map((r) => [r.setting_key, r.setting_value]));
}

async function listCategories() {
  const rows = await query(
    `SELECT c.id, c.name, c.slug, c.description,
            (SELECT COUNT(*) FROM post_categories pc
               JOIN v_public_posts p ON p.id = pc.post_id
              WHERE pc.category_id = c.id) AS post_count,
            m.id AS cover_id, m.file_type AS cover_file_type, m.mime_type AS cover_mime_type,
            m.file_name AS cover_file_name, m.description AS cover_description, m.file_size AS cover_file_size
       FROM v_public_categories c
       LEFT JOIN media_files m ON m.id = c.cover_media_id
      ORDER BY c.display_order ASC, c.name ASC`
  );
  return rows.map(mapCategory);
}

/** limit and offset are integers validated by the caller, so they are safe to place in the SQL text. */
async function listPosts({ type, categorySlug, featuredOnly, sort, page, limit }) {
  const where = [];
  const params = [];
  let join = '';

  if (categorySlug) {
    const cats = await query('SELECT id FROM v_public_categories WHERE slug = ?', [categorySlug]);
    if (!cats[0]) throw new AppError(404, 'Category not found', 'NOT_FOUND');
    join = 'JOIN post_categories pc ON pc.post_id = p.id AND pc.category_id = ?';
    params.push(cats[0].id);
  }
  if (type) {
    where.push('p.content_type = ?');
    params.push(type);
  }
  if (featuredOnly) where.push('p.is_featured = 1');

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const offset = (page - 1) * limit;

  const [countRows, rows] = await Promise.all([
    query(`SELECT COUNT(*) AS total FROM v_public_posts p ${join} ${whereSql}`, params),
    query(
      `SELECT ${LIST_COLS}
         FROM v_public_posts p ${join} ${THUMB_JOIN} ${whereSql}
        ORDER BY ${SORTS[sort]}
        LIMIT ${limit} OFFSET ${offset}`,
      params
    ),
  ]);

  const total = Number(countRows[0].total);
  const items = await attachCategories(rows.map(mapPostItem));
  return { items, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } };
}

async function getPostBySlug(slug) {
  const rows = await query(
    `SELECT p.id, p.title, p.slug, p.content_type, p.excerpt, p.content, p.is_featured,
            p.published_at, p.updated_at, ${THUMB_COLS}
       FROM v_public_posts p ${THUMB_JOIN}
      WHERE p.slug = ? LIMIT 1`,
    [slug]
  );
  const row = rows[0];
  // A draft, archived, scheduled or unknown slug all give the same answer.
  if (!row) throw new AppError(404, 'Post not found', 'NOT_FOUND');

  const [mediaRows, linkRows] = await Promise.all([
    query(
      `SELECT m.id, m.file_type, m.mime_type, m.file_name, m.description, m.file_size
         FROM post_media pm JOIN media_files m ON m.id = pm.media_id
        WHERE pm.post_id = ?
        ORDER BY pm.display_order ASC, pm.id ASC`,
      [row.id]
    ),
    query(
      `SELECT el.destination_url, el.link_title, el.link_description,
              t.id AS thumb_id, t.file_type AS thumb_file_type, t.mime_type AS thumb_mime_type,
              t.file_name AS thumb_file_name, t.description AS thumb_description, t.file_size AS thumb_file_size
         FROM external_links el
         LEFT JOIN media_files t ON t.id = el.thumbnail_media_id
        WHERE el.post_id = ?`,
      [row.id]
    ),
  ]);

  const post = mapPostItem(row);
  post.content = row.content;
  if (row.content_type === 'QUOTE') post.quote = row.content; // same field name as in lists
  // Stories are written in Markdown; quotes are plain text.
  post.contentFormat = row.content === null ? null : row.content_type === 'STORY' ? 'markdown' : 'text';
  post.updatedAt = row.updated_at;
  post.media = mediaRows.map((m) => mapMedia(m));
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

async function getHome() {
  const settings = await getPublicSettings();
  const count = (key, fallback) => clampInt(settings[key], fallback, 1, 20);

  const section = async (whereSql, orderSql, limit) =>
    (
      await query(
        `SELECT ${LIST_COLS} FROM v_public_posts p ${THUMB_JOIN}
          WHERE ${whereSql} ORDER BY ${orderSql} LIMIT ${limit}`
      )
    ).map(mapPostItem);

  const carouselLimit = count('homepage_carousel_count', 6);

  const [carouselRows, categories, quotes, stories, videos, documents, featured] = await Promise.all([
    query(
      `SELECT p.id AS post_id, p.title AS post_title, p.slug AS post_slug,
              m.id, m.file_type, m.mime_type, m.file_name, m.description, m.file_size
         FROM v_public_posts p
         JOIN post_media pm ON pm.post_id = p.id
         JOIN media_files m ON m.id = pm.media_id AND m.file_type = 'IMAGE'
        WHERE p.content_type = 'IMAGE' AND p.is_featured = 1
        ORDER BY p.display_order ASC, p.published_at DESC, p.id DESC, pm.display_order ASC
        LIMIT ${carouselLimit}`
    ),
    listCategories(),
    section("p.content_type = 'QUOTE' AND p.is_featured = 1", SORTS.custom, count('homepage_featured_quotes', 3)),
    section("p.content_type = 'STORY'", SORTS.newest, count('homepage_latest_stories', 3)),
    section("p.content_type = 'VIDEO'", SORTS.newest, count('homepage_latest_videos', 4)),
    section("p.content_type = 'PDF' AND p.is_featured = 1", SORTS.custom, count('homepage_featured_docs', 3)),
    section("p.is_featured = 1 AND p.content_type NOT IN ('QUOTE', 'PDF')", SORTS.custom, 6),
  ]);

  return {
    settings,
    carousel: carouselRows.map((r) => ({
      post: { id: r.post_id, title: r.post_title, slug: r.post_slug },
      image: mapMedia(r),
    })),
    categories,
    quotes,
    stories,
    videos,
    documents,
    featured,
  };
}

module.exports = { THUMB_COLS, POST_TYPES, SORTS, listCategories, listPosts, getPostBySlug, getHome };
