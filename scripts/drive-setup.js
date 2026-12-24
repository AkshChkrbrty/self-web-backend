'use strict';
/**
 * Checks the Google Drive connection and prepares the private folder that uploads go into.
 *   npm run drive-setup
 * Safe to run any number of times.
 */
const env = require('../src/config/env');
const drive = require('../src/services/drive.service');

const GB = 1024 ** 3;

async function main() {
  if (!env.google.isConfigured) {
    if (env.google.apiKey) {
      console.log('You are using link mode (GOOGLE_API_KEY), so there is nothing to set up here.');
      console.log('Test a file with:  npm run drive-check -- "<drive link>"');
      return;
    }
    throw new Error('Set GOOGLE_API_KEY (easy, paste links) or the GOOGLE_CLIENT_* values (uploads) in .env first (see README).');
  }

  const about = await drive.getAbout();
  console.log(`Connected as ${about.user.emailAddress}`);
  const q = about.storageQuota || {};
  if (q.limit) console.log(`Drive storage: ${(q.usage / GB).toFixed(1)} GB used of ${(q.limit / GB).toFixed(0)} GB`);

  if (env.google.folderId) {
    const meta = await drive.getFileMetadata(env.google.folderId).catch(() => null);
    if (meta && meta.mimeType === 'application/vnd.google-apps.folder' && !meta.trashed) {
      console.log(`Upload folder is ready: "${meta.name}"`);
      return;
    }
    console.log('GOOGLE_DRIVE_FOLDER_ID in .env cannot be used (missing, trashed or not created by this app). Creating a new folder...');
  }

  const folder = await drive.createFolder('World of Akash Media');
  console.log(`\nCreated the Drive folder "${folder.name}" (private, only you can see it).`);
  console.log('Add this line to your .env file:\n');
  console.log(`GOOGLE_DRIVE_FOLDER_ID=${folder.id}\n`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(`\nFailed: ${err.message}`);
    process.exit(1);
  });
