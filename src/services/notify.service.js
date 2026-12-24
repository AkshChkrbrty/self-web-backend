'use strict';
/**
 * Phone notifications for new posts.
 *
 * Every installed Android app listens on the "new-posts" topic in Firebase Cloud Messaging.
 * When a post becomes public (published now, or a scheduled post whose time has come),
 * one notification goes to that topic and the post is marked with notified_at, so it is
 * never announced twice. Posts created before this feature existed are never announced.
 */
const store = require('../config/store');
const { publicPosts, listRow } = require('./public.service');
const { mapPostItem } = require('../utils/mappers');

const TOPIC = 'new-posts';
const STARTED = Date.parse('2026-12-24T17:45:00Z'); // when notifications were switched on
const CHECK_EVERY = 60 * 1000;

let messaging;
function fcm() {
  if (messaging === undefined) {
    try {
      require('../config/firestore').connect(); // sets up firebase-admin
      messaging = require('firebase-admin').messaging();
    } catch (e) {
      console.error('Notifications are off:', e.message);
      messaging = null;
    }
  }
  return messaging;
}

const time = (d) => (d ? new Date(d).getTime() : 0);

function pending() {
  return publicPosts().filter((p) => !p.notified_at && time(p.created_at) >= STARTED);
}

function messageFor(post) {
  const item = mapPostItem(listRow(post));
  const base = (process.env.PUBLIC_URL || '').replace(/\/+$/, '');
  const image = base && item.thumbnail ? `${base}${item.thumbnail.url}` : undefined;
  const body = item.title || item.excerpt || 'Tap to see it.';
  return {
    topic: TOPIC,
    notification: { title: 'New on World of Akash', body, ...(image ? { imageUrl: image } : {}) },
    data: { slug: String(item.slug), type: String(item.type) },
    android: { priority: 'high', notification: { tag: `post-${item.id}` } },
  };
}

let running = false;
/** Sends one notification for each post that has gone public and was not announced yet. */
async function announceNewPosts() {
  if (running) return;
  running = true;
  try {
    const posts = pending();
    if (!posts.length || !fcm()) return;
    for (const post of posts) {
      // Mark first, so a crash halfway can never send the same post twice.
      await store.tx((t) => {
        const row = t.get('posts', post.id);
        if (row && !row.notified_at) t.update('posts', post.id, { notified_at: new Date() });
      });
      try {
        await fcm().send(messageFor(post));
        console.log(`Notification sent for post ${post.id} "${post.title}"`);
      } catch (e) {
        console.error(`Notification for post ${post.id} failed:`, e.message);
      }
    }
  } catch (e) {
    console.error('Checking for new posts to announce failed:', e.message);
  } finally {
    running = false;
  }
}

/** Checks once a minute, which also covers scheduled posts. */
function startNotifier() {
  setInterval(announceNewPosts, CHECK_EVERY).unref();
  setTimeout(announceNewPosts, 5000).unref();
}

module.exports = { announceNewPosts, startNotifier, messageFor };
