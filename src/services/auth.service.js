'use strict';
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const env = require('../config/env');
const store = require('../config/store');

const BCRYPT_ROUNDS = 12;
const JWT_ISSUER = 'world-of-akash';

// Compared against when the username does not exist, so a wrong username and a
// wrong password take about the same time and look identical to an attacker.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', BCRYPT_ROUNDS);

function hashPassword(password) {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

async function findAdminByLogin(login) {
  // MySQL compared these case-insensitively; keep that.
  const l = String(login).toLowerCase();
  return store.find('admins', (a) => String(a.username).toLowerCase() === l || String(a.email).toLowerCase() === l);
}

/** Returns the admin row if the credentials are right, otherwise null. */
async function verifyLogin(login, password) {
  const admin = await findAdminByLogin(login);
  const ok = await bcrypt.compare(password, admin ? admin.password_hash : DUMMY_HASH);
  return admin && ok ? admin : null;
}

function signToken(admin) {
  return jwt.sign({ sub: String(admin.id), role: 'admin' }, env.jwt.secret, {
    algorithm: 'HS256',
    expiresIn: env.jwt.expiresIn,
    issuer: JWT_ISSUER,
  });
}

function verifyToken(token) {
  return jwt.verify(token, env.jwt.secret, { algorithms: ['HS256'], issuer: JWT_ISSUER });
}

module.exports = { hashPassword, findAdminByLogin, verifyLogin, signToken, verifyToken };
