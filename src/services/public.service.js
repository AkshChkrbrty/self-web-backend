'use strict';
const store = require('../config/store');
const AppError = require('../utils/AppError');
const { mapMedia, mapPostItem, mapCategory } = require('../utils/mappers');

// Everything here reads through publicPosts() / publicCategories(), so drafts,
// archived posts, scheduled posts and inactive categories can never leak.

const POST_TYPES = ['IMAGE', 'VIDEO', 'STORY', 'QUOTE', 'PDF', 'EXTERNAL_LINK', 'AUDIO'];

const time = (d) => (d ? new Date(d).getTime() : 0);
const byPublishedDesc = (a, b) => time(b.published_at) - time(a.published_at) || b.id - a.id;
const SORTS = {
  newest: byPublishedDesc,
  oldest: (a, b) => time(a.published_at) - time(b.published_at) || a.id - b.id,
  custom: (a, b) => (a.display_order || 0) - (b.display_order || 0) || byPublishedDesc(a, b), // your own order from the dashboard
};

/** A media row's columns copied under a prefix, as the old SQL joins returned them. */
function prefixed(media, prefix) {
  if (!media) return { [`${prefix}id`]: null };
  return {
    [`${prefix}id`]: media.id,
    [`${prefix}file_type`]: media.file_type,
    [`${prefix}mime_type`]: media.mime_type,
    [`${prefix}file_name`]: media.file_name,
    [`${prefix}description`]: media.description ?? null,
    [`${prefix}file_size`]: media.file_size ?? null,
  };
}

/**
 * A post's thumbnail. Without one chosen, a photo post shows its first photo,
 * and a video post shows the first frame of its first video.
 */
function thumbOf(post) {
  const chosen = store.get('media_files', post.thumbnail_media_id);
  if (chosen) return prefixed(chosen, 'thumb_');
  if (post.content_type === 'IMAGE' || post.content_type === 'VIDEO') {
    const first = mediaOf(post.id).find((x) => x.media.file_type === post.content_type);
    if (first && post.content_type === 'IMAGE') return prefixed(first.media, 'thumb_');
    if (first) return { ...prefixed(first.media, 'thumb_'), thumb_poster: true };
  }
  return prefixed(null, 'thumb_');
}

/** A post as the list queries returned it: its columns, the quote text, and its thumbnail. */
function listRow(p) {
  return { ...p, quote_text: p.content_type === 'QUOTE' ? p.content ?? null : null, ...thumbOf(p) };
}

function publicPosts() {
  const now = Date.now();
  return store.where('posts', (p) => p.status === 'PUBLISHED' && p.published_at && time(p.published_at) <= now);
}

function publicCategories() {
  return store.where('categories', (c) => Boolean(c.is_active));
}

const byCategoryOrder = (a, b) => (a.display_order || 0) - (b.display_order || 0) || String(a.name).localeCompare(String(b.name));

