'use strict';
/**
 * One-time sign-in: connects this app to YOUR Google Drive and prints a refresh token.
 *   npm run drive-auth                   (access only to files this app creates; recommended)
 *   npm run drive-auth -- --read-existing   (also lets the app read files already in your Drive)
 */
require('dotenv').config();
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');

const clientId = process.env.GOOGLE_CLIENT_ID;
const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
const authUrl = process.env.GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth';
const tokenUrl = process.env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token';

if (!clientId || !clientSecret) {
  console.error('\nGOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set in your .env file first.\n');
  process.exit(1);
}

const scopes = ['https://www.googleapis.com/auth/drive.file'];
if (process.argv.includes('--read-existing')) scopes.push('https://www.googleapis.com/auth/drive.readonly');

const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const verifier = b64url(crypto.randomBytes(48));
const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
const state = b64url(crypto.randomBytes(24));

function openBrowser(url) {
  try {
    let child;
    if (process.platform === 'win32') child = spawn('powershell', ['-NoProfile', '-Command', `Start-Process '${url}'`], { stdio: 'ignore', detached: true });
    else if (process.platform === 'darwin') child = spawn('open', [url], { stdio: 'ignore', detached: true });
    else child = spawn('xdg-open', [url], { stdio: 'ignore', detached: true });
    child.on('error', () => {});
    child.unref();
  } catch (e) {
    // the link is printed below anyway
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname !== '/') {
    res.writeHead(404).end();
    return;
  }
  const finish = (code, message) => {
    res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<html><body style="font-family:sans-serif;padding:2rem"><h2>${message}</h2><p>You can close this tab and return to the terminal.</p></body></html>`);
  };

  if (url.searchParams.get('error')) {
    finish(400, 'Google reported: ' + url.searchParams.get('error').replace(/[<>&"]/g, ''));
    console.error('\nSign-in was cancelled or refused:', url.searchParams.get('error'));
    return shutdown(1);
  }
  if (url.searchParams.get('state') !== state || !url.searchParams.get('code')) {
    finish(400, 'Invalid response');
    return undefined; // ignore stray requests, keep waiting
  }

  try {
    const redirectUri = `http://127.0.0.1:${server.address().port}`;
    const tokenRes = await fetch(tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: url.searchParams.get('code'), client_id: clientId, client_secret: clientSecret,
        redirect_uri: redirectUri, grant_type: 'authorization_code', code_verifier: verifier,
      }),
    });
    const json = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !json.refresh_token) {
      finish(500, 'Could not get a refresh token');
      console.error('\nGoogle did not return a refresh token:', json.error || tokenRes.status, json.error_description || '');
      console.error('Tip: remove this app at https://myaccount.google.com/permissions and run the command again.');
      return shutdown(1);
    }
    finish(200, 'Connected to Google Drive');
    console.log('\nSuccess! Add this line to your .env file (keep it secret, it is a key to your Drive):\n');
    console.log(`GOOGLE_REFRESH_TOKEN=${json.refresh_token}\n`);
    console.log('Then run:  npm run drive-setup');
    return shutdown(0);
  } catch (err) {
    finish(500, 'Something went wrong');
    console.error('\nFailed:', err.message);
    return shutdown(1);
  }
});

let timer;
function shutdown(code) {
  clearTimeout(timer);
  server.close(() => process.exit(code));
  setTimeout(() => process.exit(code), 1000).unref();
}

server.listen(0, '127.0.0.1', () => {
  const redirectUri = `http://127.0.0.1:${server.address().port}`;
  const params = new URLSearchParams({
    client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: scopes.join(' '),
    access_type: 'offline', prompt: 'consent', state, code_challenge: challenge, code_challenge_method: 'S256',
  });
  const link = `${authUrl}?${params}`;
  console.log('\nOpening your browser to connect Google Drive...');
  console.log('If it does not open, copy this link into your browser:\n');
  console.log(link + '\n');
  console.log('Access requested:', scopes.length > 1 ? 'files created by this app + read existing files' : 'files created by this app only');
  console.log('Waiting for you to approve (5 minutes)...');
  openBrowser(link);
  timer = setTimeout(() => {
    console.error('\nTimed out. Run the command again when you are ready.');
    shutdown(1);
  }, 5 * 60 * 1000);
});
