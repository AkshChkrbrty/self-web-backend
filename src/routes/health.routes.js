'use strict';
const router = require('express').Router();
const asyncHandler = require('../utils/asyncHandler');
const { checkConnection } = require('../config/db');

router.get(
  '/',
  asyncHandler(async (req, res) => {
    await checkConnection();
    res.json({ success: true, data: { status: 'ok', database: 'connected', time: new Date().toISOString() } });
  })
);

module.exports = router;
