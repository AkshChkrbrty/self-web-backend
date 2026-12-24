'use strict';
const router = require('express').Router();
const asyncHandler = require('../utils/asyncHandler');
const svc = require('../services/adminSettings.service');

router.get('/', asyncHandler(async (req, res) => res.json({ success: true, data: await svc.list() })));
// PUT /api/admin/settings   body: { "settings": { "homepage_latest_stories": 5 } }
router.put('/', asyncHandler(async (req, res) => res.json({ success: true, data: await svc.save(req.body) })));
router.delete('/:key', asyncHandler(async (req, res) => res.json({ success: true, data: await svc.remove(req.params.key) })));

module.exports = router;
