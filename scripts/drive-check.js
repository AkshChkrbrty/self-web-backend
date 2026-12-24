'use strict';
/**
 * Tests a Google Drive link end to end: can the server find it, and can it be streamed?
 *   npm run drive-check -- "https://drive.google.com/file/d/XXXX/view?usp=sharing"
 */
const env = require('../src/config/env');
const drive = require('../src/services/drive.service');
const { parseDriveLink } = require('../src/utils/driveLink');

async function main() {
  const link = process.argv[2];
  if (!link) throw new Error('Give a Drive link, for example:\n  npm run drive-check -- "https://drive.google.com/file/d/XXXX/view"');
  if (!env.google.canRead) throw new Error('Set GOOGLE_API_KEY in .env first (see README, "Link mode").');

  const parsed = parseDriveLink(link);
  if (!parsed) throw new Error('That is not a Google Drive file link.');
  if (parsed.error === 'folder') throw new Error('That link is a folder. Use the link of a single file.');

  console.log(`Mode: ${env.google.isConfigured ? 'full sign-in' : 'link mode (API key)'}`);
  const meta = await drive.getFileMetadata(parsed.fileId).catch((err) => {
    if (err.code === 'DRIVE_FILE_NOT_FOUND') {
      throw new Error('Google could not find or read the file. Check the link, and make sure sharing is "Anyone with the link can view".');
    }
    throw err;
  });
  console.log(`Found: "${meta.name}"  (${meta.mimeType}, ${meta.size ? `${(meta.size / 1048576).toFixed(1)} MB` : 'size unknown'})`);
  if (meta.trashed) throw new Error('The file is in the Drive trash.');
  if (meta.copyRequiresWriterPermission && !env.google.isConfigured) {
    console.log('WARNING: downloading is switched off for this file in Drive, so streaming will fail.');
    console.log('         In Drive: Share -> settings (gear) -> tick "Viewers and commenters can see the option to download, print, and copy".');
  }

  const res = await drive.openFile(parsed.fileId, { range: 'bytes=0-0' });
  await res.body?.cancel().catch(() => {});
  console.log(`Streaming test: OK (Google answered ${res.status}, ranges ${res.status === 206 ? 'supported, so video seeking will work' : 'not reported'})`);
  console.log('\nThis file can be used. Put the link in your spreadsheet.');
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(`\nProblem: ${err.message}`);
    process.exit(1);
  });
