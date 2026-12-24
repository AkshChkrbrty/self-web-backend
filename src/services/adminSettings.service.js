'use strict';
const { query, withTransaction } = require('../config/db');
const AppError = require('../utils/AppError');
const { badRequest } = require('../utils/validators');

const KEY_RE = /^[a-z0-9_]{1,100}$/;
const isPublicKey = (key) => key.startsWith('site_') || key.startsWith('homepage_');

async function list() {
  const rows = await query('SELECT setting_key, setting_value, updated_at FROM site_settings ORDER BY setting_key');
  return rows.map((r) => ({ key: r.setting_key, value: r.setting_value, isPublic: isPublicKey(r.setting_key), updatedAt: r.updated_at }));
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

  await withTransaction(async (conn) => {
    for (const [key, value] of rows) {
      await conn.execute(
        'INSERT INTO site_settings (setting_key, setting_value) VALUES (?, ?) AS new ON DUPLICATE KEY UPDATE setting_value = new.setting_value',
        [key, value]
      );
    }
  });
  return list();
}

async function remove(key) {
  if (!KEY_RE.test(key)) throw new AppError(404, 'Setting not found', 'NOT_FOUND');
  const res = await query('DELETE FROM site_settings WHERE setting_key = ?', [key]);
  if (!res.affectedRows) throw new AppError(404, 'Setting not found', 'NOT_FOUND');
  return { deleted: true };
}

module.exports = { list, save, remove };