function clampInt(value, fallback, min, max) {
  const n = parseInt(value, 10);
  if (Number.isNaN(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/** Adds a `categories` array (active categories only) to each item. */
function attachCategories(items) {
  const active = new Map(publicCategories().map((c) => [c.id, c]));
  for (const item of items) {
    item.categories = store
      .where('post_categories', (pc) => pc.post_id === item.id && active.has(pc.category_id))
      .map((pc) => active.get(pc.category_id))
      .sort(byCategoryOrder)
      .map((c) => ({ id: c.id, name: c.name, slug: c.slug }));
  }
  return items;
}

/** Only settings whose key starts with site_ or homepage_ are public. Everything else stays private. */
function getPublicSettings() {
  return Object.fromEntries(
    store
      .where('site_settings', (s) => s.setting_key.startsWith('site_') || s.setting_key.startsWith('homepage_'))
      .map((s) => [s.setting_key, s.setting_value ?? null])
  );
}

async function listCategories() {
  const visible = new Set(publicPosts().map((p) => p.id));
  return publicCategories()
    .sort(byCategoryOrder)
    .map((c) =>
      mapCategory({
        ...c,
        post_count: store.where('post_categories', (pc) => pc.category_id === c.id && visible.has(pc.post_id)).length,
        ...prefixed(store.get('media_files', c.cover_media_id), 'cover_'),
      })
    );
}

async function listPosts({ type, categorySlug, featuredOnly, sort, page, limit }) {
  let posts = publicPosts();
  if (categorySlug) {
    const cat = publicCategories().find((c) => c.slug === categorySlug);
    if (!cat) throw new AppError(404, 'Category not found', 'NOT_FOUND');
    const inCat = new Set(store.where('post_categories', (pc) => pc.category_id === cat.id).map((pc) => pc.post_id));
    posts = posts.filter((p) => inCat.has(p.id));
  }
  if (type) posts = posts.filter((p) => p.content_type === type);
  if (featuredOnly) posts = posts.filter((p) => p.is_featured);

  const total = posts.length;
  const offset = (page - 1) * limit;
  const rows = posts.sort(SORTS[sort]).slice(offset, offset + limit).map(listRow);
  const items = attachCategories(rows.map(mapPostItem));
  return { items, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } };
}

function mediaOf(postId) {
  return store
    .where('post_media', (pm) => pm.post_id === postId)
    .sort((a, b) => (a.display_order || 0) - (b.display_order || 0) || a.id - b.id)
    .map((pm) => ({ pm, media: store.get('media_files', pm.media_id) }))
    .filter((x) => x.media);
}

function linkOf(postId) {
  const el = store.find('external_links', (l) => l.post_id === postId);
  return el
    ? {
        url: el.destination_url,
        title: el.link_title,
        description: el.link_description || null,
        thumbnail: mapMedia(prefixed(store.get('media_files', el.thumbnail_media_id), 'thumb_'), 'thumb_'),
      }
    : null;
}

async function getPostBySlug(slug) {
  const row = publicPosts().find((p) => p.slug === slug);
  // A draft, archived, scheduled or unknown slug all give the same answer.
  if (!row) throw new AppError(404, 'Post not found', 'NOT_FOUND');

  const post = mapPostItem(listRow(row));
  const content = row.content ?? null;
  post.content = content;
  if (row.content_type === 'QUOTE') post.quote = content; // same field name as in lists
  // Stories are written in Markdown; quotes are plain text.
  post.contentFormat = content === null ? null : row.content_type === 'STORY' ? 'markdown' : 'text';
  post.updatedAt = row.updated_at;
  post.media = mediaOf(row.id).map(({ media }) => mapMedia(media));
  post.link = linkOf(row.id);
  attachCategories([post]);
  return post;
}

async function getHome() {
  const settings = getPublicSettings();
  const count = (key, fallback) => clampInt(settings[key], fallback, 1, 20);
  const posts = publicPosts();
  const section = (pred, sort, limit) => posts.filter(pred).sort(sort).slice(0, limit).map(listRow).map(mapPostItem);

  // Featured photo posts, one entry per attached image, in your custom order.
  const carousel = [];
  for (const p of posts.filter((x) => x.content_type === 'IMAGE' && x.is_featured).sort(SORTS.custom)) {
    for (const { media } of mediaOf(p.id)) {
      if (media.file_type === 'IMAGE') carousel.push({ post: { id: p.id, title: p.title, slug: p.slug }, image: mapMedia(media) });
    }
  }

  return {
    settings,
    carousel: carousel.slice(0, count('homepage_carousel_count', 6)),
    categories: await listCategories(),
    quotes: section((p) => p.content_type === 'QUOTE' && p.is_featured, SORTS.custom, count('homepage_featured_quotes', 3)),
    stories: section((p) => p.content_type === 'STORY', SORTS.newest, count('homepage_latest_stories', 3)),
    videos: section((p) => p.content_type === 'VIDEO', SORTS.newest, count('homepage_latest_videos', 4)),
    documents: section((p) => p.content_type === 'PDF' && p.is_featured, SORTS.custom, count('homepage_featured_docs', 3)),
    featured: section((p) => p.is_featured && !['QUOTE', 'PDF'].includes(p.content_type), SORTS.custom, 6),
  };
}

module.exports = {
  POST_TYPES, SORTS, prefixed, listRow, publicPosts, mediaOf, linkOf,
  listCategories, listPosts, getPostBySlug, getHome,
};
