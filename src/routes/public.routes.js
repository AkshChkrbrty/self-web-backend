'use strict';
const router = require('express').Router();
const asyncHandler = require('../utils/asyncHandler');
const AppError = require('../utils/AppError');
const { intParam, isValidSlug, badRequest } = require('../utils/validators');
const svc = require('../services/public.service');

// Read-only and public. Responses are revalidated on every request (ETag), so
// changes made in the dashboard show up immediately while unchanged data costs almost nothing.
router.use((req, res, next) => {
  res.set('Cache-Control', 'public, no-cache');
  next();
});

// GET /api/public/home
router.get(
  '/home',
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await svc.getHome() });
  })
);

// GET /api/public/categories
router.get(
  '/categories',
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await svc.listCategories() });
  })
);

// GET /api/public/posts?type=STORY&category=travel&featured=true&sort=newest&page=1&limit=12
router.get(
  '/posts',
  asyncHandler(async (req, res) => {
    const q = req.query;

    let type;
    if (q.type !== undefined) {
      type = typeof q.type === 'string' ? q.type.toUpperCase() : '';
      if (!svc.POST_TYPES.includes(type)) {
        throw badRequest(`"type" must be one of: ${svc.POST_TYPES.join(', ')}`);
      }
    }

    let categorySlug;
    if (q.category !== undefined) {
      if (!isValidSlug(q.category)) throw new AppError(404, 'Category not found', 'NOT_FOUND');
      categorySlug = q.category;
    }

    let featuredOnly = false;
    if (q.featured !== undefined) {
      if (q.featured !== 'true' && q.featured !== 'false') throw badRequest('"featured" must be true or false');
      featuredOnly = q.featured === 'true';
    }

    const sort = q.sort === undefined ? 'newest' : q.sort;
    if (typeof sort !== 'string' || !Object.prototype.hasOwnProperty.call(svc.SORTS, sort)) {
      throw badRequest(`"sort" must be one of: ${Object.keys(svc.SORTS).join(', ')}`);
    }

    const page = intParam(q.page, { name: 'page', min: 1, max: 100000, fallback: 1 });
    const limit = intParam(q.limit, { name: 'limit', min: 1, max: 50, fallback: 12 });

    const result = await svc.listPosts({ type, categorySlug, featuredOnly, sort, page, limit });
    res.json({ success: true, data: result.items, meta: result.meta });
  })
);

// GET /api/public/posts/:slug
router.get(
  '/posts/:slug',
  asyncHandler(async (req, res) => {
    if (!isValidSlug(req.params.slug)) throw new AppError(404, 'Post not found', 'NOT_FOUND');
    res.json({ success: true, data: await svc.getPostBySlug(req.params.slug) });
  })
);

module.exports = router;
