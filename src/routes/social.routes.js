'use strict';
const router = require('express').Router();
const rateLimit = require('express-rate-limit');

const { query } = require('../config/db');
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
// Asks the database directly: an HTTP call to this same server would make every
// visitor share one rate-limit bucket (they would all come from 127.0.0.1).
const published = wrap(async (req, res, next) => {
  const { slug } = req.params;
  const rows = isValidSlug(slug)
    ? await query('SELECT 1 FROM v_public_posts WHERE slug = ? LIMIT 1', [slug])
    : [];
  if (!rows.length) return fail(res, 404, 'NOT_FOUND', 'Post not found');
  next();
});

const likes = async (slug) => {
  const rows = await query('SELECT total FROM post_likes WHERE slug = ?', [slug]);
  return { count: rows.length ? rows[0].total : 0 };
};

router.get('/public/posts/:slug/like', published, wrap(async (req, res) => {
  res.json({ success: true, data: await likes(req.params.slug) });
}));

router.post('/public/posts/:slug/like', limit(60), published, wrap(async (req, res) => {
  const { slug } = req.params;
  if (req.body.liked === true) {
    // PostgreSQL: ON CONFLICT (slug) DO UPDATE SET total = post_likes.total + 1
    await query('INSERT INTO post_likes (slug, total) VALUES (?, 1) ON DUPLICATE KEY UPDATE total = total + 1', [slug]);
  } else {
    await query('UPDATE post_likes SET total = total - 1 WHERE slug = ? AND total > 0', [slug]);
  }
  res.json({ success: true, data: await likes(slug) });
}));

router.get('/public/posts/:slug/comments', published, wrap(async (req, res) => {
  const rows = await query(
    'SELECT id, name, body AS text, created_at FROM comments WHERE slug = ? ORDER BY id DESC LIMIT 100',
    [req.params.slug],
  );
  res.json({ success: true, data: rows });
}));

router.post('/public/posts/:slug/comments', limit(10), published, wrap(async (req, res) => {
  const name = String(req.body.name || '').trim();
  const text = String(req.body.text || '').trim();
  if (!text || text.length > 500 || name.length > 40) {
    return fail(res, 400, 'VALIDATION_ERROR', 'Comment: 1 to 500 characters. Name: up to 40.');
  }
  await query('INSERT INTO comments (slug, name, body) VALUES (?, ?, ?)', [req.params.slug, name, text]);
  res.status(201).json({ success: true, data: null });
}));

router.delete('/admin/comments/:id', requireAdmin, wrap(async (req, res) => {
  await query('DELETE FROM comments WHERE id = ?', [req.params.id]);
  res.json({ success: true, data: null });
}));

module.exports = router;
