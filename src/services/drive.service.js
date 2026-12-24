'use strict';
/**
 * Talks to Google Drive in up to two ways:
 *   - "Link mode": a Google API key reads files that are shared as "Anyone with the link".
 *   - Full sign-in (OAuth refresh token): also lets the app upload into your Drive.
 * Reading tries the full sign-in first (if set up), then the API key.
 * Uses plain HTTPS calls, so no extra packages are needed.
 * There is deliberately NO delete function: this app never deletes anything from your Drive.
 */
const env = require('../config/env');
const AppError = require('../utils/AppError');

let cached = null; // { token, expiresAt }
let inflight = null;

function assertConfigured() {
  if (!env.google.isConfigured) {
    throw new AppError(503, 'Google Drive is not set up on the server yet', 'DRIVE_NOT_CONFIGURED');
  }
}

function assertOAuth(what) {
  if (!env.google.isConfigured) {
    throw new AppError(
      503,
      `${what} needs the full Google sign-in, which is not set up. You can still add files by pasting their Drive links.`,
      'DRIVE_NOT_CONFIGURED'
    );
  }
}

async function getAccessToken() {
  assertConfigured();
  if (cached && cached.expiresAt - 60000 > Date.now()) return cached.token;
  if (!inflight) {
    inflight = (async () => {
      const res = await fetch(env.google.tokenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: env.google.clientId,
          client_secret: env.google.clientSecret,
          refresh_token: env.google.refreshToken,
          grant_type: 'refresh_token',
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.access_token) {
        console.error(
          `Google token refresh failed (${res.status}): ${json.error || ''} ${json.error_description || ''}`.trim(),
          json.error === 'invalid_grant' ? '\n-> The refresh token was revoked or expired. Run "npm run drive-auth" again.' : ''
        );
        throw new AppError(503, 'Could not sign in to Google Drive', 'DRIVE_AUTH_FAILED');
      }
      cached = { token: json.access_token, expiresAt: Date.now() + (json.expires_in || 3600) * 1000 };
      return cached.token;
    })().finally(() => {
      inflight = null;
    });
  }
  return inflight;
}

