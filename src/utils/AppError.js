'use strict';
/** An error with an HTTP status that is safe to show to the client. */
class AppError extends Error {
  constructor(statusCode, message, code) {
    super(message);
    this.statusCode = statusCode;
    this.code = code || 'ERROR';
    this.isOperational = true;
  }
}
module.exports = AppError;
