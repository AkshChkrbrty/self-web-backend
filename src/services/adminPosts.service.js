'use strict';
const store = require('../config/store');
const AppError = require('../utils/AppError');
const { badRequest, isValidSlug } = require('../utils/validators');
const input = require('../utils/input');
const { mapMedia } = require('../utils/mappers');
const { prefixed, mediaOf, linkOf } = require('./public.service');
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

function checkMedia(t, ids, postType) {
  if (!ids.length) return [];
  const allowed = MEDIA_RULES[postType];
  const typeById = new Map(ids.map((id) => [id, t.get('media_files', id)?.file_type]));
  const missing = ids.filter((id) => !typeById.get(id));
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

function checkThumbnail(t, id) {
  const m = t.get('media_files', id);
  if (!m) throw badRequest(`Thumbnail media file ${id} not found`);
  if (m.file_type !== 'IMAGE') throw badRequest('A thumbnail must be an image file');
}

function checkCategories(t, ids) {
  const missing = ids.filter((id) => !t.get('categories', id));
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

function replaceCategories(t, postId, ids) {
  for (const pc of t.where('post_categories', (x) => x.post_id === postId)) t.remove('post_categories', pc.id);
  for (const c of ids) t.insert('post_categories', { post_id: postId, category_id: c });
}

function replaceMedia(t, postId, ids) {
  for (const pm of t.where('post_media', (x) => x.post_id === postId)) t.remove('post_media', pm.id);
  ids.forEach((m, i) => t.insert('post_media', { post_id: postId, media_id: m, display_order: i + 1 }));
}

function saveLink(t, postId, link) {
  const existing = t.where('external_links', (x) => x.post_id === postId)[0];
  if (link === null) {
    if (existing) t.remove('external_links', existing.id);
    return;
  }
  const row = {
    post_id: postId,
    destination_url: link.url,
    link_title: link.title,
    link_description: link.description,
    thumbnail_media_id: link.thumbnailMediaId,
  };
  if (existing) t.update('external_links', existing.id, row);
  else t.insert('external_links', row);
}

// -------------------------------------------------------------------- reads

const byCategoryOrder = (a, b) => (a.display_order || 0) - (b.display_order || 0) || String(a.name).localeCompare(String(b.name));

function attachCategories(items) {
  for (const item of items) {
    item.categories = store
      .where('post_categories', (pc) => pc.post_id === item.id)
      .map((pc) => store.get('categories', pc.category_id))
      .filter(Boolean)
      .sort(byCategoryOrder)
      .map((c) => ({ id: c.id, name: c.name, slug: c.slug, isActive: Boolean(c.is_active) }));
  }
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
    displayOrder: row.display_order ?? 0,
    publishedAt: row.published_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    thumbnail: mapMedia(row, 'thumb_'),
  };
}

const withThumb = (p) => ({ ...p, ...prefixed(store.get('media_files', p.thumbnail_media_id), 'thumb_') });

async function getAdminPost(id) {
  const row = store.get('posts', id);
  if (!row) throw new AppError(404, 'Post not found', 'NOT_FOUND');
  const post = mapSummary(withThumb(row));
  post.content = row.content ?? null;
  post.media = mediaOf(row.id).map(({ pm, media }) => ({ ...mapMedia(media), displayOrder: pm.display_order }));
  post.link = linkOf(row.id);
  attachCategories([post]);
  return post;
}

async function listAdminPosts({ status, type, categoryId, q, page, limit }) {
  const needle = q ? q.toLowerCase() : null;
  const inCat = categoryId
    ? new Set(store.where('post_categories', (pc) => pc.category_id === categoryId).map((pc) => pc.post_id))
    : null;
  const rows = store
    .where(
      'posts',
      (p) =>
        (!inCat || inCat.has(p.id)) &&
        (!status || p.status === status) &&
        (!type || p.content_type === type) &&
        (!needle || String(p.title).toLowerCase().includes(needle))
    )
    .sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at) || b.id - a.id);
  const total = rows.length;
  const offset = (page - 1) * limit;
  const items = attachCategories(rows.slice(offset, offset + limit).map((p) => mapSummary(withThumb(p))));
  return { items, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } };
}

// ------------------------------------------------------------------- writes

async function createPost(body) {
  const d = parsePostBody(body, { creating: true });
  await resolveLinks(d);
  const id = await store.tx((t) => {
    const type = d.contentType;
    const status = d.status || 'DRAFT';
    const slug = d.slug || input.uniqueSlug(t, 'posts', input.slugify(d.title) || 'post');

    const mediaIds = d.mediaIds || [];
    checkMedia(t, mediaIds, type);
    if (d.thumbnailMediaId) checkThumbnail(t, d.thumbnailMediaId);
    if (d.categoryIds) checkCategories(t, d.categoryIds);
    if (d.link) {
      if (type !== 'EXTERNAL_LINK') throw badRequest('Only EXTERNAL_LINK posts can have a link');
      if (d.link.thumbnailMediaId) checkThumbnail(t, d.link.thumbnailMediaId);
    }

    let publishedAt = d.publishedAt || null;
    if (status === 'PUBLISHED') {
      if (!publishedAt) publishedAt = input.nowUtc();
      assertPublishable({ type, content: d.content, mediaCount: mediaIds.length, hasLink: Boolean(d.link) });
    }

    const postId = t.insert('posts', {
      title: d.title,
      slug,
      content_type: type,
      excerpt: d.excerpt ?? null,
      content: d.content ?? null,
      thumbnail_media_id: d.thumbnailMediaId ?? null,
      status,
      is_featured: d.isFeatured ? 1 : 0,
      display_order: d.displayOrder ?? 0,
      published_at: publishedAt,
    });
    if (d.categoryIds && d.categoryIds.length) replaceCategories(t, postId, d.categoryIds);
    if (mediaIds.length) replaceMedia(t, postId, mediaIds);
    if (d.link) saveLink(t, postId, d.link);
    return postId;
  });
  return getAdminPost(id);
}

