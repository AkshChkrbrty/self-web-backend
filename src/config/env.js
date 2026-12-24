'use strict';
require('dotenv').config();

function required(name) {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

const jwtSecret = required('JWT_SECRET');
if (jwtSecret.length < 32) {
  throw new Error('JWT_SECRET must be at least 32 characters long');
}

const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: parseInt(process.env.PORT || '4000', 10),
  trustProxy: process.env.TRUST_PROXY === '1',
  jwt: {
    secret: jwtSecret,
    expiresIn: process.env.JWT_EXPIRES_IN || '12h',
  },
  maxUploadBytes: parseInt(process.env.MAX_UPLOAD_MB || '2048', 10) * 1024 * 1024,
  google: {
    clientId: process.env.GOOGLE_CLIENT_ID || '',
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
    refreshToken: process.env.GOOGLE_REFRESH_TOKEN || '',
    folderId: process.env.GOOGLE_DRIVE_FOLDER_ID || '',
    apiKey: process.env.GOOGLE_API_KEY || '', // "link mode": reads files shared as "Anyone with the link"
    // The URLs below only ever change when testing against a fake Google server.
    authUrl: process.env.GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: process.env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token',
    apiUrl: process.env.GOOGLE_DRIVE_API_URL || 'https://www.googleapis.com/drive/v3',
    uploadUrl: process.env.GOOGLE_DRIVE_UPLOAD_URL || 'https://www.googleapis.com/upload/drive/v3',
  },
  corsOrigins: (process.env.CORS_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  db: {
    host: process.env.DB_HOST || '127.0.0.1',
    port: parseInt(process.env.DB_PORT || '3306', 10),
    user: required('DB_USER'),
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'world_of_akash',
    // Use TLS for any database that is not on this machine (most cloud hosts require it).
    ssl: process.env.DB_SSL === '1',
    // Local development only: lets MySQL 8's default password method work over a
    // plain localhost connection. Never enable this for a remote database.
    allowPublicKeyRetrieval: process.env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL === '1',
  },
};

env.isProduction = env.nodeEnv === 'production';
env.google.isConfigured = Boolean(env.google.clientId && env.google.clientSecret && env.google.refreshToken); // full sign-in
env.google.canRead = env.google.isConfigured || Boolean(env.google.apiKey);

module.exports = env;
