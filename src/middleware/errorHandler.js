'use strict';
const env = require('../config/env');

const DUPLICATE_MESSAGES = [
  ['uq_posts_slug', 'A post with this slug already exists'],
  ['uq_categories_slug', 'A category with this slug already exists'],
  ['uq_categories_name', 'A category with this name already exists'],
  ['uq_media_provider_file', 'This file is already registered'],
  ['uq_external_links_post', 'This post already has a link'],
];

// eslint-disable-next-line no-unused-vars
module.exports = (err, req, res, next) => {
  let status = err.statusCode || 500;
  let code = err.isOperational ? err.code : 'INTERNAL_ERROR';
  let message = err.isOperational ? err.message : 'Something went wrong on the server';

  // Database errors that mean "the request conflicts with existing data", not a server fault.
  if (!err.isOperational && typeof err.code === 'string') {
    if (err.code === 'ER_DUP_ENTRY') {
      status = 409;
      code = 'CONFLICT';
      const hit = DUPLICATE_MESSAGES.find(([key]) => (err.sqlMessage || '').includes(key));
      message = hit ? hit[1] : 'That value is already in use';
    } else if (err.code === 'ER_NO_REFERENCED_ROW_2') {
      status = 400;
      code = 'INVALID_REFERENCE';
      message = 'A referenced item does not exist';
    } else if (err.code === 'ER_ROW_IS_REFERENCED_2') {
      status = 409;
      code = 'IN_USE';
      message = 'This item is still in use and cannot be deleted';
    } else if (err.code === 'ER_CHECK_CONSTRAINT_VIOLATED') {
      status = 400;
      code = 'VALIDATION_ERROR';
      message = 'One of the values is not allowed';
    }
  }

  if (err.type === 'entity.parse.failed') {
    status = 400;
    code = 'INVALID_JSON';
    message = 'Request body is not valid JSON';
  }
  if (err.type === 'entity.too.large') {
    status = 413;
    code = 'PAYLOAD_TOO_LARGE';
    message = 'Request body is too large';
  }
  if (err.message === 'Origin not allowed by CORS') {
    status = 403;
    code = 'CORS_FORBIDDEN';
    message = 'Origin not allowed';
  }

  if (status >= 500) {
    console.error(`[${new Date().toISOString()}]`, err);
  }

  const body = { success: false, error: { code, message } };
  if (err.usage) body.error.usage = err.usage;
  if (!env.isProduction && status >= 500 && !err.isOperational) body.error.debug = err.message;
  res.status(status).json(body);
};
