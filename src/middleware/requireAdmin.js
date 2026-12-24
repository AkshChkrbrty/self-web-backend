'use strict';
const AppError = require('../utils/AppError');
const asyncHandler = require('../utils/asyncHandler');
const { query } = require('../config/db');
const { verifyToken } = require('../services/auth.service');

/** Protects a route: only a request carrying a valid admin token gets through. */
module.exports = asyncHandler(async (req, res, next) => {
  const [scheme, token] = (req.get('authorization') || '').split(' ');
  if (scheme !== 'Bearer' || !token) {
    throw new AppError(401, 'Authentication required', 'UNAUTHORIZED');
  }

  let payload;
  try {
    payload = verifyToken(token);
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      throw new AppError(401, 'Your session has expired, please log in again', 'TOKEN_EXPIRED');
    }
    throw new AppError(401, 'Invalid token', 'UNAUTHORIZED');
  }

  // The admin must still exist (for example, not replaced by the create-admin script).
  const rows = await query('SELECT id, username, email FROM admins WHERE id = ?', [payload.sub]);
  if (!rows[0]) throw new AppError(401, 'Invalid token', 'UNAUTHORIZED');

  req.admin = rows[0];
  next();
});
