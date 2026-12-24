'use strict';
const router = require('express').Router();
const asyncHandler = require('../utils/asyncHandler');
const store = require('../config/store');

router.get(
  '/',
  asyncHandler(async (req, res) => {
    await store.ping();
    res.json({ success: true, data: { status: 'ok', database: 'connected', time: new Date().toISOString() } });
  })
);

module.exports = router;
