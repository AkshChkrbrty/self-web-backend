'use strict';
const AppError = require('./AppError');

const USERNAME_RE = /^[A-Za-z0-9_.-]{3,50}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isNonEmptyString(value, max) {
  return typeof value === 'string' && value.length > 0 && value.length <= max;
}

function isValidUsername(value) {
  return typeof value === 'string' && USERNAME_RE.test(value);
}

function isValidEmail(value) {
  return typeof value === 'string' && value.length <= 255 && EMAIL_RE.test(value);
}

/**
 * Returns an error message if the password is not acceptable, otherwise null.
 * bcrypt only uses the first 72 bytes, so longer passwords are rejected
 * instead of being silently truncated.
 */
function passwordProblem(password, username) {
  if (typeof password !== 'string') return 'Password is required';
  if (password.length < 10) return 'Password must be at least 10 characters long';
  if (Buffer.byteLength(password, 'utf8') > 72) return 'Password must be at most 72 bytes long';
  if (username && password.toLowerCase() === String(username).toLowerCase()) {
    return 'Password must not be the same as the username';
  }
  return null;
}

function badRequest(message) {
  return new AppError(400, message, 'VALIDATION_ERROR');
}

module.exports = { isNonEmptyString, isValidUsername, isValidEmail, passwordProblem, badRequest };

/** Reads an optional integer query parameter, rejecting anything that is not a whole number in range. */
function intParam(value, { name, min, max, fallback }) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^\d{1,9}$/.test(value)) {
    throw badRequest(`"${name}" must be a whole number`);
  }
  const n = parseInt(value, 10);
  if (n < min || n > max) throw badRequest(`"${name}" must be between ${min} and ${max}`);
  return n;
}

const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
function isValidSlug(value) {
  return typeof value === 'string' && value.length <= 255 && SLUG_RE.test(value);
}

module.exports.intParam = intParam;
module.exports.isValidSlug = isValidSlug;
