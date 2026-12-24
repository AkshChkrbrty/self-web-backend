'use strict';
/**
 * The data store: every table lives in memory and is saved to Google Firestore.
 *
 * - At startup all documents are read once (load()). After that, reads cost nothing,
 *   which keeps a personal site far inside Firestore's free daily quota.
 * - Every change goes through tx(): it is checked, written to Firestore, and only then
 *   applied in memory. If the callback throws, nothing is saved.
 * - Each write bumps meta/state.version. Before answering, the server checks that number
 *   at most once a minute (1 read) and reloads if a script on another machine changed data.
 *
 * One Firestore collection per former MySQL table. Document id = String(row id).
 */
const AppError = require('../utils/AppError');

const TABLES = [
  'admins', 'media_files', 'categories', 'posts', 'post_categories',
  'post_media', 'external_links', 'site_settings', 'post_likes', 'comments',
];

// Tables whose primary key is text rather than a number.
const TEXT_IDS = new Set(['post_likes']);

// Replaces the database's UNIQUE keys. [columns, message shown on a clash]
const UNIQUE = {
  admins: [[['username'], 'That username is already in use'], [['email'], 'That email is already in use']],
  media_files: [[['storage_provider', 'drive_file_id'], 'This file is already registered']],
  categories: [[['slug'], 'A category with this slug already exists'], [['name'], 'A category with this name already exists']],
  posts: [[['slug'], 'A post with this slug already exists']],
  post_categories: [[['post_id', 'category_id'], 'That category is already on this post']],
  post_media: [[['post_id', 'media_id'], 'That file is already on this post']],
  external_links: [[['post_id'], 'This post already has a link']],
  site_settings: [[['setting_key'], 'That setting already exists']],
};

// Columns filled in automatically, like DEFAULT CURRENT_TIMESTAMP / ON UPDATE.
const CREATED = new Set(['admins', 'media_files', 'categories', 'posts', 'post_media', 'external_links', 'comments']);
const UPDATED = new Set(['admins', 'media_files', 'categories', 'posts', 'external_links', 'site_settings']);

const CHECK_EVERY_MS = 60 * 1000;

let backend = null;
let tables = null; // { table: Map<id, row> }
let nextId = {};
let version = 0;
let lastCheck = 0;
let checking = null;

function useBackend(b) {
  backend = b;
}

function backendOrDefault() {
  if (!backend) backend = require('./firestore').createFirestoreBackend();
  return backend;
}

async function load() {
  const b = backendOrDefault();
  const data = await b.loadAll(TABLES);
  tables = {};
  nextId = {};
  for (const t of TABLES) {
    const map = new Map();
    let max = 0;
    for (const row of data[t] || []) {
      if (!TEXT_IDS.has(t)) row.id = Number(row.id);
      map.set(row.id, row);
      if (typeof row.id === 'number' && row.id > max) max = row.id;
    }
    tables[t] = map;
    nextId[t] = max + 1;
  }
  version = await b.getVersion();
  lastCheck = Date.now();
}

function ready() {
  if (!tables) throw new Error('The data store is not loaded yet');
}

/** Reloads when another process (a script) changed the data. Cheap: one read a minute. */
async function refreshIfStale() {
  if (!tables || Date.now() - lastCheck < CHECK_EVERY_MS) return;
  if (!checking) {
    checking = (async () => {
      try {
        lastCheck = Date.now();
        const remote = await backendOrDefault().getVersion();
        if (remote !== version) await enqueue(load);
      } catch (err) {
        console.error('Store refresh failed:', err.message);
      } finally {
        checking = null;
      }
    })();
  }
  await checking;
}

/** All rows of a table. Treat them as read-only: change data only through tx(). */
function all(table) {
  ready();
  return [...tables[table].values()];
}

function get(table, id) {
  ready();
  if (id === null || id === undefined) return null;
  return tables[table].get(TEXT_IDS.has(table) ? id : Number(id)) || null;
}

function find(table, pred) {
  return all(table).find(pred) || null;
}

function where(table, pred) {
  return all(table).filter(pred);
}

const clean = (row) => Object.fromEntries(Object.entries(row).filter(([, v]) => v !== undefined));

/**
 * Runs fn(t) and saves every change it asks for, all together.
 * t.insert(table, row) -> id     t.update(table, id, patch)     t.remove(table, id)
 * t.get / t.all / t.where see the changes made so far in this transaction.
 */
// Saves run one at a time, so two visitors commenting at once never get the same id.
let queue = Promise.resolve();
function enqueue(job) {
  const run = queue.then(job);
  queue = run.catch(() => {});
  return run;
}
function tx(fn) {
  return enqueue(() => runTx(fn));
}

async function runTx(fn) {
  ready();
  const b = backendOrDefault();
  // Working copies of only the tables this transaction touches.
  const work = {};
  const ids = { ...nextId };
  const view = (table) => {
    if (!work[table]) work[table] = new Map(tables[table]);
    return work[table];
  };
  const ops = [];
  const now = () => new Date(Math.floor(Date.now() / 1000) * 1000);

  const t = {
    get: (table, id) => view(table).get(TEXT_IDS.has(table) ? id : Number(id)) || null,
    all: (table) => [...view(table).values()],
    where: (table, pred) => [...view(table).values()].filter(pred),
    insert(table, row) {
      const r = { ...row };
      if (TEXT_IDS.has(table)) {
        if (r.id === undefined) throw new Error(`${table} rows need an id`);
      } else {
        r.id = ids[table]++;
      }
      if (CREATED.has(table) && !r.created_at) r.created_at = now();
      if (UPDATED.has(table) && !r.updated_at) r.updated_at = now();
      view(table).set(r.id, clean(r));
      ops.push({ type: 'set', table, id: r.id, row: clean(r) });
      return r.id;
    },
    update(table, id, patch) {
      const key = TEXT_IDS.has(table) ? id : Number(id);
      const old = view(table).get(key);
      if (!old) return false;
      const r = clean({ ...old, ...patch, id: key });
      if (UPDATED.has(table) && !('updated_at' in patch)) r.updated_at = now();
      view(table).set(key, r);
      ops.push({ type: 'set', table, id: key, row: r });
      return true;
    },
    /** Insert, or replace the whole row if this id exists (text-id tables). */
    put(table, row) {
      view(table).set(row.id, clean(row));
      ops.push({ type: 'set', table, id: row.id, row: clean(row) });
    },
    remove(table, id) {
      const key = TEXT_IDS.has(table) ? id : Number(id);
      if (!view(table).has(key)) return false;
      view(table).delete(key);
      ops.push({ type: 'delete', table, id: key });
      return true;
    },
  };

  const result = await fn(t);
  if (!ops.length) return result;

  for (const table of Object.keys(work)) checkUnique(table, work[table]);

  const newVersion = version + 1;
  await b.commit(ops, newVersion);
  // Saved: make it the live data.
  for (const [table, map] of Object.entries(work)) tables[table] = map;
  nextId = ids;
  version = newVersion;
  return result;
}

function checkUnique(table, map) {
  for (const [cols, message] of UNIQUE[table] || []) {
    const seen = new Set();
    for (const row of map.values()) {
      const key = JSON.stringify(cols.map((c) => (typeof row[c] === 'string' ? row[c].toLowerCase() : row[c])));
      if (seen.has(key)) throw new AppError(409, message, 'CONFLICT');
      seen.add(key);
    }
  }
}

async function ping() {
  await backendOrDefault().getVersion();
}

module.exports = { TABLES, useBackend, load, refreshIfStale, all, get, find, where, tx, ping };
