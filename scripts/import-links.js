'use strict';
/**
 * Reads a spreadsheet (.xlsx or .csv) of Google Drive links and creates the posts for you.
 *   npm run import-links -- my-videos.xlsx             (add --dry-run to only check, --draft to keep them private)
 *
 * Columns (first row = headers, any order, upper or lower case):
 *   title        required
 *   link         required, the Drive share link of the video (photos, PDFs and audio work too)
 *   description  optional, a short text shown under the title
 *   category     optional, one or more names separated by commas (created if they do not exist)
 *   thumbnail    optional, the Drive share link of a cover image
 *   featured     optional, yes / no
 *   status       optional, published / draft (default: published)
 *   date         optional, publish date like 2026-12-25 (default: now)
 *
 * Running it again with the same sheet updates the existing posts instead of creating copies.
 * An empty cell on an existing post leaves that field unchanged.
 */
const path = require('path');
const ExcelJS = require('exceljs');

const env = require('../src/config/env');
const store = require('../src/config/store');
const drive = require('../src/services/drive.service');
const mediaSvc = require('../src/services/adminMedia.service');
const postsSvc = require('../src/services/adminPosts.service');
const categoriesSvc = require('../src/services/adminCategories.service');
const { parseDriveLink } = require('../src/utils/driveLink');
const { slugify } = require('../src/utils/input');

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
const DRY = args.includes('--dry-run');
const DEFAULT_STATUS = args.includes('--draft') ? 'DRAFT' : 'PUBLISHED';

const ALIASES = {
  title: ['title', 'name'],
  link: ['link', 'url', 'video', 'video link', 'drive link', 'file', 'file link'],
  description: ['description', 'desc', 'excerpt', 'summary'],
  category: ['category', 'categories', 'tags', 'tag'],
  thumbnail: ['thumbnail', 'thumb', 'cover', 'image', 'thumbnail link'],
  featured: ['featured', 'feature', 'pinned'],
  status: ['status', 'visibility'],
  date: ['date', 'published', 'published_at', 'publish date'],
};

/** Turns whatever a cell holds (text, number, date, hyperlink, formula) into plain text or a Date. */
function cellValue(v, { preferLink = false } = {}) {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v;
  if (typeof v === 'object') {
    if (preferLink && v.hyperlink) return String(v.hyperlink).replace(/^mailto:/, '');
    if (v.richText) return v.richText.map((r) => r.text).join('');
    if (v.text !== undefined) return cellValue(v.text);
    if (v.result !== undefined) return cellValue(v.result);
    if (v.hyperlink) return String(v.hyperlink);
    return '';
  }
  return String(v).trim();
}

async function readRows(filePath) {
  const wb = new ExcelJS.Workbook();
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.csv') await wb.csv.readFile(filePath);
  else if (ext === '.xlsx') await wb.xlsx.readFile(filePath);
  else throw new Error('Use an .xlsx (Excel) or .csv file. Old .xls files: open in Excel and "Save As" .xlsx.');
  const ws = wb.worksheets[0];
  if (!ws) throw new Error('The file has no sheet.');

  let headerRow = null;
  const columns = {};
  const rows = [];
  ws.eachRow({ includeEmpty: false }, (row, number) => {
    const values = row.values; // 1-based
    if (!headerRow) {
      headerRow = number;
      const names = values.map((v) => String(cellValue(v)).toLowerCase().trim());
      for (const [key, list] of Object.entries(ALIASES)) {
        const idx = names.findIndex((n) => list.includes(n));
        if (idx > 0) columns[key] = idx;
      }
      columns.found = names.filter(Boolean);
      return;
    }
    const get = (key, opts) => (columns[key] ? cellValue(values[columns[key]], opts) : '');
    const item = {
      row: number,
      title: get('title'), link: get('link', { preferLink: true }), description: get('description'),
      category: get('category'), thumbnail: get('thumbnail', { preferLink: true }),
      featured: get('featured'), status: get('status'), date: get('date'),
    };
    if (Object.values(item).every((v) => v === '' || v === number)) return;
    rows.push(item);
  });
  if (!columns.title || !columns.link) {
    throw new Error(
      `The first row must have the headers "title" and "link". Found: ${columns.found.join(', ') || '(nothing)'}.\n` +
      'Use the template in the "templates" folder.'
    );
  }
  return rows;
}

const yes = (v) => /^(y|yes|true|1|x|✓)$/i.test(String(v).trim());

