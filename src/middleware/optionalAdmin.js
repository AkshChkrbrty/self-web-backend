'use strict';
const { query } = require('../config/db');
const { verifyToken } = require('../services/auth.service');

/** Sets req.admin when a valid admin token is sent. Never rejects: visitors simply continue without it. */
module.exports = async (req, res, next) => {
  try {
    const [scheme, token] = (req.get('authorization') || '').split(' ');
    if (scheme === 'Bearer' && token) {
      const payload = verifyToken(token);
      const rows = await query('SELECT id FROM admins WHERE id = ?', [payload.sub]);
      if (rows[0]) req.admin = rows[0];
    }
  } catch (e) {
    // an invalid or expired token is treated like no token
  }
  next();
};
