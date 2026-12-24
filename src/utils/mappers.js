'use strict';

/**
 * Turns database rows into the JSON that visitors receive.
 * Google Drive file IDs are never included: files are only reachable through
 * this API's own /api/media/... URLs (added in step 5).
 */

/** Builds a media object from a row whose columns are named <prefix>id, <prefix>file_type, ... */
function mapMedia(row, prefix = '') {
  const id = row[`${prefix}id`];
  if (id === null || id === undefined) return null;
  const type = row[`${prefix}file_type`];
  const media = {
    id,
    type,
    mimeType: row[`${prefix}mime_type`],
    fileName: row[`${prefix}file_name`],
    description: row[`${prefix}description`] || null,
    size: row[`${prefix}file_size`] === null ? null : Number(row[`${prefix}file_size`]),
    url: `/api/media/${id}`,
  };
  // A video's first frame, standing in as a thumbnail.
  if (row[`${prefix}poster`]) {
    media.type = 'IMAGE';
    media.mimeType = 'image/jpeg';
    media.size = null;
    media.url = `/api/media/${id}/poster`;
    return media;
  }
  // Only PDFs offer a download. Videos are stream-only by design.
  if (type === 'PDF') media.downloadUrl = `/api/media/${id}/download`;
  return media;
}

/** A post as it appears in lists and homepage sections (no long article body). */
function mapPostItem(row) {
  const item = {
    id: row.id,
    title: row.title,
    slug: row.slug,
    type: row.content_type,
    excerpt: row.excerpt || null,
    isFeatured: Boolean(row.is_featured),
    publishedAt: row.published_at,
    thumbnail: mapMedia(row, 'thumb_'),
  };
  if (row.content_type === 'QUOTE') item.quote = row.quote_text;
  return item;
}

function mapCategory(row) {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description || null,
    postCount: row.post_count === undefined ? undefined : Number(row.post_count),
    cover: mapMedia(row, 'cover_'),
  };
}

module.exports = { mapMedia, mapPostItem, mapCategory };
