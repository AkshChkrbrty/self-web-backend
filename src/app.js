'use strict';
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const compression = require('compression');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');

const env = require('./config/env');
const routes = require('./routes');
const notFound = require('./middleware/notFound');
const errorHandler = require('./middleware/errorHandler');
const { getPostBySlug } = require('./services/public.service');
const { isValidSlug } = require('./utils/validators');
const store = require('./config/store');

const app = express();

if (env.trustProxy) app.set('trust proxy', 1);
app.disable('x-powered-by');

// Images and videos must be usable from your website's address, which differs from the API's.
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(
  cors({
    origin(origin, cb) {
      // No Origin header = mobile app, curl, server-to-server: allow.
      if (!origin || env.corsOrigins.includes(origin)) return cb(null, true);
      return cb(new Error('Origin not allowed by CORS'));
    },
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],
    exposedHeaders: ['Content-Range', 'Accept-Ranges', 'Content-Length', 'Content-Disposition'],
  })
);
app.use(compression());
app.use(morgan(env.isProduction ? 'combined' : 'dev'));
app.use(express.json({ limit: '1mb' }));

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 600,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: { code: 'RATE_LIMITED', message: 'Too many requests, slow down' } },
});
// File streaming has its own, higher limit inside media.routes.js
app.use('/api', (req, res, next) => (req.path.startsWith('/media') ? next() : apiLimiter(req, res, next)));
// Picks up changes made by scripts on another machine (checked at most once a minute).
app.use((req, res, next) => store.refreshIfStale().then(() => next(), next));
app.use('/api', require('./routes/social.routes'));
app.use('/api', routes);

// Link preview page for WhatsApp
app.get('/share/:slug', async (req, res, next) => {
  try {
    const { PUBLIC_URL = 'http://localhost:4000', SITE_URL = 'http://localhost:3000' } = process.env;
    if (!isValidSlug(req.params.slug)) return res.status(404).send('Post not found');
    const slug = encodeURIComponent(req.params.slug);
    let p;
    try {
      p = await getPostBySlug(req.params.slug);
    } catch (err) {
      if (err.statusCode === 404) return res.status(404).send('Post not found');
      throw err;
    }
    const esc = (s) => String(s || '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
    const image = p.thumbnail ? PUBLIC_URL + p.thumbnail.url : `${SITE_URL}/share.jpg`;
    const text = p.type === 'QUOTE' ? p.content : p.excerpt;

    res.send(`<!doctype html><meta charset="utf-8">
<meta property="og:title" content="${esc(p.title)}">
<meta property="og:description" content="${esc(text)}">
<meta property="og:image" content="${esc(image)}">
<meta http-equiv="refresh" content="0;url=${esc(SITE_URL)}/#/item/${slug}">`);
  } catch (err) {
    next(err);
  }
});

app.use(notFound);
app.use(errorHandler);

module.exports = app;