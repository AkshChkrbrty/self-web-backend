'use strict';
const router = require('express').Router();
const rateLimit = require('express-rate-limit');
const bcrypt = require('bcryptjs');

const env = require('../config/env');
const { query } = require('../config/db');
const AppError = require('../utils/AppError');
const asyncHandler = require('../utils/asyncHandler');
const requireAdmin = require('../middleware/requireAdmin');
const { verifyLogin, signToken, hashPassword } = require('../services/auth.service');
const { isNonEmptyString, passwordProblem, badRequest } = require('../utils/validators');

// Brute-force protection: only FAILED attempts count, 10 per 15 minutes per IP.
const failedAttemptLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: { code: 'TOO_MANY_ATTEMPTS', message: 'Too many failed attempts. Try again in 15 minutes.' },
  },
});

// POST /api/auth/login   body: { "login": "username or email", "password": "..." }
router.post(
  '/login',
  failedAttemptLimiter,
  asyncHandler(async (req, res) => {
    const { login, password } = req.body || {};
    if (!isNonEmptyString(login, 255) || !isNonEmptyString(password, 200)) {
      throw badRequest('Both login and password are required');
    }

    const admin = await verifyLogin(login.trim(), password);
    if (!admin) {
      throw new AppError(401, 'Invalid username or password', 'INVALID_CREDENTIALS');
    }

    await query('UPDATE admins SET last_login = UTC_TIMESTAMP() WHERE id = ?', [admin.id]);

    res.json({
      success: true,
      data: {
        token: signToken(admin),
        tokenType: 'Bearer',
        expiresIn: env.jwt.expiresIn,
        admin: { id: admin.id, username: admin.username, email: admin.email },
      },
    });
  })
);

// GET /api/auth/me   header: Authorization: Bearer <token>
router.get('/me', requireAdmin, (req, res) => {
  res.json({ success: true, data: { admin: req.admin } });
});

// POST /api/auth/change-password   body: { "currentPassword": "...", "newPassword": "..." }
router.post(
  '/change-password',
  requireAdmin,
  failedAttemptLimiter,
  asyncHandler(async (req, res) => {
    const { currentPassword, newPassword } = req.body || {};
    if (!isNonEmptyString(currentPassword, 200)) throw badRequest('Current password is required');

    const problem = passwordProblem(newPassword, req.admin.username);
    if (problem) throw badRequest(problem);
    if (newPassword === currentPassword) throw badRequest('New password must be different from the current one');

    const rows = await query('SELECT password_hash FROM admins WHERE id = ?', [req.admin.id]);
    const ok = await bcrypt.compare(currentPassword, rows[0].password_hash);
    if (!ok) throw new AppError(401, 'Current password is incorrect', 'INVALID_CREDENTIALS');

    await query('UPDATE admins SET password_hash = ? WHERE id = ?', [await hashPassword(newPassword), req.admin.id]);
    res.json({ success: true, data: { message: 'Password changed' } });
  })
);

module.exports = router;
