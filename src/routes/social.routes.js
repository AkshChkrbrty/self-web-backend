'use strict';
const router = require('express').Router();
const rateLimit = require('express-rate-limit');

const store = require('../config/store');
const { publicPosts } = require('../services/public.service');
const requireAdmin = require('../middleware/requireAdmin');
const { isValidSlug } = require('../utils/validators');

const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);
const limit = (max) =>
  rateLimit({
    windowMs: 10 * 60 * 1000,
    limit: max,
    message: { success: false, error: { code: 'RATE_LIMITED', message: 'Too many tries. Wait a few minutes.' } },
  });
const fail = (res, status, code, message) =>
  res.status(status).json({ success: false, error: { code, message } });

// Only published posts can be liked or commented on.
const published = (req, res, next) => {
  const { slug } = req.params;
  if (!isValidSlug(slug) || !publicPosts().some((p) => p.slug === slug)) {
    return fail(res, 404, 'NOT_FOUND', 'Post not found');
  }
  return next();
};

const likes = (slug) => ({ count: store.get('post_likes', slug)?.total || 0 });

router.get('/public/posts/:slug/like', published, (req, res) => {
  res.json({ success: true, data: likes(req.params.slug) });
});

router.post('/public/posts/:slug/like', limit(60), published, wrap(async (req, res) => {
  const { slug } = req.params;
  await store.tx((t) => {
    const total = t.get('post_likes', slug)?.total || 0;
    const next = req.body.liked === true ? total + 1 : Math.max(0, total - 1);
    if (next !== total) t.put('post_likes', { id: slug, total: next });
  });
  res.json({ success: true, data: likes(slug) });
}));

router.get('/public/posts/:slug/comments', published, (req, res) => {
  const rows = store
    .where('comments', (c) => c.slug === req.params.slug)
    .sort((a, b) => b.id - a.id)
    .slice(0, 100)
    .map((c) => ({ id: c.id, name: c.name || '', text: c.body, created_at: c.created_at }));
  res.json({ success: true, data: rows });
});

router.post('/public/posts/:slug/comments', limit(10), published, wrap(async (req, res) => {
  const name = String(req.body.name || '').trim();
  const text = String(req.body.text || '').trim();
  if (!text || text.length > 500 || name.length > 40) {
    return fail(res, 400, 'VALIDATION_ERROR', 'Comment: 1 to 500 characters. Name: up to 40.');
  }
  await store.tx((t) => t.insert('comments', { slug: req.params.slug, name, body: text }));
  return res.status(201).json({ success: true, data: null });
}));

router.delete('/admin/comments/:id', requireAdmin, wrap(async (req, res) => {
  await store.tx((t) => t.remove('comments', req.params.id));
  res.json({ success: true, data: null });
}));

module.exports = router;
