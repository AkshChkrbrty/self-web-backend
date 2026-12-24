'use strict';
/**
 * Checks a running server (local or online) from the outside. It creates a few test posts,
 * checks them as a visitor would, and deletes them again.
 *   npm run smoke -- https://your-api.onrender.com
 *   npm run smoke -- https://your-api.onrender.com --origin https://your-website.com --video "<Drive link>" --audio "<Drive link>" --pdf "<Drive link>"
 * It asks for your admin password (or reads SMOKE_LOGIN and SMOKE_PASSWORD).
 */
const readline = require('readline');

const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const base = (args.find((a) => !a.startsWith('--') && /^https?:\/\//.test(a)) || '').replace(/\/+$/, '');
if (!base) {
  console.error('Give the server address, for example:\n  npm run smoke -- https://your-api.onrender.com');
  process.exit(1);
}
const API = `${base}/api`;

function ask(question, hidden) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) rl._writeToOutput = () => rl.output.write('\x1B[2K\x1B[200D' + question + '*'.repeat(rl.line.length));
    rl.question(question, (a) => { rl.close(); if (hidden) console.log(); resolve(a); });
  });
}

let passed = 0, failed = 0;
const created = [];
function check(name, ok, detail) {
  if (ok) { passed += 1; console.log(`  PASS  ${name}`); } else { failed += 1; console.log(`  FAIL  ${name}${detail ? `  -> ${detail}` : ''}`); }
}
let token;
async function call(method, path, body, { auth = true, headers = {} } = {}) {
  const res = await fetch(API + path, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(auth && token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json, data: json && json.data, error: json && json.error, headers: res.headers };
}
const stamp = Date.now().toString(36);
const msg = (r) => (r.error ? `${r.status} ${r.error.code}: ${r.error.message}` : String(r.status));

async function mediaChecks(kind, link, extraCheck) {
  console.log(`\n${kind} from a Drive link`);
  const type = { video: 'VIDEO', audio: 'AUDIO', pdf: 'PDF' }[kind];
  const r = await call('POST', '/admin/posts', { title: `Smoke ${kind} ${stamp}`, contentType: type, status: 'PUBLISHED', mediaLinks: [link] });
  check(`create ${kind} post`, r.status === 201, msg(r));
  if (r.status !== 201) return;
  created.push(r.data.id);
  const slug = r.data.slug;
  const pub = await call('GET', `/public/posts/${slug}`, undefined, { auth: false });
  check('visitor can open the post', pub.status === 200 && pub.data.media && pub.data.media.length === 1, msg(pub));
  check('no Google link or id in the public data', !/drive\.google|googleapis/i.test(JSON.stringify(pub.json)));
  const m = pub.data && pub.data.media && pub.data.media[0];
  if (!m) return;
  const t0 = Date.now();
  const file = await fetch(base + m.url, { headers: { Range: 'bytes=0-99' } });
  const body = Buffer.from(await file.arrayBuffer());
  check(`file streams (${Date.now() - t0} ms)`, file.status === 206 && body.length === 100, `status ${file.status}`);
  check('seeking supported (Content-Range)', /^bytes 0-99\//.test(file.headers.get('content-range') || ''));
  if (extraCheck) await extraCheck(m);
}

(async () => {
  console.log(`Testing ${base}\n`);

  console.log('Basics');
  let r = await call('GET', '/health', undefined, { auth: false });
  check('health check (server + database)', r.status === 200 && r.data && r.data.database === 'connected', msg(r));
  r = await call('GET', '/public/home', undefined, { auth: false });
  check('homepage data loads', r.status === 200 && Array.isArray(r.data.categories) && 'quotes' in r.data, msg(r));
  r = await call('GET', '/public/posts?limit=3', undefined, { auth: false });
  check('post list loads', r.status === 200 && r.json.meta && Array.isArray(r.data), msg(r));
  r = await call('GET', '/admin/stats', undefined, { auth: false });
  check('admin area refuses visitors', r.status === 401, msg(r));

  const origin = flag('origin');
  if (origin) {
    const pre = await fetch(`${API}/public/home`, { headers: { Origin: origin } });
    check(`website ${origin} is allowed (CORS)`, pre.headers.get('access-control-allow-origin') === origin, `got ${pre.headers.get('access-control-allow-origin')}`);
    const evil = await fetch(`${API}/public/home`, { headers: { Origin: 'https://not-allowed.example' } });
    check('other websites are refused (CORS)', evil.status === 403 || !evil.headers.get('access-control-allow-origin'));
  }

  console.log('\nLogin');
  const login = process.env.SMOKE_LOGIN || (await ask('Admin username or email: '));
  const password = process.env.SMOKE_PASSWORD || (await ask('Admin password: ', true));
  r = await call('POST', '/auth/login', { login, password }, { auth: false });
  check('admin login', r.status === 200 && r.data && r.data.token, msg(r));
  if (!(r.data && r.data.token)) { console.log('\nCannot continue without a login.'); process.exit(1); }
  token = r.data.token;

  console.log('\nA quote, from draft to published to deleted');
  r = await call('POST', '/admin/posts', { title: `Smoke quote ${stamp}`, contentType: 'QUOTE', content: 'A test quote.', excerpt: 'Smoke test' });
  check('create draft quote', r.status === 201 && r.data.status === 'DRAFT', msg(r));
  if (r.status === 201) {
    const { id, slug } = r.data; created.push(id);
    r = await call('GET', `/public/posts/${slug}`, undefined, { auth: false }); check('draft is hidden from visitors', r.status === 404, msg(r));
    r = await call('POST', `/admin/posts/${id}/publish`); check('publish', r.status === 200 && r.data.status === 'PUBLISHED', msg(r));
    r = await call('GET', `/public/posts/${slug}`, undefined, { auth: false }); check('visitors can read it', r.status === 200 && r.data.quote === 'A test quote.', msg(r));
    r = await call('POST', `/admin/posts/${id}/unpublish`); check('unpublish', r.status === 200, msg(r));
    r = await call('GET', `/public/posts/${slug}`, undefined, { auth: false }); check('hidden again', r.status === 404, msg(r));
  }

  if (flag('video')) await mediaChecks('video', flag('video'));
  if (flag('audio')) await mediaChecks('audio', flag('audio'));
  if (flag('pdf')) {
    await mediaChecks('pdf', flag('pdf'), async (m) => {
      const dl = await fetch(base + m.downloadUrl);
      await dl.arrayBuffer();
      check('PDF download works (attachment)', dl.status === 200 && /^attachment/.test(dl.headers.get('content-disposition') || ''), `status ${dl.status}`);
    });
  }

  console.log('\nCleaning up');
  for (const id of created) {
    const d = await call('DELETE', `/admin/posts/${id}`);
    check(`delete test post ${id}`, d.status === 200, msg(d));
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  if (!flag('video') && !flag('audio') && !flag('pdf')) console.log('Tip: add --video "<Drive link>" (and --audio, --pdf) to test file streaming too.');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('\nProblem:', e.message); process.exit(1); });
