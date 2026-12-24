'use strict';
const AppError = require('../utils/AppError');
const asyncHandler = require('../utils/asyncHandler');
const store = require('../config/store');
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
  const admin = store.get('admins', payload.sub);
  if (!admin) throw new AppError(401, 'Invalid token', 'UNAUTHORIZED');

  req.admin = { id: admin.id, username: admin.username, email: admin.email };
  next();
});
