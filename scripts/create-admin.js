'use strict';
/**
 * Creates (or replaces) the one and only admin account.
 *   npm run create-admin
 * The database allows only one admin row, so if one already exists
 * (for example the placeholder from the sample data) it is replaced.
 * Add --yes to skip the confirmation question.
 */
const readline = require('readline');
const store = require('../src/config/store');
const { hashPassword } = require('../src/services/auth.service');
const { isValidUsername, isValidEmail, passwordProblem } = require('../src/utils/validators');

function ask(question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      rl._writeToOutput = function () {
        rl.output.write('\x1B[2K\x1B[200D' + question + '*'.repeat(rl.line.length));
      };
    }
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) console.log();
      resolve(answer);
    });
  });
}

async function main() {
  const skipConfirm = process.argv.includes('--yes');
  await store.load();
  console.log('\nCreate the admin account for World of Akash\n');

  const username = process.env.ADMIN_USERNAME || (await ask('Username (3-50 letters, numbers, . _ -): ')).trim();
  if (!isValidUsername(username)) throw new Error('Invalid username');

  const email = process.env.ADMIN_EMAIL || (await ask('Email: ')).trim();
  if (!isValidEmail(email)) throw new Error('Invalid email address');

  let password = process.env.ADMIN_PASSWORD; // non-interactive use only
  if (!password) {
    password = await ask('Password (min 10 characters): ', { hidden: true });
    const again = await ask('Repeat password: ', { hidden: true });
    if (password !== again) throw new Error('Passwords do not match');
  }
  const problem = passwordProblem(password, username);
  if (problem) throw new Error(problem);

  const existing = store.all('admins');
  if (existing[0]) {
    if (!skipConfirm) {
      const answer = await ask(`An admin ("${existing[0].username}") already exists and will be replaced. Continue? (yes/no): `);
      if (answer.trim().toLowerCase() !== 'yes') {
        console.log('Cancelled. Nothing was changed.');
        return;
      }
    }
    const hash = await hashPassword(password);
    await store.tx((t) => {
      t.update('admins', existing[0].id, { username, email, password_hash: hash });
      for (const extra of existing.slice(1)) t.remove('admins', extra.id); // only one admin is allowed
    });
    console.log(`\nAdmin account updated: ${username}`);
  } else {
    const hash = await hashPassword(password);
    await store.tx((t) => t.insert('admins', { username, email, password_hash: hash, singleton_guard: 1 }));
    console.log(`\nAdmin account created: ${username}`);
  }
}

main()
  .catch((err) => {
    console.error(`\nFailed: ${err.message}`);
    process.exitCode = 1;
  })
  .finally(() => process.exit());
