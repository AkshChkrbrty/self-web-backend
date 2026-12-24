'use strict';
const AppError = require('./AppError');
const { badRequest } = require('./validators');

const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key) && obj[key] !== undefined;
const ISO_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

/** Every reader returns undefined when the field is absent, so PATCH can tell "not sent" from "set to null". */

function readString(body, key, { max, required = false, nullable = false, trim = true } = {}) {
  if (!has(body, key)) {
    if (required) throw badRequest(`"${key}" is required`);
    return undefined;
  }
  let v = body[key];
  if (v === null) {
    if (nullable) return null;
    throw badRequest(`"${key}" cannot be null`);
  }
  if (typeof v !== 'string') throw badRequest(`"${key}" must be text`);
  if (trim) v = v.trim();
  if (v.trim() === '') {
    if (nullable && !required) return null;
    throw badRequest(`"${key}" cannot be empty`);
  }
  if (v.length > max) throw badRequest(`"${key}" must be at most ${max} characters`);
  return v;
}

function readBool(body, key) {
  if (!has(body, key)) return undefined;
  if (typeof body[key] !== 'boolean') throw badRequest(`"${key}" must be true or false`);
  return body[key];
}

function readInt(body, key, { min, max }) {
  if (!has(body, key)) return undefined;
  const v = body[key];
  if (!Number.isInteger(v) || v < min || v > max) throw badRequest(`"${key}" must be a whole number between ${min} and ${max}`);
  return v;
}

function readEnum(body, key, list, { required = false } = {}) {
  if (!has(body, key)) {
    if (required) throw badRequest(`"${key}" is required`);
    return undefined;
  }
  const v = typeof body[key] === 'string' ? body[key].toUpperCase() : '';
  if (!list.includes(v)) throw badRequest(`"${key}" must be one of: ${list.join(', ')}`);
  return v;
}

/** Dates must carry a timezone, e.g. 2026-12-25T10:00:00Z or 2026-12-25T15:30:00+05:30. */
function readDate(body, key, { nullable = false } = {}) {
  if (!has(body, key)) return undefined;
  const v = body[key];
  if (v === null) {
    if (nullable) return null;
    throw badRequest(`"${key}" cannot be null`);
  }
  if (typeof v !== 'string' || !ISO_WITH_ZONE.test(v) || Number.isNaN(Date.parse(v))) {
    throw badRequest(`"${key}" must be an ISO 8601 date with a timezone, like 2026-12-25T10:00:00Z`);
  }
  // MySQL DATETIME keeps whole seconds and would round up, so drop the fraction.
  return new Date(Math.floor(Date.parse(v) / 1000) * 1000);
}

/** The current time, cut to whole seconds (see readDate). */
function nowUtc() {
  return new Date(Math.floor(Date.now() / 1000) * 1000);
}

function readId(body, key, { nullable = false } = {}) {
  if (!has(body, key)) return undefined;
  const v = body[key];
  if (v === null) {
    if (nullable) return null;
    throw badRequest(`"${key}" cannot be null`);
  }
  if (!Number.isInteger(v) || v < 1) throw badRequest(`"${key}" must be a positive whole number`);
  return v;
}

function readIdArray(body, key, { max }) {
  if (!has(body, key)) return undefined;
  const v = body[key];
  if (!Array.isArray(v) || v.length > max) throw badRequest(`"${key}" must be a list of at most ${max} ids`);
  if (!v.every((n) => Number.isInteger(n) && n > 0)) throw badRequest(`"${key}" must contain only positive whole numbers`);
  if (new Set(v).size !== v.length) throw badRequest(`"${key}" must not contain duplicates`);
  return v;
}

/** Route parameter such as /posts/:id. A malformed id is simply "not found". */
function paramId(value) {
  if (typeof value !== 'string' || !/^\d{1,15}$/.test(value) || Number(value) < 1) {
    throw new AppError(404, 'Not found', 'NOT_FOUND');
  }
  return Number(value);
}

function requireObject(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw badRequest('Request body must be a JSON object');
  return body;
}

function slugify(text) {
  return String(text)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/, '');
}

/** Returns base, or base-2, base-3 ... whichever is free. table must be 'posts' or 'categories'. */
/** First free slug among base, base-2, base-3... t is a store transaction. */
function uniqueSlug(t, table, base) {
  if (table !== 'posts' && table !== 'categories') throw new Error('Unsupported table');
  const taken = new Set(t.all(table).map((r) => r.slug));
  for (let n = 1; n < 1000; n += 1) {
    const candidate = n === 1 ? base : `${base}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
  throw new AppError(409, 'Could not generate a unique slug, please provide one', 'CONFLICT');
}

module.exports = {
  has, readString, readBool, readInt, readEnum, readDate, readId, readIdArray,
  paramId, requireObject, slugify, uniqueSlug, nowUtc,
};
