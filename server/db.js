const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const DB_PATH = path.join(DATA_DIR, 'vibe_chat.db');
const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

const DEFAULT_SETTINGS = {
  theme: 'light',
  accent: 'emerald',
  wallpaper: 'doodle-warm',
  fontSize: 'medium',
  enterToSend: true,
  soundEnabled: true,
  desktopNotifs: false,
  showPreview: true,
  privacyLastSeen: 'everyone',
  privacyPhoto: 'everyone',
  privacyAbout: 'everyone',
  readReceipts: true,
  defaultDisappearing: 0,
  autoDownloadMedia: true
};

function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      phone TEXT UNIQUE,
      email TEXT,
      display_name TEXT NOT NULL,
      about TEXT DEFAULT 'Hey there! I am using Vibe Chat.',
      avatar_url TEXT DEFAULT '',
      avatar_color TEXT DEFAULT '#00a884',
      password_hash TEXT NOT NULL,
      password_salt TEXT NOT NULL,
      role TEXT DEFAULT 'user',
      is_verified INTEGER DEFAULT 0,
      last_seen INTEGER DEFAULT 0,
      settings_json TEXT DEFAULT '{}',
      chat_lock_pin_hash TEXT,
      chat_lock_pin_salt TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      device_label TEXT DEFAULT 'Web Browser',
      user_agent TEXT DEFAULT '',
      created_at INTEGER NOT NULL,
      last_active_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS contacts (
      owner_id TEXT NOT NULL,
      contact_id TEXT NOT NULL,
      saved_name TEXT DEFAULT '',
      is_blocked INTEGER DEFAULT 0,
      is_favorite INTEGER DEFAULT 0,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (owner_id, contact_id),
      FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (contact_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS chats (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      name TEXT DEFAULT '',
      description TEXT DEFAULT '',
      avatar_url TEXT DEFAULT '',
      avatar_color TEXT DEFAULT '#008069',
      invite_code TEXT UNIQUE,
      disappearing_seconds INTEGER DEFAULT 0,
      only_admins_send INTEGER DEFAULT 0,
      only_admins_edit INTEGER DEFAULT 0,
      is_announcement INTEGER DEFAULT 0,
      community_id TEXT,
      created_by TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chat_members (
      chat_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      role TEXT DEFAULT 'member',
      joined_at INTEGER NOT NULL,
      last_read_msg_id TEXT,
      last_read_ts INTEGER DEFAULT 0,
      pinned_at INTEGER,
      muted_until INTEGER DEFAULT 0,
      archived INTEGER DEFAULT 0,
      locked INTEGER DEFAULT 0,
      marked_unread INTEGER DEFAULT 0,
      draft TEXT DEFAULT '',
      cleared_before_ts INTEGER DEFAULT 0,
      is_favorite INTEGER DEFAULT 0,
      PRIMARY KEY (chat_id, user_id),
      FOREIGN KEY (chat_id) REFERENCES chats(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      chat_id TEXT NOT NULL,
      sender_id TEXT NOT NULL,
      type TEXT DEFAULT 'text',
      body TEXT DEFAULT '',
      media_url TEXT DEFAULT '',
      media_name TEXT DEFAULT '',
      media_size INTEGER DEFAULT 0,
      media_mime TEXT DEFAULT '',
      media_duration REAL DEFAULT 0,
      metadata_json TEXT DEFAULT '{}',
      reply_to_id TEXT,
      forwarded_from_id TEXT,
      is_forwarded INTEGER DEFAULT 0,
      view_once INTEGER DEFAULT 0,
      view_once_opened_by_json TEXT DEFAULT '[]',
      is_pinned INTEGER DEFAULT 0,
      pinned_by TEXT,
      pinned_at INTEGER,
      edited_at INTEGER,
      deleted_for_everyone INTEGER DEFAULT 0,
      expires_at INTEGER,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (chat_id) REFERENCES chats(id) ON DELETE CASCADE,
      FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_messages_chat_created ON messages(chat_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_messages_expires ON messages(expires_at);

    CREATE TABLE IF NOT EXISTS message_deletions (
      message_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      deleted_at INTEGER NOT NULL,
      PRIMARY KEY (message_id, user_id),
      FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS message_reactions (
      message_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      emoji TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (message_id, user_id),
      FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS starred_messages (
      user_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, message_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS message_receipts (
      message_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      delivered_at INTEGER,
      read_at INTEGER,
      PRIMARY KEY (message_id, user_id),
      FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS poll_votes (
      message_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      option_index INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (message_id, user_id, option_index),
      FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS event_rsvps (
      message_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      status TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (message_id, user_id),
      FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS statuses (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      type TEXT NOT NULL,
      text TEXT DEFAULT '',
      bg_color TEXT DEFAULT '#0f766e',
      font_style TEXT DEFAULT 'sans',
      media_url TEXT DEFAULT '',
      caption TEXT DEFAULT '',
      privacy TEXT DEFAULT 'contacts',
      privacy_list_json TEXT DEFAULT '[]',
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS status_views (
      status_id TEXT NOT NULL,
      viewer_id TEXT NOT NULL,
      viewed_at INTEGER NOT NULL,
      PRIMARY KEY (status_id, viewer_id),
      FOREIGN KEY (status_id) REFERENCES statuses(id) ON DELETE CASCADE,
      FOREIGN KEY (viewer_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS status_likes (
      status_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (status_id, user_id),
      FOREIGN KEY (status_id) REFERENCES statuses(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS calls (
      id TEXT PRIMARY KEY,
      caller_id TEXT NOT NULL,
      chat_id TEXT,
      callee_id TEXT,
      type TEXT NOT NULL,
      status TEXT NOT NULL,
      call_link_code TEXT,
      started_at INTEGER NOT NULL,
      connected_at INTEGER,
      ended_at INTEGER,
      duration_seconds INTEGER DEFAULT 0,
      FOREIGN KEY (caller_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);
}

function hashSecret(secret) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(secret), salt, 64).toString('hex');
  return { hash, salt };
}

function verifySecret(secret, hash, salt) {
  if (!hash || !salt) return false;
  const candidate = crypto.scryptSync(String(secret), salt, 64);
  const stored = Buffer.from(hash, 'hex');
  if (candidate.length !== stored.length) return false;
  return crypto.timingSafeEqual(candidate, stored);
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function newId() {
  return crypto.randomUUID();
}

function shortCode(len = 10) {
  return crypto.randomBytes(Math.ceil(len)).toString('base64url').slice(0, len);
}

function parseJson(str, fallback) {
  try {
    return str ? JSON.parse(str) : fallback;
  } catch {
    return fallback;
  }
}

function sanitizeUser(row, { includeSettings = false } = {}) {
  if (!row) return null;
  const out = {
    id: row.id,
    username: row.username,
    phone: row.phone || '',
    displayName: row.display_name,
    about: row.about || '',
    avatarUrl: row.avatar_url || '',
    avatarColor: row.avatar_color || '#00a884',
    role: row.role || 'user',
    isVerified: Boolean(row.is_verified),
    lastSeen: row.last_seen || 0,
    createdAt: row.created_at
  };
  if (includeSettings) {
    out.email = row.email || '';
    out.settings = { ...DEFAULT_SETTINGS, ...parseJson(row.settings_json, {}) };
    out.hasChatLockPin = Boolean(row.chat_lock_pin_hash);
  }
  return out;
}

function createSession(userId, deviceLabel = 'Web Browser', userAgent = '') {
  const token = crypto.randomBytes(32).toString('hex');
  const id = hashToken(token);
  const now = Date.now();
  db.prepare(`
    INSERT INTO sessions (id, user_id, device_label, user_agent, created_at, last_active_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(id, userId, deviceLabel, userAgent.slice(0, 240), now, now);
  return { token, sessionId: id };
}

function getUserByToken(token) {
  if (!token) return null;
  const id = hashToken(token);
  const session = db.prepare('SELECT * FROM sessions WHERE id = ?').get(id);
  if (!session) return null;
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(session.user_id);
  if (!user) return null;
  db.prepare('UPDATE sessions SET last_active_at = ? WHERE id = ?').run(Date.now(), id);
  return { user, sessionId: id };
}

function pruneExpiredMessages() {
  const now = Date.now();
  const expired = db.prepare('SELECT id, chat_id FROM messages WHERE expires_at IS NOT NULL AND expires_at <= ?').all(now);
  if (expired.length > 0) {
    db.prepare('DELETE FROM messages WHERE expires_at IS NOT NULL AND expires_at <= ?').run(now);
  }
  return expired;
}

function pruneExpiredStatuses() {
  const now = Date.now();
  db.prepare('DELETE FROM statuses WHERE expires_at <= ?').run(now);
}

initSchema();

module.exports = {
  db,
  DB_PATH,
  DEFAULT_SETTINGS,
  hashSecret,
  verifySecret,
  hashToken,
  newId,
  shortCode,
  parseJson,
  sanitizeUser,
  createSession,
  getUserByToken,
  pruneExpiredMessages,
  pruneExpiredStatuses
};
