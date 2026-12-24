'use strict';
const ID_RE = /^[A-Za-z0-9_-]{10,255}$/;
const HOSTS = new Set(['drive.google.com', 'docs.google.com', 'drive.usercontent.google.com']);

/**
 * Finds the file id inside any normal Google Drive link, or accepts a bare id.
 *   https://drive.google.com/file/d/<id>/view?usp=sharing
 *   https://drive.google.com/file/u/0/d/<id>/view
 *   https://drive.google.com/open?id=<id>
 *   https://drive.google.com/uc?export=download&id=<id>
 * Returns { fileId }, { error: 'folder' }, or null when it is not a Drive file link.
 */
function parseDriveLink(input) {
  if (typeof input !== 'string') return null;
  const text = input.trim();
  if (!text) return null;
  if (ID_RE.test(text)) return { fileId: text };

  let url;
  try {
    url = new URL(text);
  } catch (e) {
    return null;
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || !HOSTS.has(url.hostname)) return null;
  if (/\/folders\//.test(url.pathname)) return { error: 'folder' };

  const m = url.pathname.match(/\/file\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]+)/);
  const id = m ? m[1] : url.searchParams.get('id');
  return id && ID_RE.test(id) ? { fileId: id } : null;
}

module.exports = { parseDriveLink, ID_RE };
