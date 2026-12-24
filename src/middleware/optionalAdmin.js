'use strict';
const store = require('../config/store');
const { verifyToken } = require('../services/auth.service');

/** Sets req.admin when a valid admin token is sent. Never rejects: visitors simply continue without it. */
module.exports = async (req, res, next) => {
  try {
    const [scheme, token] = (req.get('authorization') || '').split(' ');
    if (scheme === 'Bearer' && token) {
      const payload = verifyToken(token);
      const admin = store.get('admins', payload.sub);
      if (admin) req.admin = { id: admin.id };
    }
  } catch (e) {
    // an invalid or expired token is treated like no token
  }
  next();
};
