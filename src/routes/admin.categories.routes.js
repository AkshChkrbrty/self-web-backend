'use strict';
const router = require('express').Router();
const asyncHandler = require('../utils/asyncHandler');
const { paramId } = require('../utils/input');
const svc = require('../services/adminCategories.service');

router.get('/', asyncHandler(async (req, res) => res.json({ success: true, data: await svc.list() })));
router.post('/', asyncHandler(async (req, res) => res.status(201).json({ success: true, data: await svc.create(req.body) })));
router.get('/:id', asyncHandler(async (req, res) => res.json({ success: true, data: await svc.get(paramId(req.params.id)) })));
router.patch('/:id', asyncHandler(async (req, res) => res.json({ success: true, data: await svc.update(paramId(req.params.id), req.body) })));
router.delete('/:id', asyncHandler(async (req, res) => res.json({ success: true, data: await svc.remove(paramId(req.params.id)) })));

module.exports = router;