function parseDate(v) {
  if (v === '') return undefined;
  const d = v instanceof Date ? v : new Date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T00:00:00Z` : v);
  if (Number.isNaN(d.getTime())) throw new Error(`Cannot read the date "${v}" (use a format like 2026-12-25)`);
  return new Date(Math.floor(d.getTime() / 1000) * 1000);
}

const categoryCache = new Map();
async function categoryIds(names) {
  const ids = [];
  for (const name of names) {
    const key = name.toLowerCase();
    if (!categoryCache.has(key)) {
      const found = store.find('categories', (c) => String(c.name).toLowerCase() === key || c.slug === slugify(name));
      if (found) categoryCache.set(key, found.id);
      else if (DRY) categoryCache.set(key, null);
      else categoryCache.set(key, (await categoriesSvc.create({ name })).id);
    }
    if (categoryCache.get(key) !== null && !ids.includes(categoryCache.get(key))) ids.push(categoryCache.get(key));
  }
  return ids;
}

/** Finds the media record for a Drive link, adding it (after checking it with Google) if new. */
async function mediaFor(link, label) {
  const parsed = parseDriveLink(link);
  if (!parsed) throw new Error(`${label}: this is not a Google Drive file link`);
  if (parsed.error === 'folder') throw new Error(`${label}: this link is a folder, use the link of a single file`);
  const existing = await mediaSvc.findByDriveId(parsed.fileId);
  if (existing) return existing;
  if (DRY) {
    const meta = await drive.getFileMetadata(parsed.fileId).catch((err) => {
      throw new Error(`${label}: ${err.code === 'DRIVE_FILE_NOT_FOUND' ? 'Google cannot find or read this file (is it shared as "Anyone with the link"?)' : err.message}`);
    });
    return { id: null, type: mediaSvc.typeFromMime(meta.mimeType), fileName: meta.name };
  }
  try {
    return await mediaSvc.importFromDrive(parsed.fileId);
  } catch (err) {
    throw new Error(`${label}: ${err.message}`);
  }
}

const POST_TYPE_FOR = { VIDEO: 'VIDEO', IMAGE: 'IMAGE', PDF: 'PDF', AUDIO: 'AUDIO' };

async function processRow(r) {
  if (r.title.startsWith('#')) return { skip: 'comment row' };
  if (!r.title) throw new Error('title is empty');
  if (!r.link) throw new Error('link is empty');
  if (typeof r.title !== 'string' || r.title.length > 255) throw new Error('title is too long (255 characters at most)');

  const media = await mediaFor(r.link, 'link');
  const contentType = POST_TYPE_FOR[media.type];
  if (!contentType) throw new Error(`files of type ${media.type} cannot be listed (use videos, photos, PDFs or audio)`);

  let thumbId;
  if (r.thumbnail) {
    const thumb = await mediaFor(r.thumbnail, 'thumbnail');
    if (thumb.type !== 'IMAGE') throw new Error('thumbnail: must be an image');
    thumbId = thumb.id;
  }

  const status = r.status ? { published: 'PUBLISHED', public: 'PUBLISHED', live: 'PUBLISHED', draft: 'DRAFT', private: 'DRAFT', hidden: 'DRAFT' }[String(r.status).toLowerCase()] : DEFAULT_STATUS;
  if (!status) throw new Error(`status "${r.status}" is not understood (use published or draft)`);
  const publishedAt = parseDate(r.date);
  const names = String(r.category).split(/[,;]/).map((n) => n.trim()).filter(Boolean);
  if (names.some((n) => n.length > 100)) throw new Error('a category name is too long');
  const catIds = names.length ? await categoryIds(names) : undefined;
  const description = r.description ? String(r.description).slice(0, 500) : undefined;

  const existing = media.id
    ? store
        .where('post_media', (pm) => pm.media_id === media.id)
        .map((pm) => store.get('posts', pm.post_id))
        .filter((p) => p && p.content_type === contentType)
        .sort((a, b) => a.id - b.id)[0] || null
    : null;

  if (existing) {
    if (DRY) return { action: 'would update', contentType, id: existing.id };
    const patch = { title: r.title };
    if (description !== undefined) patch.excerpt = description;
    if (catIds !== undefined) patch.categoryIds = catIds;
    if (thumbId !== undefined) patch.thumbnailMediaId = thumbId;
    if (r.featured !== '') patch.isFeatured = yes(r.featured);
    if (r.status) patch.status = status;
    if (publishedAt) patch.publishedAt = publishedAt.toISOString();
    await postsSvc.updatePost(existing.id, patch);
    return { action: 'updated', contentType, id: existing.id };
  }
  if (DRY) return { action: 'would create', contentType };
  const post = await postsSvc.createPost({
    title: r.title, contentType, status,
    ...(description !== undefined ? { excerpt: description } : {}),
    ...(catIds ? { categoryIds: catIds } : {}),
    ...(thumbId ? { thumbnailMediaId: thumbId } : {}),
    isFeatured: yes(r.featured),
    ...(publishedAt ? { publishedAt: publishedAt.toISOString() } : {}),
    mediaIds: [media.id],
  });
  return { action: 'created', contentType, id: post.id, slug: post.slug, status };
}

async function main() {
  if (!file) throw new Error('Give the spreadsheet file, for example:\n  npm run import-links -- my-videos.xlsx');
  if (!env.google.canRead) throw new Error('Set GOOGLE_API_KEY in .env first (see README, "Link mode").');
  await store.load();

  const rows = await readRows(path.resolve(file));
  console.log(`${DRY ? '[dry run, nothing will be saved] ' : ''}Reading ${rows.length} row(s) from ${path.basename(file)}\n`);

  const tally = { created: 0, updated: 0, skipped: 0, errors: 0 };
  for (const r of rows) {
    const label = `Row ${String(r.row).padStart(2)}`;
    try {
      const out = await processRow(r);
      if (out.skip) { tally.skipped += 1; console.log(`${label}  skipped (${out.skip})`); continue; }
      if (out.action.includes('create')) tally.created += 1; else tally.updated += 1;
      console.log(`${label}  ${out.action.padEnd(12)} ${out.contentType}  "${r.title}"${out.slug ? `  -> ${out.status === 'PUBLISHED' ? 'live' : 'draft'} at /posts/${out.slug}` : ''}`);
    } catch (err) {
      tally.errors += 1;
      console.log(`${label}  ERROR  "${r.title || '(no title)'}": ${err.message}`);
    }
  }
  console.log(`\nDone: ${tally.created} ${DRY ? 'to create' : 'created'}, ${tally.updated} ${DRY ? 'to update' : 'updated'}, ${tally.skipped} skipped, ${tally.errors} with errors.`);
  if (tally.errors) process.exitCode = 1;
}

main()
  .catch((err) => {
    console.error(`\nProblem: ${err.message}`);
    process.exitCode = 1;
  })
  .finally(() => process.exit());
