'use strict';
/**
 * Connects to Google Firestore. Credentials, first match wins:
 *   FIREBASE_SERVICE_ACCOUNT   the service-account key JSON itself, or the same JSON base64-encoded
 *                              (on Render: paste it as an environment variable)
 *   FIREBASE_KEY_FILE          path to the downloaded key .json file (handy on your PC)
 *   FIRESTORE_EMULATOR_HOST    local Firestore emulator, for testing (needs FIREBASE_PROJECT_ID)
 */
const fs = require('fs');
const admin = require('firebase-admin');
const { Timestamp } = require('firebase-admin/firestore');

const BATCH_LIMIT = 450; // Firestore allows 500 writes per batch; keep room for the version stamp.

function readServiceAccount() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (raw) {
    const text = raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
    try {
      return JSON.parse(text);
    } catch (e) {
      throw new Error('FIREBASE_SERVICE_ACCOUNT is not valid JSON (paste the whole key file, or its base64)');
    }
  }
  if (process.env.FIREBASE_KEY_FILE) return JSON.parse(fs.readFileSync(process.env.FIREBASE_KEY_FILE, 'utf8'));
  return null;
}

function connect() {
  if (!admin.apps.length) {
    const account = readServiceAccount();
    if (account) {
      admin.initializeApp({ credential: admin.credential.cert(account), projectId: account.project_id });
    } else if (process.env.FIRESTORE_EMULATOR_HOST) {
      admin.initializeApp({ projectId: process.env.FIREBASE_PROJECT_ID || 'demo-akash' });
    } else {
      throw new Error('Firebase is not configured: set FIREBASE_SERVICE_ACCOUNT (or FIREBASE_KEY_FILE)');
    }
  }
  const db = admin.firestore();
  try {
    db.settings({ ignoreUndefinedProperties: true });
  } catch (e) {
    // settings() may only be called once; later calls are harmless to skip.
  }
  return db;
}

/** Firestore Timestamps become JavaScript Dates, like MySQL DATETIME columns did. */
function fromFirestore(data) {
  const row = {};
  for (const [k, v] of Object.entries(data)) row[k] = v instanceof Timestamp ? v.toDate() : v;
  return row;
}

function createFirestoreBackend() {
  const db = connect();
  const meta = db.collection('meta').doc('state');

  return {
    db,
    async loadAll(tables) {
      const out = {};
      await Promise.all(
        tables.map(async (t) => {
          const snap = await db.collection(t).get();
          out[t] = snap.docs.map((d) => ({ ...fromFirestore(d.data()), id: d.id }));
        })
      );
      return out;
    },
    async getVersion() {
      const snap = await meta.get();
      return snap.exists ? Number(snap.data().version || 0) : 0;
    },
    /** Writes in batches of up to 450. The version stamp goes in the last batch, so readers reload only after everything is saved. */
    async commit(ops, version) {
      for (let i = 0; i < ops.length; i += BATCH_LIMIT) {
        const batch = db.batch();
        for (const op of ops.slice(i, i + BATCH_LIMIT)) {
          const ref = db.collection(op.table).doc(String(op.id));
          if (op.type === 'delete') {
            batch.delete(ref);
          } else {
            const { id, ...data } = op.row; // the id is the document name, not a field
            batch.set(ref, data);
          }
        }
        if (i + BATCH_LIMIT >= ops.length) batch.set(meta, { version, updatedAt: new Date() });
        await batch.commit();
      }
    },
  };
}

module.exports = { createFirestoreBackend, connect };
