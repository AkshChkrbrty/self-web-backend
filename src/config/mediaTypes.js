'use strict';
// What may be uploaded or imported. SVG is left out on purpose because it can carry scripts.
const ALLOWED_UPLOAD_TYPES = new Set([
  'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif',
  'video/mp4', 'video/webm', 'video/quicktime',
  'application/pdf',
  // Audio, including what phones and browsers record: m4a, webm, 3gp, amr, opus
  'audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/wav', 'audio/x-wav', 'audio/wave', 'audio/aac', 'audio/flac',
  'audio/webm', 'audio/x-m4a', 'audio/m4a', 'audio/3gpp', 'audio/amr', 'audio/opus',
]);
module.exports = { ALLOWED_UPLOAD_TYPES };