/** Authenticated request. A rejected token is refreshed once, then the request is retried (only when safe to replay). */
async function driveRequest(url, init = {}, { replayable = true } = {}) {
  const send = async () => {
    const token = await getAccessToken();
    return fetch(url, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` } });
  };
  let res = await send();
  if (res.status === 401 && replayable) {
    cached = null;
    await res.body?.cancel().catch(() => {});
    res = await send();
  }
  return res;
}

/** Turns a failed Drive response into an error that is safe to show, and logs the details. */
async function toError(res, what) {
  const json = await res.json().catch(() => ({}));
  const reason = json?.error?.errors?.[0]?.reason || json?.error?.status || '';
  console.error(`Drive ${what} failed (${res.status} ${reason}): ${json?.error?.message || ''}`);
  if (reason === 'cannotDownloadFile') {
    console.error('-> The owner turned off downloading for this file in Drive ("Viewers and commenters can see the option to download, print, and copy"). Turn it back on.');
    return new AppError(502, 'This file is not available right now', 'DRIVE_DOWNLOAD_BLOCKED');
  }
  if (reason === 'storageQuotaExceeded') return new AppError(507, 'Your Google Drive storage is full', 'DRIVE_FULL');
  if (res.status === 404) return new AppError(404, 'File not found in Google Drive', 'DRIVE_FILE_NOT_FOUND');
  if (res.status === 429 || ['rateLimitExceeded', 'userRateLimitExceeded', 'dailyLimitExceeded'].includes(reason)) {
    return new AppError(503, 'Google Drive is busy, please try again shortly', 'DRIVE_BUSY');
  }
  if (res.status === 401 || res.status === 403) {
    return new AppError(502, 'Google Drive refused the request. Check the server logs.', 'DRIVE_REFUSED');
  }
  return new AppError(502, 'Google Drive returned an error', 'DRIVE_ERROR');
}

const enc = encodeURIComponent;

/**
 * Read request that works in either mode. Tries the full sign-in first, and falls back to the
 * API key when Drive answers "not found / no access" (e.g. a public file the app did not create).
 */
async function readRequest(path, params, init = {}) {
  const modes = [];
  if (env.google.isConfigured) modes.push('oauth');
  if (env.google.apiKey) modes.push('key');
  if (!modes.length) throw new AppError(503, 'Google Drive is not set up on the server yet', 'DRIVE_NOT_CONFIGURED');

  let res;
  for (let i = 0; i < modes.length; i += 1) {
    const url = new URL(`${env.google.apiUrl}${path}`);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    if (modes[i] === 'key') url.searchParams.set('key', env.google.apiKey);
    res = modes[i] === 'oauth' ? await driveRequest(url.toString(), init) : await fetch(url, init);
    const isLast = i === modes.length - 1;
    if (res.ok || res.status === 416 || isLast || ![403, 404].includes(res.status)) return res;
    await res.body?.cancel().catch(() => {});
  }
  return res;
}

async function getFileMetadata(fileId) {
  const res = await readRequest(`/files/${enc(fileId)}`, {
    fields: 'id,name,mimeType,size,trashed,copyRequiresWriterPermission',
    supportsAllDrives: 'true',
  });
  if (!res.ok) throw await toError(res, 'metadata lookup');
  return res.json();
}

/** Opens a file for streaming. Returns the raw fetch Response (200, 206 or 416) for the caller to pipe. */
async function openFile(fileId, { range, signal } = {}) {
  const res = await readRequest(
    `/files/${enc(fileId)}`,
    { alt: 'media', supportsAllDrives: 'true' },
    { headers: range ? { Range: range } : {}, signal }
  );
  if (res.status === 416 || res.ok) return res;
  throw await toError(res, 'download');
}

/** Streams a file into the app's Drive folder using a resumable upload. */
async function uploadFile({ stream, name, mimeType, size }) {
  assertOAuth('Uploading');
  if (!env.google.folderId) {
    throw new AppError(503, 'No Drive folder is configured. Run "npm run drive-setup".', 'DRIVE_NOT_CONFIGURED');
  }
  const start = await driveRequest(
    `${env.google.uploadUrl}/files?uploadType=resumable&supportsAllDrives=true&fields=id,name,mimeType,size`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': mimeType,
        'X-Upload-Content-Length': String(size),
      },
      body: JSON.stringify({ name, parents: [env.google.folderId] }),
    }
  );
  if (!start.ok) throw await toError(start, 'upload start');
  const location = start.headers.get('location');
  if (!location) throw new AppError(502, 'Google Drive returned an error', 'DRIVE_ERROR');

  // The token goes along only if the upload address really belongs to the Drive upload service.
  const headers = { 'Content-Type': mimeType, 'Content-Length': String(size) };
  if (new URL(location).origin === new URL(env.google.uploadUrl).origin) {
    headers.Authorization = `Bearer ${await getAccessToken()}`;
  }

  let put;
  try {
    put = await fetch(location, {
      method: 'PUT',
      headers,
      body: stream,
      duplex: 'half',
    });
  } catch (err) {
    console.error('Upload to Drive interrupted:', err.message);
    throw new AppError(502, 'The upload was interrupted. Please try again.', 'UPLOAD_INTERRUPTED');
  }
  if (!put.ok) throw await toError(put, 'upload');
  const file = await put.json();
  return { id: file.id, size: file.size !== undefined ? Number(file.size) : size };
}

async function createFolder(name) {
  assertOAuth('Creating a folder');
  const res = await driveRequest(`${env.google.apiUrl}/files?fields=id,name&supportsAllDrives=true`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder' }),
  });
  if (!res.ok) throw await toError(res, 'folder creation');
  return res.json();
}

async function getAbout() {
  assertOAuth('Reading the account details');
  const res = await driveRequest(`${env.google.apiUrl}/about?fields=user(emailAddress),storageQuota`);
  if (!res.ok) throw await toError(res, 'account lookup');
  return res.json();
}

module.exports = { getFileMetadata, openFile, uploadFile, createFolder, getAbout };
