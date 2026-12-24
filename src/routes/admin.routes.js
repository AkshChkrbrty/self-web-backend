'use strict';
const router = require('express').Router();
const asyncHandler = require('../utils/asyncHandler');
const requireAdmin = require('../middleware/requireAdmin');
const { getStats } = require('../services/adminPosts.service');

// Everything under /api/admin requires a valid admin token, and is never cached.
router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
router.use(requireAdmin);

router.get('/stats', asyncHandler(async (req, res) => res.json({ success: true, data: await getStats() })));
router.use('/posts', require('./admin.posts.routes'));
router.use('/categories', require('./admin.categories.routes'));
router.use('/media', require('./admin.media.routes'));
router.use('/settings', require('./admin.settings.routes'));

module.exports = router;