async function updatePost(id, body) {
  const d = parsePostBody(body, { creating: false });
  await resolveLinks(d);
  await store.tx((t) => {
    const row = t.get('posts', id);
    if (!row) throw new AppError(404, 'Post not found', 'NOT_FOUND');

    if (d.contentType !== undefined && d.contentType !== row.content_type) {
      throw badRequest('The content type of an existing post cannot be changed. Create a new post instead.');
    }
    delete d.contentType;
    const type = row.content_type;

    let mediaCount;
    if (d.mediaIds !== undefined) {
      checkMedia(t, d.mediaIds, type);
      mediaCount = d.mediaIds.length;
    } else {
      mediaCount = t.where('post_media', (pm) => pm.post_id === row.id).length;
    }
    if (d.thumbnailMediaId) checkThumbnail(t, d.thumbnailMediaId);
    if (d.categoryIds) checkCategories(t, d.categoryIds);

    let hasLink;
    if (d.link !== undefined) {
      if (d.link !== null && type !== 'EXTERNAL_LINK') throw badRequest('Only EXTERNAL_LINK posts can have a link');
      if (d.link && d.link.thumbnailMediaId) checkThumbnail(t, d.link.thumbnailMediaId);
      hasLink = d.link !== null;
    } else {
      hasLink = t.where('external_links', (el) => el.post_id === row.id).length > 0;
    }

    const status = d.status !== undefined ? d.status : row.status;
    const content = d.content !== undefined ? d.content : row.content;
    if (status === 'PUBLISHED') {
      assertPublishable({ type, content, mediaCount, hasLink });
      const effectiveDate = d.publishedAt !== undefined ? d.publishedAt : row.published_at;
      if (!effectiveDate) d.publishedAt = input.nowUtc();
    }

    const patch = {};
    for (const [field, column] of Object.entries(COLUMN_FOR)) {
      if (d[field] === undefined) continue;
      patch[column] = typeof d[field] === 'boolean' ? (d[field] ? 1 : 0) : d[field];
    }
    if (!Object.keys(patch).length && d.categoryIds === undefined && d.mediaIds === undefined && d.link === undefined) {
      throw badRequest('Nothing to update');
    }
    t.update('posts', row.id, patch); // also refreshes updated_at, as MySQL did for any change

    if (d.categoryIds !== undefined) replaceCategories(t, row.id, d.categoryIds);
    if (d.mediaIds !== undefined) replaceMedia(t, row.id, d.mediaIds);
    if (d.link !== undefined) saveLink(t, row.id, d.link);
  });
  return getAdminPost(id);
}

/** Removes the post and its links. Media records and Google Drive files are never touched. */
async function deletePost(id) {
  const found = await store.tx((t) => {
    const row = t.get('posts', id);
    if (!row) return false;
    for (const table of ['post_categories', 'post_media', 'external_links']) {
      for (const r of t.where(table, (x) => x.post_id === row.id)) t.remove(table, r.id);
    }
    t.remove('posts', row.id);
    return true;
  });
  if (!found) throw new AppError(404, 'Post not found', 'NOT_FOUND');
}

async function reorderPosts(items) {
  if (!Array.isArray(items) || !items.length || items.length > 200) throw badRequest('"items" must be a list of 1 to 200 entries');
  const pairs = items.map((it) => {
    if (!it || !Number.isInteger(it.id) || it.id < 1) throw badRequest('Each item needs a positive whole number "id"');
    if (!Number.isInteger(it.displayOrder) || Math.abs(it.displayOrder) > 1000000) throw badRequest('Each item needs a whole number "displayOrder"');
    return [it.id, it.displayOrder];
  });
  if (new Set(pairs.map((p) => p[0])).size !== pairs.length) throw badRequest('Each post may appear only once');
  await store.tx((t) => {
    if (pairs.some(([id]) => !t.get('posts', id))) throw badRequest('One or more posts do not exist');
    for (const [id, order] of pairs) t.update('posts', id, { display_order: order });
  });
  return { updated: pairs.length };
}

async function getStats() {
  const posts = store.all('posts');
  const countBy = (key, values) => Object.fromEntries(values.map((v) => [v, posts.filter((p) => p[key] === v).length]));
  return {
    posts: { byStatus: countBy('status', STATUSES), byType: countBy('content_type', TYPES) },
    categories: store.all('categories').length,
    mediaFiles: store.all('media_files').length,
  };
}

module.exports = {
  TYPES, STATUSES, listAdminPosts, getAdminPost, createPost, updatePost, deletePost, reorderPosts, getStats,
};
