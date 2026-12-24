'use strict';
const router = require('express').Router();

router.use('/health', require('./health.routes'));

router.use('/auth', require('./auth.routes'));
router.use('/public', require('./public.routes'));
router.use('/admin', require('./admin.routes'));

router.use('/media', require('./media.routes'));

module.exports = router;
