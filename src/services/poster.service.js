'use strict';
/**
 * Video thumbnails: the first frame of a video, as a JPEG.
 *
 * ffmpeg reads the video through this server's own /api/media/:id route (over loopback),
 * so it can jump around the file with range requests and never downloads more than it needs.
 * Each poster is made once, then kept in memory and in the Firestore "posters" collection,
 * so it survives restarts. If the video file is replaced, a new poster is made.
 */
const crypto = require('crypto');
const { execFile } = require('child_process');
const env = require('../config/env');

let ffmpegPath = null;
try {
  ffmpegPath = require('ffmpeg-static');
} catch (e) {
  ffmpegPath = null;
}

/** Lets ffmpeg's loopback requests through the "is this file public?" check. Changes on every start. */
const INTERNAL_KEY = crypto.randomBytes(24).toString('hex');

const memory = new Map(); // media id -> { key, jpeg }
const inflight = new Map(); // media id -> Promise<Buffer>
const MAX_MEMORY = 200;
const MAX_STORED = 900 * 1024; // Firestore documents are limited to 1 MiB

let collection;
function stored() {
  if (collection === undefined) {
    try {
      collection = require('../config/firestore').connect().collection('posters');
    } catch (e) {
      collection = null; // no Firestore: posters are kept in memory only
    }
  }
  return collection;
}

function remember(id, entry) {
  memory.delete(id);
  memory.set(id, entry);
  if (memory.size > MAX_MEMORY) memory.delete(memory.keys().next().value);
}

function grabFirstFrame(id) {
  return new Promise((resolve, reject) => {
    if (!ffmpegPath) return reject(new Error('ffmpeg is not available'));
    const url = `http://127.0.0.1:${env.port}/api/media/${id}`;
    execFile(
      ffmpegPath,
      [
        '-hide_banner', '-loglevel', 'error',
        '-headers', `x-internal-key: ${INTERNAL_KEY}\r\n`,
        '-i', url,
        '-frames:v', '1',
        '-vf', "scale='min(960,iw)':-2",
        '-q:v', '4',
        '-f', 'image2', '-c:v', 'mjpeg', 'pipe:1',
      ],
      { encoding: 'buffer', maxBuffer: 8 * 1024 * 1024, timeout: 90 * 1000, windowsHide: true },
      (err, stdout, stderr) => {
        if (err || !stdout || !stdout.length) {
          return reject(new Error(`ffmpeg failed for media ${id}: ${err ? err.message : ''} ${String(stderr || '').trim()}`));
        }
        resolve(stdout);
      }
    );
  });
}

/** The JPEG first frame of a video media row. `media` is the media_files row. */
async function posterFor(media) {
  const id = media.id;
  const key = String(media.drive_file_id || '');

  const hit = memory.get(id);
  if (hit && hit.key === key) return hit.jpeg;
  if (inflight.has(id)) return inflight.get(id);

  const job = (async () => {
    const col = stored();
    if (col) {
      try {
        const snap = await col.doc(String(id)).get();
        if (snap.exists && snap.data().key === key && snap.data().jpeg) {
          const jpeg = Buffer.from(snap.data().jpeg);
          remember(id, { key, jpeg });
          return jpeg;
        }
      } catch (e) {
        console.error('Reading a stored poster failed:', e.message);
      }
    }

    const jpeg = await grabFirstFrame(id);
    remember(id, { key, jpeg });
    if (col && jpeg.length <= MAX_STORED) {
      col.doc(String(id)).set({ key, jpeg, createdAt: new Date() }).catch((e) => console.error('Saving a poster failed:', e.message));
    }
    return jpeg;
  })().finally(() => inflight.delete(id));

  inflight.set(id, job);
  return job;
}

/** True when a request is ffmpeg's own loopback read. */
function isInternal(req) {
  const given = req.get('x-internal-key') || '';
  return (
    given.length === INTERNAL_KEY.length &&
    crypto.timingSafeEqual(Buffer.from(given), Buffer.from(INTERNAL_KEY))
  );
}

module.exports = { posterFor, isInternal };
