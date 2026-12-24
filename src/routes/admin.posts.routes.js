'use strict';
const router = require('express').Router();
const { announceNewPosts } = require('../services/notify.service');

// After any successful change to a post, announce posts that just went public.
router.use((req, res, next) => {
  if (req.method !== 'GET') {
    res.on('finish', () => {
      if (res.statusCode < 400) announceNewPosts();
    });
  }
  next();
});
const asyncHandler = require('../utils/asyncHandler');
const { intParam, badRequest } = require('../utils/validators');
const { paramId, requireObject, has } = require('../utils/input');
const svc = require('../services/adminPosts.service');

// GET /api/admin/posts?status=DRAFT&type=STORY&category=3&q=words&page=1&limit=20
router.get('/', asyncHandler(async (req, res) => {
  const q = req.query;
  const enumParam = (name, list) => {
    if (q[name] === undefined) return undefined;
    const v = typeof q[name] === 'string' ? q[name].toUpperCase() : '';
    if (!list.includes(v)) throw badRequest(`"${name}" must be one of: ${list.join(', ')}`);
    return v;
  };
  const text = typeof q.q === 'string' ? q.q.trim().slice(0, 100) : undefined;
  if (q.q !== undefined && typeof q.q !== 'string') throw badRequest('"q" must be text');
  const result = await svc.listAdminPosts({
    status: enumParam('status', svc.STATUSES),
    type: enumParam('type', svc.TYPES),
    categoryId: q.category === undefined ? undefined : intParam(q.category, { name: 'category', min: 1, max: 999999999 }),
    q: text || undefined,
    page: intParam(q.page, { name: 'page', min: 1, max: 100000, fallback: 1 }),
    limit: intParam(q.limit, { name: 'limit', min: 1, max: 100, fallback: 20 }),
  });
  res.json({ success: true, data: result.items, meta: result.meta });
}));

router.post('/', asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await svc.createPost(req.body) });
}));

// PUT /api/admin/posts/reorder   body: { "items": [ { "id": 3, "displayOrder": 1 }, ... ] }
router.put('/reorder', asyncHandler(async (req, res) => {
  requireObject(req.body);
  res.json({ success: true, data: await svc.reorderPosts(req.body.items) });
}));

router.get('/:id', asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.getAdminPost(paramId(req.params.id)) });
}));

router.patch('/:id', asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.updatePost(paramId(req.params.id), req.body) });
}));

router.delete('/:id', asyncHandler(async (req, res) => {
  await svc.deletePost(paramId(req.params.id));
  res.json({ success: true, data: { deleted: true, note: 'Media records and Google Drive files were not deleted' } });
}));

// POST /api/admin/posts/:id/publish   optional body: { "publishedAt": "2027-01-01T09:00:00Z" } to schedule
router.post('/:id/publish', asyncHandler(async (req, res) => {
  const body = { status: 'PUBLISHED' };
  if (req.body && has(req.body, 'publishedAt')) body.publishedAt = req.body.publishedAt;
  res.json({ success: true, data: await svc.updatePost(paramId(req.params.id), body) });
}));

router.post('/:id/unpublish', asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.updatePost(paramId(req.params.id), { status: 'DRAFT' }) });
}));

module.exports = router;
