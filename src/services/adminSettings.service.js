'use strict';
const store = require('../config/store');
const AppError = require('../utils/AppError');
const { badRequest } = require('../utils/validators');

const KEY_RE = /^[a-z0-9_]{1,100}$/;
const isPublicKey = (key) => key.startsWith('site_') || key.startsWith('homepage_');

async function list() {
  const rows = store.all('site_settings').sort((a, b) => a.setting_key.localeCompare(b.setting_key));
  return rows.map((r) => ({ key: r.setting_key, value: r.setting_value ?? null, isPublic: isPublicKey(r.setting_key), updatedAt: r.updated_at }));
}

/** Body: { "settings": { "homepage_latest_stories": 5, "site_title": "My World" } } */
async function save(body) {
  const settings = body && body.settings;
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw badRequest('"settings" must be an object of key/value pairs');
  const entries = Object.entries(settings);
  if (!entries.length || entries.length > 50) throw badRequest('Send between 1 and 50 settings at a time');

  const rows = entries.map(([key, value]) => {
    if (!KEY_RE.test(key)) throw badRequest(`Invalid setting key "${key}" (use lowercase letters, numbers and underscores)`);
    let v = value;
    if (typeof v === 'number' || typeof v === 'boolean') v = String(v);
    if (v !== null && typeof v !== 'string') throw badRequest(`Setting "${key}" must be text, a number, true/false, or null`);
    if (v !== null && v.length > 10000) throw badRequest(`Setting "${key}" is too long`);
    return [key, v];
  });

  await store.tx((t) => {
    for (const [key, value] of rows) {
      const existing = t.where('site_settings', (x) => x.setting_key === key)[0];
      if (existing) t.update('site_settings', existing.id, { setting_value: value });
      else t.insert('site_settings', { setting_key: key, setting_value: value });
    }
  });
  return list();
}

async function remove(key) {
  if (!KEY_RE.test(key)) throw new AppError(404, 'Setting not found', 'NOT_FOUND');
  const row = store.find('site_settings', (x) => x.setting_key === key);
  if (!row) throw new AppError(404, 'Setting not found', 'NOT_FOUND');
  await store.tx((t) => t.remove('site_settings', row.id));
  return { deleted: true };
}

module.exports = { list, save, remove };
