const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');
const crypto = require('node:crypto');
const express = require('express');
const { Server } = require('socket.io');
const multer = require('multer');

const {
  db,
  DEFAULT_SETTINGS,
  hashSecret,
  verifySecret,
  newId,
  shortCode,
  parseJson,
  sanitizeUser,
  createSession,
  getUserByToken,
  pruneExpiredMessages
} = require('./db');
const { seedDatabase } = require('./seed');
const { pickContextualReply } = require('./bots');
const {
  hydrateMessage,
  getChatSummary,
  getUserChats,
  getUserCommunities,
  getAllChannels,
  getChatMessages,
  getStatusesFeed,
  getCallHistory,
  ensureSelfChat
} = require('./queries');

// Seed automatically if DB is empty
seedDatabase({ force: false });

const PORT = Number(process.env.PORT || 3000);
const UPLOADS_DIR = path.join(__dirname, '..', 'uploads');
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const app = express();
app.set('trust proxy', 1);
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: false },
  maxHttpBufferSize: 12 * 1024 * 1024
});

app.use(express.json({ limit: '6mb' }));
app.use('/uploads', express.static(UPLOADS_DIR));
app.use(express.static(PUBLIC_DIR));

app.get('/api/health', (_, res) => {
  res.json({ status: 'ok', service: 'vibe-chat', uptimeSeconds: Math.floor(process.uptime()) });
});

// Multer storage with strict filename & MIME filtering
const ALLOWED_MIME_PREFIXES = ['image/', 'video/', 'audio/', 'application/pdf', 'text/plain', 'application/zip', 'application/json', 'application/vnd.', 'application/msword'];
const storage = multer.diskStorage({
  destination: (_, __, cb) => cb(null, UPLOADS_DIR),
  filename: (_, file, cb) => {
    const ext = path.extname(file.originalname || '').replace(/[^a-zA-Z0-9.]/g, '').slice(0, 12);
    cb(null, `${crypto.randomUUID()}${ext}`);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_, file, cb) => {
    const mime = file.mimetype || '';
    const allowed = ALLOWED_MIME_PREFIXES.some(p => mime.startsWith(p)) || mime === 'application/octet-stream';
    cb(null, allowed);
  }
});

// Track live connected sockets: userId -> Set<socketId>
const userSockets = new Map();
function getOnlineUserIds() {
  const set = new Set();
  for (const [uid, sockets] of userSockets.entries()) {
    if (sockets.size > 0) set.add(uid);
  }
  return set;
}

function emitToUser(userId, event, payload) {
  const sockets = userSockets.get(userId);
  if (!sockets) return;
  for (const sid of sockets) {
    io.to(sid).emit(event, payload);
  }
}

function emitToChatMembers(chatId, event, payload, excludeUserId = null) {
  const members = db.prepare('SELECT user_id FROM chat_members WHERE chat_id = ?').all(chatId);
  for (const m of members) {
    if (excludeUserId && m.user_id === excludeUserId) continue;
    emitToUser(m.user_id, event, payload);
  }
}

function extractToken(req) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  return req.headers['x-vibe-token'] || req.query.token || '';
}

function requireAuth(req, res, next) {
  const token = extractToken(req);
  const found = getUserByToken(token);
  if (!found) return res.status(401).json({ error: 'Authentication required' });
  req.user = found.user;
  req.sessionId = found.sessionId;
  req.authToken = token;
  next();
}

function isMemberOf(chatId, userId) {
  return Boolean(db.prepare('SELECT 1 FROM chat_members WHERE chat_id = ? AND user_id = ?').get(chatId, userId));
}

function createSystemMessage(chatId, actorId, text) {
  const id = newId();
  const now = Date.now();
  db.prepare(`
    INSERT INTO messages (id, chat_id, sender_id, type, body, created_at)
    VALUES (?, ?, ?, 'system', ?, ?)
  `).run(id, chatId, actorId, text, now);
  db.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').run(now, chatId);
  const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(id);
  const msg = hydrateMessage(row, actorId);
  emitToChatMembers(chatId, 'message:new', { chatId, message: msg });
  return msg;
}

function inferDeviceLabel(ua = '') {
  if (/Mobile|Android|iPhone/i.test(ua)) return 'Mobile Browser';
  if (/Firefox/i.test(ua)) return 'Firefox Desktop';
  if (/Edg\//i.test(ua)) return 'Edge Desktop';
  if (/Chrome/i.test(ua)) return 'Chrome Desktop';
  if (/Safari/i.test(ua)) return 'Safari Desktop';
  return 'Web Browser';
}

// Schedule disappearing messages cleanup every 15s
setInterval(() => {
  const expired = pruneExpiredMessages();
  for (const row of expired) {
    emitToChatMembers(row.chat_id, 'message:deleted', { chatId: row.chat_id, messageId: row.id, forEveryone: true, expired: true });
  }
}, 15000);

// ----------------- AUTH ROUTES -----------------
app.get('/api/auth/demo-users', (req, res) => {
  const rows = db.prepare('SELECT * FROM users ORDER BY CASE username WHEN \'aarav\' THEN 0 ELSE 1 END, display_name ASC LIMIT 6').all();
  res.json({ users: rows.map(r => sanitizeUser(r)) });
});

app.post('/api/auth/register', (req, res) => {
  const { username, password, displayName, phone, about } = req.body || {};
  const cleanUser = String(username || '').trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
  if (!cleanUser || cleanUser.length < 3) {
    return res.status(400).json({ error: 'Username must be at least 3 characters (letters, numbers, ., _, -).' });
  }
  if (!password || String(password).length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  }
  if (!displayName || String(displayName).trim().length < 2) {
    return res.status(400).json({ error: 'Display name is required.' });
  }
  if (db.prepare('SELECT id FROM users WHERE username = ?').get(cleanUser)) {
    return res.status(409).json({ error: 'That username is already taken.' });
  }
  const cleanPhone = String(phone || '').trim() || `+91 ${Math.floor(70000 + Math.random() * 29999)} ${Math.floor(10000 + Math.random() * 89999)}`;
  if (db.prepare('SELECT id FROM users WHERE phone = ?').get(cleanPhone)) {
    return res.status(409).json({ error: 'That phone number is already registered.' });
  }

  const userId = newId();
  const { hash, salt } = hashSecret(password);
  const colors = ['#008069', '#0f766e', '#1d4ed8', '#b45309', '#be123c', '#0369a1'];
  const avatarColor = colors[Math.floor(Math.random() * colors.length)];
  const now = Date.now();

  db.prepare(`
    INSERT INTO users (id, username, phone, display_name, about, avatar_color, password_hash, password_salt, role, last_seen, settings_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'user', ?, ?, ?)
  `).run(userId, cleanUser, cleanPhone, String(displayName).trim(), String(about || 'Hey there! I am using Vibe Chat.').trim(), avatarColor, hash, salt, now, JSON.stringify(DEFAULT_SETTINGS), now);

  ensureSelfChat(userId, String(displayName).trim(), '');

  // Connect new user with seeded contacts so they immediately have people to chat with
  const bots = db.prepare("SELECT id, display_name FROM users WHERE id != ? AND role = 'bot'").all(userId);
  for (const b of bots) {
    db.prepare('INSERT OR IGNORE INTO contacts (owner_id, contact_id, saved_name, created_at) VALUES (?, ?, ?, ?)').run(userId, b.id, b.display_name, now);
    db.prepare('INSERT OR IGNORE INTO contacts (owner_id, contact_id, saved_name, created_at) VALUES (?, ?, ?, ?)').run(b.id, userId, String(displayName).trim(), now);
  }
  // Auto-add a friendly welcome DM from Priya
  const priya = db.prepare("SELECT id FROM users WHERE username = 'priya'").get();
  if (priya) {
    const cid = newId();
    db.prepare(`
      INSERT INTO chats (id, type, avatar_color, created_by, created_at, updated_at)
      VALUES (?, 'direct', '#0f766e', ?, ?, ?)
    `).run(cid, priya.id, now, now);
    db.prepare('INSERT INTO chat_members (chat_id, user_id, role, joined_at, last_read_ts) VALUES (?, ?, ?, ?, ?)').run(cid, userId, 'member', now, 0);
    db.prepare('INSERT INTO chat_members (chat_id, user_id, role, joined_at, last_read_ts) VALUES (?, ?, ?, ?, ?)').run(cid, priya.id, 'member', now, now);
    db.prepare(`
      INSERT INTO messages (id, chat_id, sender_id, type, body, created_at)
      VALUES (?, ?, ?, 'text', ?, ?)
    `).run(newId(), cid, priya.id, `Welcome to *Vibe Chat*, ${String(displayName).trim()}! Feel free to test text formatting, voice notes, polls, events, status stories, or start a call.`, now);
  }

  const ua = req.headers['user-agent'] || '';
  const { token, sessionId } = createSession(userId, inferDeviceLabel(ua), ua);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  res.status(201).json({ token, sessionId, user: sanitizeUser(user, { includeSettings: true }) });
});

app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body || {};
  const cleanUser = String(username || '').trim().toLowerCase();
  const user = db.prepare('SELECT * FROM users WHERE LOWER(username) = ? OR phone = ?').get(cleanUser, String(username || '').trim());
  if (!user || !verifySecret(password || '', user.password_hash, user.password_salt)) {
    return res.status(401).json({ error: 'Invalid username/phone or password.' });
  }
  const ua = req.headers['user-agent'] || '';
  const { token, sessionId } = createSession(user.id, inferDeviceLabel(ua), ua);
  db.prepare('UPDATE users SET last_seen = ? WHERE id = ?').run(Date.now(), user.id);
  res.json({ token, sessionId, user: sanitizeUser(user, { includeSettings: true }) });
});

app.post('/api/auth/logout', requireAuth, (req, res) => {
  db.prepare('DELETE FROM sessions WHERE id = ?').run(req.sessionId);
  res.json({ ok: true });
});

app.get('/api/me', requireAuth, (req, res) => {
  res.json({ user: sanitizeUser(req.user, { includeSettings: true }), sessionId: req.sessionId });
});

app.patch('/api/me', requireAuth, (req, res) => {
  const { displayName, about, avatarUrl, phone, email } = req.body || {};
  const nextName = displayName !== undefined ? String(displayName).trim() : req.user.display_name;
  if (nextName.length < 2) return res.status(400).json({ error: 'Display name must be at least 2 characters.' });
  const nextAbout = about !== undefined ? String(about).trim().slice(0, 140) : req.user.about;
  const nextAvatar = avatarUrl !== undefined ? String(avatarUrl).trim() : req.user.avatar_url;
  const nextPhone = phone !== undefined ? String(phone).trim() : req.user.phone;
  const nextEmail = email !== undefined ? String(email).trim() : req.user.email;

  db.prepare(`
    UPDATE users SET display_name = ?, about = ?, avatar_url = ?, phone = ?, email = ?
    WHERE id = ?
  `).run(nextName, nextAbout, nextAvatar, nextPhone, nextEmail, req.user.id);

  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  const safe = sanitizeUser(updated, { includeSettings: true });
  io.emit('user:updated', { user: sanitizeUser(updated) });
  res.json({ user: safe });
});

app.patch('/api/me/settings', requireAuth, (req, res) => {
  const current = { ...DEFAULT_SETTINGS, ...parseJson(req.user.settings_json, {}) };
  const allowedKeys = Object.keys(DEFAULT_SETTINGS);
  for (const k of allowedKeys) {
    if (req.body && Object.prototype.hasOwnProperty.call(req.body, k)) {
      current[k] = req.body[k];
    }
  }
  db.prepare('UPDATE users SET settings_json = ? WHERE id = ?').run(JSON.stringify(current), req.user.id);
  res.json({ settings: current });
});

app.post('/api/me/chat-lock-pin', requireAuth, (req, res) => {
  const { pin, currentPin } = req.body || {};
  if (req.user.chat_lock_pin_hash && currentPin !== undefined) {
    if (!verifySecret(currentPin, req.user.chat_lock_pin_hash, req.user.chat_lock_pin_salt)) {
      return res.status(403).json({ error: 'Current PIN is incorrect.' });
    }
  }
  if (pin === null || pin === '') {
    db.prepare('UPDATE users SET chat_lock_pin_hash = NULL, chat_lock_pin_salt = NULL WHERE id = ?').run(req.user.id);
    db.prepare('UPDATE chat_members SET locked = 0 WHERE user_id = ?').run(req.user.id);
    return res.json({ hasChatLockPin: false });
  }
  if (!/^\d{4}$/.test(String(pin))) {
    return res.status(400).json({ error: 'PIN must be exactly 4 digits.' });
  }
  const { hash, salt } = hashSecret(String(pin));
  db.prepare('UPDATE users SET chat_lock_pin_hash = ?, chat_lock_pin_salt = ? WHERE id = ?').run(hash, salt, req.user.id);
  res.json({ hasChatLockPin: true });
});

app.post('/api/me/verify-pin', requireAuth, (req, res) => {
  const { pin } = req.body || {};
  if (!req.user.chat_lock_pin_hash) return res.json({ valid: true });
  const valid = verifySecret(String(pin || ''), req.user.chat_lock_pin_hash, req.user.chat_lock_pin_salt);
  res.json({ valid });
});

app.get('/api/sessions', requireAuth, (req, res) => {
  const rows = db.prepare('SELECT id, device_label, user_agent, created_at, last_active_at FROM sessions WHERE user_id = ? ORDER BY last_active_at DESC').all(req.user.id);
  res.json({
    sessions: rows.map(r => ({
      id: r.id,
      deviceLabel: r.device_label,
      userAgent: r.user_agent,
      createdAt: r.created_at,
      lastActiveAt: r.last_active_at,
      isCurrent: r.id === req.sessionId
    }))
  });
});

app.delete('/api/sessions/:id', requireAuth, (req, res) => {
  db.prepare('DELETE FROM sessions WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
  res.json({ ok: true });
});

// ----------------- UPLOADS -----------------
app.post('/api/upload', requireAuth, upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No valid file uploaded (max 25MB).' });
  res.json({
    url: `/uploads/${req.file.filename}`,
    name: req.file.originalname,
    size: req.file.size,
    mime: req.file.mimetype
  });
});

// ----------------- CONTACTS & USERS -----------------
app.get('/api/users', requireAuth, (req, res) => {
  const onlineSet = getOnlineUserIds();
  const rows = db.prepare('SELECT * FROM users WHERE id != ? ORDER BY display_name ASC').all(req.user.id);
  const contacts = db.prepare('SELECT * FROM contacts WHERE owner_id = ?').all(req.user.id);
  const contactMap = new Map(contacts.map(c => [c.contact_id, c]));

  res.json({
    users: rows.map(r => {
      const c = contactMap.get(r.id);
      return {
        ...sanitizeUser(r),
        savedName: c?.saved_name || r.display_name,
        isBlocked: Boolean(c?.is_blocked),
        isFavorite: Boolean(c?.is_favorite),
        online: onlineSet.has(r.id) || r.role === 'bot'
      };
    })
  });
});

app.post('/api/contacts/:userId/block', requireAuth, (req, res) => {
  const targetId = req.params.userId;
  const blocked = req.body?.blocked ? 1 : 0;
  const target = db.prepare('SELECT id, display_name FROM users WHERE id = ?').get(targetId);
  if (!target) return res.status(404).json({ error: 'User not found' });
  db.prepare(`
    INSERT INTO contacts (owner_id, contact_id, saved_name, is_blocked, created_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(owner_id, contact_id) DO UPDATE SET is_blocked = excluded.is_blocked
  `).run(req.user.id, targetId, target.display_name, blocked, Date.now());
  emitToUser(req.user.id, 'chats:refresh', {});
  res.json({ blocked: Boolean(blocked) });
});

app.get('/api/contacts/blocked', requireAuth, (req, res) => {
  const rows = db.prepare(`
    SELECT u.* FROM contacts c
    JOIN users u ON u.id = c.contact_id
    WHERE c.owner_id = ? AND c.is_blocked = 1
  `).all(req.user.id);
  res.json({ users: rows.map(r => sanitizeUser(r)) });
});

// ----------------- CHATS, GROUPS, COMMUNITIES, CHANNELS -----------------
app.get('/api/chats', requireAuth, (req, res) => {
  const onlineSet = getOnlineUserIds();
  res.json({
    chats: getUserChats(req.user.id, onlineSet),
    communities: getUserCommunities(req.user.id, onlineSet),
    channels: getAllChannels(req.user.id, onlineSet)
  });
});

app.get('/api/chats/:chatId', requireAuth, (req, res) => {
  const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(req.params.chatId);
  if (!chat) return res.status(404).json({ error: 'Chat not found' });
  if (chat.type !== 'channel' && !isMemberOf(chat.id, req.user.id)) {
    return res.status(403).json({ error: 'Not a member of this chat' });
  }
  res.json({ chat: getChatSummary(chat.id, req.user.id, getOnlineUserIds()) });
});

app.post('/api/chats/direct', requireAuth, (req, res) => {
  const { userId } = req.body || {};
  if (!userId) return res.status(400).json({ error: 'userId is required' });
  if (userId === req.user.id) {
    const selfId = ensureSelfChat(req.user.id, req.user.display_name, req.user.avatar_url);
    return res.json({ chat: getChatSummary(selfId, req.user.id, getOnlineUserIds()) });
  }
  const peer = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!peer) return res.status(404).json({ error: 'User not found' });

  const existing = db.prepare(`
    SELECT c.id FROM chats c
    JOIN chat_members m1 ON m1.chat_id = c.id AND m1.user_id = ?
    JOIN chat_members m2 ON m2.chat_id = c.id AND m2.user_id = ?
    WHERE c.type = 'direct'
    LIMIT 1
  `).get(req.user.id, userId);

  if (existing) {
    return res.json({ chat: getChatSummary(existing.id, req.user.id, getOnlineUserIds()) });
  }

  const chatId = newId();
  const now = Date.now();
  const settings = { ...DEFAULT_SETTINGS, ...parseJson(req.user.settings_json, {}) };
  db.prepare(`
    INSERT INTO chats (id, type, avatar_color, disappearing_seconds, created_by, created_at, updated_at)
    VALUES (?, 'direct', ?, ?, ?, ?, ?)
  `).run(chatId, peer.avatar_color || '#008069', settings.defaultDisappearing || 0, req.user.id, now, now);
  db.prepare('INSERT INTO chat_members (chat_id, user_id, role, joined_at, last_read_ts) VALUES (?, ?, ?, ?, ?)').run(chatId, req.user.id, 'member', now, now);
  db.prepare('INSERT INTO chat_members (chat_id, user_id, role, joined_at, last_read_ts) VALUES (?, ?, ?, ?, ?)').run(chatId, userId, 'member', now, 0);

  const summaryMe = getChatSummary(chatId, req.user.id, getOnlineUserIds());
  emitToUser(userId, 'chat:created', { chat: getChatSummary(chatId, userId, getOnlineUserIds()) });
  emitToUser(req.user.id, 'chat:created', { chat: summaryMe });
  res.status(201).json({ chat: summaryMe });
});

app.post('/api/chats/group', requireAuth, (req, res) => {
  const { name, description, avatarUrl, memberIds = [], onlyAdminsSend = false, onlyAdminsEdit = false, disappearingSeconds = 0 } = req.body || {};
  if (!name || String(name).trim().length < 2) {
    return res.status(400).json({ error: 'Group name must be at least 2 characters.' });
  }
  const chatId = newId();
  const now = Date.now();
  const colors = ['#008069', '#0f766e', '#1d4ed8', '#b45309', '#15803d', '#0369a1'];
  db.prepare(`
    INSERT INTO chats (id, type, name, description, avatar_url, avatar_color, invite_code, disappearing_seconds, only_admins_send, only_admins_edit, created_by, created_at, updated_at)
    VALUES (?, 'group', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(chatId, String(name).trim(), String(description || '').trim(), avatarUrl || '', colors[Math.floor(Math.random() * colors.length)], shortCode(12), Number(disappearingSeconds) || 0, onlyAdminsSend ? 1 : 0, onlyAdminsEdit ? 1 : 0, req.user.id, now, now);

  db.prepare('INSERT INTO chat_members (chat_id, user_id, role, joined_at, last_read_ts) VALUES (?, ?, ?, ?, ?)').run(chatId, req.user.id, 'owner', now, now);
  const uniqueMembers = [...new Set((Array.isArray(memberIds) ? memberIds : []).filter(id => id && id !== req.user.id))];
  for (const uid of uniqueMembers) {
    if (db.prepare('SELECT id FROM users WHERE id = ?').get(uid)) {
      db.prepare('INSERT OR IGNORE INTO chat_members (chat_id, user_id, role, joined_at, last_read_ts) VALUES (?, ?, ?, ?, ?)').run(chatId, uid, 'member', now, 0);
    }
  }
  createSystemMessage(chatId, req.user.id, `${req.user.display_name} created group "${String(name).trim()}"`);
  const summaryMe = getChatSummary(chatId, req.user.id, getOnlineUserIds());
  emitToChatMembers(chatId, 'chats:refresh', {});
  res.status(201).json({ chat: summaryMe });
});

app.post('/api/communities', requireAuth, (req, res) => {
  const { name, description, avatarUrl, memberIds = [] } = req.body || {};
  if (!name || String(name).trim().length < 2) {
    return res.status(400).json({ error: 'Community name is required.' });
  }
  const now = Date.now();
  const commId = newId();
  const annId = newId();
  db.prepare(`
    INSERT INTO chats (id, type, name, description, avatar_url, avatar_color, invite_code, created_by, created_at, updated_at)
    VALUES (?, 'community', ?, ?, ?, '#15803d', ?, ?, ?, ?)
  `).run(commId, String(name).trim(), String(description || '').trim(), avatarUrl || '', shortCode(12), req.user.id, now, now);
  db.prepare(`
    INSERT INTO chats (id, type, name, description, avatar_url, avatar_color, invite_code, only_admins_send, only_admins_edit, is_announcement, community_id, created_by, created_at, updated_at)
    VALUES (?, 'group', 'Announcements', ?, ?, '#15803d', ?, 1, 1, 1, ?, ?, ?, ?)
  `).run(annId, `Announcements for ${String(name).trim()}`, avatarUrl || '', shortCode(12), commId, req.user.id, now, now);

  db.prepare('INSERT INTO chat_members (chat_id, user_id, role, joined_at, last_read_ts) VALUES (?, ?, ?, ?, ?)').run(commId, req.user.id, 'owner', now, now);
  db.prepare('INSERT INTO chat_members (chat_id, user_id, role, joined_at, last_read_ts) VALUES (?, ?, ?, ?, ?)').run(annId, req.user.id, 'owner', now, now);

  const uniqueMembers = [...new Set((Array.isArray(memberIds) ? memberIds : []).filter(id => id && id !== req.user.id))];
  for (const uid of uniqueMembers) {
    if (db.prepare('SELECT id FROM users WHERE id = ?').get(uid)) {
      db.prepare('INSERT OR IGNORE INTO chat_members (chat_id, user_id, role, joined_at, last_read_ts) VALUES (?, ?, ?, ?, ?)').run(commId, uid, 'member', now, now);
      db.prepare('INSERT OR IGNORE INTO chat_members (chat_id, user_id, role, joined_at, last_read_ts) VALUES (?, ?, ?, ?, ?)').run(annId, uid, 'member', now, 0);
    }
  }
  createSystemMessage(annId, req.user.id, `${req.user.display_name} created community "${String(name).trim()}"`);
  emitToChatMembers(commId, 'chats:refresh', {});
  res.status(201).json({ community: getChatSummary(commId, req.user.id, getOnlineUserIds()) });
});

app.post('/api/communities/:commId/subgroups', requireAuth, (req, res) => {
  const { name, description } = req.body || {};
  const comm = db.prepare("SELECT * FROM chats WHERE id = ? AND type = 'community'").get(req.params.commId);
  if (!comm) return res.status(404).json({ error: 'Community not found' });
  if (!name || String(name).trim().length < 2) return res.status(400).json({ error: 'Group name required' });
  const now = Date.now();
  const groupId = newId();
  db.prepare(`
    INSERT INTO chats (id, type, name, description, avatar_url, avatar_color, invite_code, community_id, created_by, created_at, updated_at)
    VALUES (?, 'group', ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(groupId, String(name).trim(), String(description || '').trim(), comm.avatar_url || '', comm.avatar_color || '#15803d', shortCode(12), comm.id, req.user.id, now, now);
  const members = db.prepare('SELECT user_id FROM chat_members WHERE chat_id = ?').all(comm.id);
  for (const m of members) {
    db.prepare('INSERT OR IGNORE INTO chat_members (chat_id, user_id, role, joined_at, last_read_ts) VALUES (?, ?, ?, ?, ?)').run(groupId, m.user_id, m.user_id === req.user.id ? 'owner' : 'member', now, m.user_id === req.user.id ? now : 0);
  }
  createSystemMessage(groupId, req.user.id, `${req.user.display_name} added subgroup "${String(name).trim()}"`);
  emitToChatMembers(comm.id, 'chats:refresh', {});
  res.status(201).json({ chat: getChatSummary(groupId, req.user.id, getOnlineUserIds()) });
});

app.post('/api/channels', requireAuth, (req, res) => {
  const { name, description, avatarUrl } = req.body || {};
  if (!name || String(name).trim().length < 2) return res.status(400).json({ error: 'Channel name is required.' });
  const id = newId();
  const now = Date.now();
  db.prepare(`
    INSERT INTO chats (id, type, name, description, avatar_url, avatar_color, invite_code, only_admins_send, only_admins_edit, created_by, created_at, updated_at)
    VALUES (?, 'channel', ?, ?, ?, '#008069', ?, 1, 1, ?, ?, ?)
  `).run(id, String(name).trim(), String(description || '').trim(), avatarUrl || '', shortCode(12), req.user.id, now, now);
  db.prepare('INSERT INTO chat_members (chat_id, user_id, role, joined_at, last_read_ts) VALUES (?, ?, ?, ?, ?)').run(id, req.user.id, 'owner', now, now);
  io.emit('chats:refresh', {});
  res.status(201).json({ channel: getChatSummary(id, req.user.id, getOnlineUserIds()) });
});

app.post('/api/channels/:chatId/follow', requireAuth, (req, res) => {
  const chat = db.prepare("SELECT * FROM chats WHERE id = ? AND type = 'channel'").get(req.params.chatId);
  if (!chat) return res.status(404).json({ error: 'Channel not found' });
  const existing = db.prepare('SELECT role FROM chat_members WHERE chat_id = ? AND user_id = ?').get(chat.id, req.user.id);
  if (existing && existing.role === 'owner') {
    return res.json({ following: true, channel: getChatSummary(chat.id, req.user.id, getOnlineUserIds()) });
  }
  if (existing) {
    db.prepare('DELETE FROM chat_members WHERE chat_id = ? AND user_id = ?').run(chat.id, req.user.id);
    return res.json({ following: false, channel: getChatSummary(chat.id, req.user.id, getOnlineUserIds()) });
  } else {
    db.prepare("INSERT INTO chat_members (chat_id, user_id, role, joined_at, last_read_ts) VALUES (?, ?, 'follower', ?, ?)").run(chat.id, req.user.id, Date.now(), Date.now());
    return res.json({ following: true, channel: getChatSummary(chat.id, req.user.id, getOnlineUserIds()) });
  }
});

app.patch('/api/chats/:chatId', requireAuth, (req, res) => {
  const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(req.params.chatId);
  if (!chat) return res.status(404).json({ error: 'Chat not found' });
  const member = db.prepare('SELECT * FROM chat_members WHERE chat_id = ? AND user_id = ?').get(chat.id, req.user.id);
  if (!member) return res.status(403).json({ error: 'Not a member' });

  const { name, description, avatarUrl, onlyAdminsSend, onlyAdminsEdit, disappearingSeconds, resetInvite } = req.body || {};
  const isAdmin = member.role === 'owner' || member.role === 'admin';
  if ((name !== undefined || description !== undefined || avatarUrl !== undefined) && chat.only_admins_edit && !isAdmin) {
    return res.status(403).json({ error: 'Only admins can edit group info.' });
  }
  if (name !== undefined && name.trim()) {
    db.prepare('UPDATE chats SET name = ? WHERE id = ?').run(name.trim(), chat.id);
    createSystemMessage(chat.id, req.user.id, `${req.user.display_name} changed the subject to "${name.trim()}"`);
  }
  if (description !== undefined) {
    db.prepare('UPDATE chats SET description = ? WHERE id = ?').run(String(description).trim(), chat.id);
  }
  if (avatarUrl !== undefined) {
    db.prepare('UPDATE chats SET avatar_url = ? WHERE id = ?').run(String(avatarUrl), chat.id);
  }
  if (onlyAdminsSend !== undefined && isAdmin) {
    db.prepare('UPDATE chats SET only_admins_send = ? WHERE id = ?').run(onlyAdminsSend ? 1 : 0, chat.id);
  }
  if (onlyAdminsEdit !== undefined && isAdmin) {
    db.prepare('UPDATE chats SET only_admins_edit = ? WHERE id = ?').run(onlyAdminsEdit ? 1 : 0, chat.id);
  }
  if (disappearingSeconds !== undefined) {
    const secs = Number(disappearingSeconds) || 0;
    db.prepare('UPDATE chats SET disappearing_seconds = ? WHERE id = ?').run(secs, chat.id);
    const labelMap = { 0: 'Off', 60: '1 minute', 86400: '24 hours', 604800: '7 days', 7776000: '90 days' };
    createSystemMessage(chat.id, req.user.id, `${req.user.display_name} set disappearing messages to ${labelMap[secs] || `${secs}s`}.`);
  }
  if (resetInvite && isAdmin) {
    db.prepare('UPDATE chats SET invite_code = ? WHERE id = ?').run(shortCode(12), chat.id);
  }
  emitToChatMembers(chat.id, 'chats:refresh', {});
  res.json({ chat: getChatSummary(chat.id, req.user.id, getOnlineUserIds()) });
});

app.post('/api/chats/:chatId/members', requireAuth, (req, res) => {
  const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(req.params.chatId);
  if (!chat || chat.type === 'direct') return res.status(400).json({ error: 'Cannot add members to this chat' });
  const me = db.prepare('SELECT role FROM chat_members WHERE chat_id = ? AND user_id = ?').get(chat.id, req.user.id);
  if (!me || !['owner', 'admin'].includes(me.role)) return res.status(403).json({ error: 'Only admins can add members' });

  const { userIds = [] } = req.body || {};
  const added = [];
  for (const uid of userIds) {
    const u = db.prepare('SELECT id, display_name FROM users WHERE id = ?').get(uid);
    if (!u) continue;
    const exists = db.prepare('SELECT 1 FROM chat_members WHERE chat_id = ? AND user_id = ?').get(chat.id, uid);
    if (!exists) {
      db.prepare("INSERT INTO chat_members (chat_id, user_id, role, joined_at, last_read_ts) VALUES (?, ?, 'member', ?, ?)").run(chat.id, uid, Date.now(), 0);
      added.push(u.display_name);
    }
  }
  if (added.length > 0) {
    createSystemMessage(chat.id, req.user.id, `${req.user.display_name} added ${added.join(', ')}`);
  }
  emitToChatMembers(chat.id, 'chats:refresh', {});
  res.json({ chat: getChatSummary(chat.id, req.user.id, getOnlineUserIds()) });
});

app.patch('/api/chats/:chatId/members/:userId', requireAuth, (req, res) => {
  const me = db.prepare('SELECT role FROM chat_members WHERE chat_id = ? AND user_id = ?').get(req.params.chatId, req.user.id);
  if (!me || !['owner', 'admin'].includes(me.role)) return res.status(403).json({ error: 'Only admins can change roles' });
  const { role } = req.body || {};
  if (!['admin', 'member'].includes(role)) return res.status(400).json({ error: 'Invalid role' });
  const target = db.prepare('SELECT display_name FROM users WHERE id = ?').get(req.params.userId);
  db.prepare('UPDATE chat_members SET role = ? WHERE chat_id = ? AND user_id = ?').run(role, req.params.chatId, req.params.userId);
  if (target) {
    createSystemMessage(req.params.chatId, req.user.id, `${req.user.display_name} ${role === 'admin' ? 'promoted' : 'dismissed'} ${target.display_name} ${role === 'admin' ? 'to admin' : 'as admin'}`);
  }
  emitToChatMembers(req.params.chatId, 'chats:refresh', {});
  res.json({ chat: getChatSummary(req.params.chatId, req.user.id, getOnlineUserIds()) });
});

app.delete('/api/chats/:chatId/members/:userId', requireAuth, (req, res) => {
  const targetId = req.params.userId;
  const me = db.prepare('SELECT role FROM chat_members WHERE chat_id = ? AND user_id = ?').get(req.params.chatId, req.user.id);
  if (!me) return res.status(403).json({ error: 'Not a member' });
  if (targetId !== req.user.id && !['owner', 'admin'].includes(me.role)) {
    return res.status(403).json({ error: 'Only admins can remove members' });
  }
  const target = db.prepare('SELECT display_name FROM users WHERE id = ?').get(targetId);
  db.prepare('DELETE FROM chat_members WHERE chat_id = ? AND user_id = ?').run(req.params.chatId, targetId);
  if (target) {
    createSystemMessage(req.params.chatId, req.user.id, targetId === req.user.id ? `${target.display_name} left` : `${req.user.display_name} removed ${target.display_name}`);
  }
  emitToUser(targetId, 'chats:refresh', {});
  emitToChatMembers(req.params.chatId, 'chats:refresh', {});
  res.json({ ok: true });
});

app.patch('/api/chats/:chatId/preferences', requireAuth, (req, res) => {
  const chatId = req.params.chatId;
  const member = db.prepare('SELECT * FROM chat_members WHERE chat_id = ? AND user_id = ?').get(chatId, req.user.id);
  if (!member) return res.status(403).json({ error: 'Not a member' });
  const { pinned, mutedUntil, archived, locked, markedUnread, isFavorite, draft } = req.body || {};
  if (pinned !== undefined) db.prepare('UPDATE chat_members SET pinned_at = ? WHERE chat_id = ? AND user_id = ?').run(pinned ? Date.now() : null, chatId, req.user.id);
  if (mutedUntil !== undefined) db.prepare('UPDATE chat_members SET muted_until = ? WHERE chat_id = ? AND user_id = ?').run(Number(mutedUntil) || 0, chatId, req.user.id);
  if (archived !== undefined) db.prepare('UPDATE chat_members SET archived = ? WHERE chat_id = ? AND user_id = ?').run(archived ? 1 : 0, chatId, req.user.id);
  if (locked !== undefined) db.prepare('UPDATE chat_members SET locked = ? WHERE chat_id = ? AND user_id = ?').run(locked ? 1 : 0, chatId, req.user.id);
  if (markedUnread !== undefined) db.prepare('UPDATE chat_members SET marked_unread = ? WHERE chat_id = ? AND user_id = ?').run(markedUnread ? 1 : 0, chatId, req.user.id);
  if (isFavorite !== undefined) db.prepare('UPDATE chat_members SET is_favorite = ? WHERE chat_id = ? AND user_id = ?').run(isFavorite ? 1 : 0, chatId, req.user.id);
  if (draft !== undefined) db.prepare('UPDATE chat_members SET draft = ? WHERE chat_id = ? AND user_id = ?').run(String(draft).slice(0, 4000), chatId, req.user.id);
  res.json({ chat: getChatSummary(chatId, req.user.id, getOnlineUserIds()) });
});

app.post('/api/chats/:chatId/clear', requireAuth, (req, res) => {
  db.prepare('UPDATE chat_members SET cleared_before_ts = ? WHERE chat_id = ? AND user_id = ?').run(Date.now(), req.params.chatId, req.user.id);
  res.json({ ok: true });
});

app.delete('/api/chats/:chatId', requireAuth, (req, res) => {
  const chat = db.prepare('SELECT type FROM chats WHERE id = ?').get(req.params.chatId);
  if (!chat) return res.status(404).json({ error: 'Not found' });
  if (chat.type === 'self') {
    db.prepare('UPDATE chat_members SET cleared_before_ts = ? WHERE chat_id = ? AND user_id = ?').run(Date.now(), req.params.chatId, req.user.id);
    return res.json({ ok: true });
  }
  db.prepare('DELETE FROM chat_members WHERE chat_id = ? AND user_id = ?').run(req.params.chatId, req.user.id);
  res.json({ ok: true });
});

app.post('/api/chats/:chatId/read', requireAuth, (req, res) => {
  const chatId = req.params.chatId;
  const now = Date.now();
  db.prepare('UPDATE chat_members SET last_read_ts = ?, marked_unread = 0 WHERE chat_id = ? AND user_id = ?').run(now, chatId, req.user.id);
  const mySettings = { ...DEFAULT_SETTINGS, ...parseJson(req.user.settings_json, {}) };
  if (mySettings.readReceipts) {
    const unreadMsgs = db.prepare('SELECT id, sender_id FROM messages WHERE chat_id = ? AND sender_id != ?').all(chatId, req.user.id);
    const upd = db.prepare(`
      INSERT INTO message_receipts (message_id, user_id, delivered_at, read_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(message_id, user_id) DO UPDATE SET
        delivered_at = COALESCE(message_receipts.delivered_at, excluded.delivered_at),
        read_at = COALESCE(message_receipts.read_at, excluded.read_at)
    `);
    for (const m of unreadMsgs) {
      upd.run(m.id, req.user.id, now, now);
    }
    emitToChatMembers(chatId, 'messages:read', { chatId, readerId: req.user.id, readAt: now }, req.user.id);
  }
  res.json({ ok: true });
});

app.get('/api/chats/:chatId/export', requireAuth, (req, res) => {
  const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(req.params.chatId);
  if (!chat || (!isMemberOf(chat.id, req.user.id) && chat.type !== 'channel')) {
    return res.status(403).json({ error: 'Not authorized' });
  }
  const messages = getChatMessages(chat.id, req.user.id, { limit: 2000 });
  const format = req.query.format === 'json' ? 'json' : 'txt';
  if (format === 'json') {
    res.setHeader('Content-Disposition', `attachment; filename="vibe-chat-${chat.id}.json"`);
    return res.json({ chat: chat.name || 'Chat', exportedAt: new Date().toISOString(), messages });
  }
  const lines = messages.map(m => `[${new Date(m.createdAt).toLocaleString()}] ${m.sender ? m.sender.displayName : 'System'}: ${m.body || `[${m.type}]`}`);
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="vibe-chat-${chat.id}.txt"`);
  res.send(lines.join('\n'));
});

// ----------------- MESSAGES -----------------
app.get('/api/chats/:chatId/messages', requireAuth, (req, res) => {
  const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(req.params.chatId);
  if (!chat) return res.status(404).json({ error: 'Chat not found' });
  if (chat.type !== 'channel' && !isMemberOf(chat.id, req.user.id)) {
    return res.status(403).json({ error: 'Not a member of this chat' });
  }
  const messages = getChatMessages(chat.id, req.user.id, {
    limit: Math.min(Number(req.query.limit) || 200, 500),
    before: req.query.before || null
  });
  res.json({ messages });
});

app.get('/api/chats/:chatId/media', requireAuth, (req, res) => {
  const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(req.params.chatId);
  if (!chat || (!isMemberOf(chat.id, req.user.id) && chat.type !== 'channel')) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  const rows = db.prepare(`
    SELECT * FROM messages
    WHERE chat_id = ? AND deleted_for_everyone = 0
      AND (type IN ('image', 'video', 'file', 'audio') OR body LIKE '%http://%' OR body LIKE '%https://%')
    ORDER BY created_at DESC
    LIMIT 100
  `).all(chat.id);
  const all = rows.map(r => hydrateMessage(r, req.user.id));
  res.json({
    media: all.filter(m => (m.type === 'image' || m.type === 'video') && !m.viewOnce),
    docs: all.filter(m => m.type === 'file'),
    audio: all.filter(m => m.type === 'audio'),
    links: all.filter(m => /https?:\/\/\S+/.test(m.body || ''))
  });
});

app.post('/api/chats/:chatId/messages', requireAuth, (req, res) => {
  const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(req.params.chatId);
  if (!chat) return res.status(404).json({ error: 'Chat not found' });
  const member = db.prepare('SELECT role FROM chat_members WHERE chat_id = ? AND user_id = ?').get(chat.id, req.user.id);
  if (!member) return res.status(403).json({ error: 'You must join or follow first.' });
  if (chat.only_admins_send && !['owner', 'admin'].includes(member.role)) {
    return res.status(403).json({ error: 'Only admins can send messages in this chat.' });
  }

  const {
    type = 'text',
    body = '',
    mediaUrl = '',
    mediaName = '',
    mediaSize = 0,
    mediaMime = '',
    mediaDuration = 0,
    metadata = {},
    replyToId = null,
    isForwarded = false,
    viewOnce = false
  } = req.body || {};

  if (type === 'text' && !String(body).trim()) {
    return res.status(400).json({ error: 'Message cannot be empty' });
  }

  const id = newId();
  const now = Date.now();
  const expiresAt = chat.disappearing_seconds > 0 ? now + chat.disappearing_seconds * 1000 : null;

  db.prepare(`
    INSERT INTO messages (id, chat_id, sender_id, type, body, media_url, media_name, media_size, media_mime, media_duration, metadata_json, reply_to_id, is_forwarded, view_once, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id, chat.id, req.user.id, type, String(body || ''), mediaUrl || '', mediaName || '',
    Number(mediaSize) || 0, mediaMime || '', Number(mediaDuration) || 0,
    JSON.stringify(metadata || {}), replyToId || null, isForwarded ? 1 : 0, viewOnce ? 1 : 0,
    expiresAt, now
  );

  db.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').run(now, chat.id);
  db.prepare("UPDATE chat_members SET draft = '', last_read_ts = ?, marked_unread = 0 WHERE chat_id = ? AND user_id = ?").run(now, chat.id, req.user.id);

  // Create initial receipts for online recipients & bot contacts
  const otherMembers = db.prepare('SELECT cm.user_id, u.role, u.username FROM chat_members cm JOIN users u ON u.id = cm.user_id WHERE cm.chat_id = ? AND cm.user_id != ?').all(chat.id, req.user.id);
  const onlineIds = getOnlineUserIds();
  const insReceipt = db.prepare('INSERT OR IGNORE INTO message_receipts (message_id, user_id, delivered_at, read_at) VALUES (?, ?, ?, ?)');
  for (const om of otherMembers) {
    if (onlineIds.has(om.user_id) || om.role === 'bot') {
      insReceipt.run(id, om.user_id, now + 350, null);
    }
  }

  const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(id);
  const hydratedForMe = hydrateMessage(row, req.user.id);
  emitToChatMembers(chat.id, 'message:new', { chatId: chat.id, message: hydratedForMe }, null);

  // Also trigger realistic demo bot auto-reply in 1-to-1 DM if peer is a demo bot and not a real online human tab
  if (chat.type === 'direct') {
    const botPeer = otherMembers.find(m => m.role === 'bot' && !onlineIds.has(m.user_id));
    if (botPeer) {
      scheduleBotReply(chat.id, botPeer.user_id, botPeer.username, req.user.id, id, body || type);
    }
  } else if (chat.type === 'group') {
    // Subtle occasional reply in Studio Vibe if user sends text
    const botPeer = otherMembers.find(m => m.role === 'bot' && !onlineIds.has(m.user_id));
    if (botPeer && type === 'text' && String(body).includes('?')) {
      scheduleBotReply(chat.id, botPeer.user_id, botPeer.username, req.user.id, id, body);
    }
  }

  res.status(201).json({ message: hydratedForMe });
});

function scheduleBotReply(chatId, botId, botUsername, humanId, humanMsgId, incomingText) {
  setTimeout(() => {
    const now = Date.now();
    // Mark human message as read by bot
    db.prepare(`
      INSERT INTO message_receipts (message_id, user_id, delivered_at, read_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(message_id, user_id) DO UPDATE SET delivered_at = COALESCE(delivered_at, excluded.delivered_at), read_at = excluded.read_at
    `).run(humanMsgId, botId, now, now);
    emitToUser(humanId, 'messages:read', { chatId, readerId: botId, readAt: now });
    emitToUser(humanId, 'typing:update', { chatId, userId: botId, isTyping: true, mode: 'text' });

    setTimeout(() => {
      emitToUser(humanId, 'typing:update', { chatId, userId: botId, isTyping: false, mode: 'text' });
      const chat = db.prepare('SELECT disappearing_seconds FROM chats WHERE id = ?').get(chatId);
      if (!chat) return;
      const replyId = newId();
      const replyTs = Date.now();
      const replyBody = pickContextualReply(botUsername, incomingText);
      const expiresAt = chat.disappearing_seconds > 0 ? replyTs + chat.disappearing_seconds * 1000 : null;
      db.prepare(`
        INSERT INTO messages (id, chat_id, sender_id, type, body, expires_at, created_at)
        VALUES (?, ?, ?, 'text', ?, ?, ?)
      `).run(replyId, chatId, botId, replyBody, expiresAt, replyTs);
      db.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').run(replyTs, chatId);
      db.prepare('INSERT OR IGNORE INTO message_receipts (message_id, user_id, delivered_at, read_at) VALUES (?, ?, ?, NULL)').run(replyId, humanId, replyTs + 200);
      const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(replyId);
      emitToChatMembers(chatId, 'message:new', { chatId, message: hydrateMessage(row, humanId) });
    }, 1500 + Math.random() * 900);
  }, 600);
}

app.post('/api/messages/forward', requireAuth, (req, res) => {
  const { messageId, targetChatIds = [] } = req.body || {};
  const orig = db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId);
  if (!orig || orig.deleted_for_everyone) return res.status(404).json({ error: 'Message not found' });

  const results = [];
  const now = Date.now();
  for (const cid of targetChatIds) {
    if (!isMemberOf(cid, req.user.id)) continue;
    const newMsgId = newId();
    const chat = db.prepare('SELECT disappearing_seconds FROM chats WHERE id = ?').get(cid);
    const expiresAt = chat && chat.disappearing_seconds > 0 ? now + chat.disappearing_seconds * 1000 : null;
    db.prepare(`
      INSERT INTO messages (id, chat_id, sender_id, type, body, media_url, media_name, media_size, media_mime, media_duration, metadata_json, forwarded_from_id, is_forwarded, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).run(newMsgId, cid, req.user.id, orig.type, orig.body, orig.media_url, orig.media_name, orig.media_size, orig.media_mime, orig.media_duration, orig.metadata_json, orig.id, expiresAt, now);
    db.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').run(now, cid);
    const hydrated = hydrateMessage(db.prepare('SELECT * FROM messages WHERE id = ?').get(newMsgId), req.user.id);
    emitToChatMembers(cid, 'message:new', { chatId: cid, message: hydrated });
    results.push(hydrated);
  }
  res.json({ forwarded: results });
});

app.patch('/api/messages/:messageId', requireAuth, (req, res) => {
  const msg = db.prepare('SELECT * FROM messages WHERE id = ?').get(req.params.messageId);
  if (!msg) return res.status(404).json({ error: 'Message not found' });
  if (msg.sender_id !== req.user.id) return res.status(403).json({ error: 'You can only edit your own messages.' });
  const body = String(req.body?.body || '').trim();
  if (!body) return res.status(400).json({ error: 'Message cannot be empty.' });
  db.prepare('UPDATE messages SET body = ?, edited_at = ? WHERE id = ?').run(body, Date.now(), msg.id);
  const updated = hydrateMessage(db.prepare('SELECT * FROM messages WHERE id = ?').get(msg.id), req.user.id);
  emitToChatMembers(msg.chat_id, 'message:updated', { chatId: msg.chat_id, message: updated });
  res.json({ message: updated });
});

app.delete('/api/messages/:messageId', requireAuth, (req, res) => {
  const msg = db.prepare('SELECT * FROM messages WHERE id = ?').get(req.params.messageId);
  if (!msg) return res.status(404).json({ error: 'Message not found' });
  const scope = req.query.scope === 'everyone' ? 'everyone' : 'me';
  if (scope === 'everyone') {
    if (msg.sender_id !== req.user.id) return res.status(403).json({ error: 'Only the sender can delete for everyone.' });
    db.prepare("UPDATE messages SET deleted_for_everyone = 1, body = '', media_url = '', is_pinned = 0 WHERE id = ?").run(msg.id);
    emitToChatMembers(msg.chat_id, 'message:deleted', { chatId: msg.chat_id, messageId: msg.id, forEveryone: true });
    return res.json({ ok: true, scope: 'everyone' });
  }
  db.prepare('INSERT OR REPLACE INTO message_deletions (message_id, user_id, deleted_at) VALUES (?, ?, ?)').run(msg.id, req.user.id, Date.now());
  res.json({ ok: true, scope: 'me' });
});

app.post('/api/messages/:messageId/react', requireAuth, (req, res) => {
  const msg = db.prepare('SELECT * FROM messages WHERE id = ?').get(req.params.messageId);
  if (!msg) return res.status(404).json({ error: 'Message not found' });
  const emoji = String(req.body?.emoji || '').trim();
  const existing = db.prepare('SELECT emoji FROM message_reactions WHERE message_id = ? AND user_id = ?').get(msg.id, req.user.id);
  if (!emoji || (existing && existing.emoji === emoji)) {
    db.prepare('DELETE FROM message_reactions WHERE message_id = ? AND user_id = ?').run(msg.id, req.user.id);
  } else {
    db.prepare(`
      INSERT INTO message_reactions (message_id, user_id, emoji, created_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(message_id, user_id) DO UPDATE SET emoji = excluded.emoji, created_at = excluded.created_at
    `).run(msg.id, req.user.id, emoji, Date.now());
  }
  const updated = hydrateMessage(db.prepare('SELECT * FROM messages WHERE id = ?').get(msg.id), req.user.id);
  emitToChatMembers(msg.chat_id, 'message:updated', { chatId: msg.chat_id, message: updated });
  res.json({ message: updated });
});

app.post('/api/messages/:messageId/star', requireAuth, (req, res) => {
  const msg = db.prepare('SELECT * FROM messages WHERE id = ?').get(req.params.messageId);
  if (!msg) return res.status(404).json({ error: 'Message not found' });
  const existing = db.prepare('SELECT 1 FROM starred_messages WHERE user_id = ? AND message_id = ?').get(req.user.id, msg.id);
  if (existing) {
    db.prepare('DELETE FROM starred_messages WHERE user_id = ? AND message_id = ?').run(req.user.id, msg.id);
    return res.json({ starred: false });
  }
  db.prepare('INSERT INTO starred_messages (user_id, message_id, created_at) VALUES (?, ?, ?)').run(req.user.id, msg.id, Date.now());
  res.json({ starred: true });
});

app.post('/api/messages/:messageId/pin', requireAuth, (req, res) => {
  const msg = db.prepare('SELECT * FROM messages WHERE id = ?').get(req.params.messageId);
  if (!msg) return res.status(404).json({ error: 'Message not found' });
  const nextPin = msg.is_pinned ? 0 : 1;
  db.prepare('UPDATE messages SET is_pinned = ?, pinned_by = ?, pinned_at = ? WHERE id = ?').run(nextPin, nextPin ? req.user.id : null, nextPin ? Date.now() : null, msg.id);
  const updated = hydrateMessage(db.prepare('SELECT * FROM messages WHERE id = ?').get(msg.id), req.user.id);
  emitToChatMembers(msg.chat_id, 'message:updated', { chatId: msg.chat_id, message: updated });
  createSystemMessage(msg.chat_id, req.user.id, nextPin ? `${req.user.display_name} pinned a message` : `${req.user.display_name} unpinned a message`);
  res.json({ message: updated });
});

app.post('/api/messages/:messageId/open-view-once', requireAuth, (req, res) => {
  const msg = db.prepare('SELECT * FROM messages WHERE id = ?').get(req.params.messageId);
  if (!msg || !msg.view_once) return res.status(404).json({ error: 'Message not found' });
  const mediaUrl = msg.media_url;
  const openedBy = parseJson(msg.view_once_opened_by_json, []);
  if (!openedBy.includes(req.user.id) && msg.sender_id !== req.user.id) {
    openedBy.push(req.user.id);
    db.prepare('UPDATE messages SET view_once_opened_by_json = ? WHERE id = ?').run(JSON.stringify(openedBy), msg.id);
  }
  const updated = hydrateMessage(db.prepare('SELECT * FROM messages WHERE id = ?').get(msg.id), req.user.id);
  emitToChatMembers(msg.chat_id, 'message:updated', { chatId: msg.chat_id, message: updated });
  res.json({ mediaUrl, message: updated });
});

app.post('/api/messages/:messageId/vote', requireAuth, (req, res) => {
  const msg = db.prepare("SELECT * FROM messages WHERE id = ? AND type = 'poll'").get(req.params.messageId);
  if (!msg) return res.status(404).json({ error: 'Poll not found' });
  const idx = Number(req.body?.optionIndex);
  const meta = parseJson(msg.metadata_json, {});
  if (!Array.isArray(meta.options) || idx < 0 || idx >= meta.options.length) {
    return res.status(400).json({ error: 'Invalid poll option' });
  }
  const existing = db.prepare('SELECT 1 FROM poll_votes WHERE message_id = ? AND user_id = ? AND option_index = ?').get(msg.id, req.user.id, idx);
  if (existing) {
    db.prepare('DELETE FROM poll_votes WHERE message_id = ? AND user_id = ? AND option_index = ?').run(msg.id, req.user.id, idx);
  } else {
    if (!meta.allowMultiple) {
      db.prepare('DELETE FROM poll_votes WHERE message_id = ? AND user_id = ?').run(msg.id, req.user.id);
    }
    db.prepare('INSERT INTO poll_votes (message_id, user_id, option_index, created_at) VALUES (?, ?, ?, ?)').run(msg.id, req.user.id, idx, Date.now());
  }
  const updated = hydrateMessage(db.prepare('SELECT * FROM messages WHERE id = ?').get(msg.id), req.user.id);
  emitToChatMembers(msg.chat_id, 'message:updated', { chatId: msg.chat_id, message: updated });
  res.json({ message: updated });
});

app.post('/api/messages/:messageId/rsvp', requireAuth, (req, res) => {
  const msg = db.prepare("SELECT * FROM messages WHERE id = ? AND type = 'event'").get(req.params.messageId);
  if (!msg) return res.status(404).json({ error: 'Event not found' });
  const status = req.body?.status;
  if (!['going', 'maybe', 'declined'].includes(status)) return res.status(400).json({ error: 'Invalid RSVP status' });
  db.prepare(`
    INSERT INTO event_rsvps (message_id, user_id, status, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(message_id, user_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at
  `).run(msg.id, req.user.id, status, Date.now());
  const updated = hydrateMessage(db.prepare('SELECT * FROM messages WHERE id = ?').get(msg.id), req.user.id);
  emitToChatMembers(msg.chat_id, 'message:updated', { chatId: msg.chat_id, message: updated });
  res.json({ message: updated });
});

app.get('/api/messages/:messageId/info', requireAuth, (req, res) => {
  const msg = db.prepare('SELECT * FROM messages WHERE id = ?').get(req.params.messageId);
  if (!msg) return res.status(404).json({ error: 'Message not found' });
  res.json({ message: hydrateMessage(msg, req.user.id, { includeReceipts: true }) });
});

app.get('/api/starred', requireAuth, (req, res) => {
  const rows = db.prepare(`
    SELECT m.*, c.name as chat_name, c.type as chat_type
    FROM starred_messages sm
    JOIN messages m ON m.id = sm.message_id
    JOIN chats c ON c.id = m.chat_id
    WHERE sm.user_id = ? AND m.deleted_for_everyone = 0
    ORDER BY sm.created_at DESC
  `).all(req.user.id);
  const onlineSet = getOnlineUserIds();
  res.json({
    messages: rows.map(r => {
      const msg = hydrateMessage(r, req.user.id);
      const summary = getChatSummary(r.chat_id, req.user.id, onlineSet);
      return { ...msg, chatName: summary ? summary.name : r.chat_name };
    })
  });
});

app.get('/api/search', requireAuth, (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  if (!q) return res.json({ messages: [] });
  const pattern = `%${q}%`;
  const rows = db.prepare(`
    SELECT m.* FROM messages m
    JOIN chat_members cm ON cm.chat_id = m.chat_id AND cm.user_id = ?
    WHERE m.deleted_for_everyone = 0
      AND m.type != 'system'
      AND (LOWER(m.body) LIKE ? OR LOWER(m.media_name) LIKE ?)
      AND NOT EXISTS (SELECT 1 FROM message_deletions md WHERE md.message_id = m.id AND md.user_id = ?)
    ORDER BY m.created_at DESC
    LIMIT 40
  `).all(req.user.id, pattern, pattern, req.user.id);
  const onlineSet = getOnlineUserIds();
  res.json({
    messages: rows.map(r => {
      const summary = getChatSummary(r.chat_id, req.user.id, onlineSet);
      return { ...hydrateMessage(r, req.user.id), chatName: summary ? summary.name : 'Chat' };
    })
  });
});

// ----------------- STATUS / STORIES -----------------
app.get('/api/statuses', requireAuth, (req, res) => {
  res.json(getStatusesFeed(req.user.id));
});

app.post('/api/statuses', requireAuth, (req, res) => {
  const { type = 'text', text = '', bgColor = '#0f766e', fontStyle = 'sans', mediaUrl = '', caption = '', privacy = 'contacts', privacyList = [] } = req.body || {};
  if (type === 'text' && !String(text).trim()) return res.status(400).json({ error: 'Status text cannot be empty.' });
  if (type !== 'text' && !mediaUrl) return res.status(400).json({ error: 'Media is required.' });
  const id = newId();
  const now = Date.now();
  db.prepare(`
    INSERT INTO statuses (id, user_id, type, text, bg_color, font_style, media_url, caption, privacy, privacy_list_json, created_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, req.user.id, type, String(text || '').trim(), bgColor, fontStyle, mediaUrl, String(caption || '').trim(), privacy, JSON.stringify(privacyList || []), now, now + 24 * 3600 * 1000);
  io.emit('statuses:refresh', {});
  res.status(201).json({ id, feed: getStatusesFeed(req.user.id) });
});

app.post('/api/statuses/:statusId/view', requireAuth, (req, res) => {
  const st = db.prepare('SELECT user_id FROM statuses WHERE id = ?').get(req.params.statusId);
  if (st && st.user_id !== req.user.id) {
    db.prepare('INSERT OR REPLACE INTO status_views (status_id, viewer_id, viewed_at) VALUES (?, ?, ?)').run(req.params.statusId, req.user.id, Date.now());
  }
  res.json({ ok: true });
});

app.post('/api/statuses/:statusId/like', requireAuth, (req, res) => {
  const existing = db.prepare('SELECT 1 FROM status_likes WHERE status_id = ? AND user_id = ?').get(req.params.statusId, req.user.id);
  if (existing) {
    db.prepare('DELETE FROM status_likes WHERE status_id = ? AND user_id = ?').run(req.params.statusId, req.user.id);
    return res.json({ liked: false });
  }
  db.prepare('INSERT INTO status_likes (status_id, user_id, created_at) VALUES (?, ?, ?)').run(req.params.statusId, req.user.id, Date.now());
  res.json({ liked: true });
});

app.delete('/api/statuses/:statusId', requireAuth, (req, res) => {
  db.prepare('DELETE FROM statuses WHERE id = ? AND user_id = ?').run(req.params.statusId, req.user.id);
  io.emit('statuses:refresh', {});
  res.json({ ok: true });
});

// ----------------- CALLS & STORAGE -----------------
app.get('/api/calls', requireAuth, (req, res) => {
  res.json({ calls: getCallHistory(req.user.id) });
});

app.post('/api/calls', requireAuth, (req, res) => {
  const { chatId = null, calleeId = null, type = 'voice', status = 'ended', durationSeconds = 0, callLinkCode = null } = req.body || {};
  const id = newId();
  const now = Date.now();
  db.prepare(`
    INSERT INTO calls (id, caller_id, chat_id, callee_id, type, status, call_link_code, started_at, connected_at, ended_at, duration_seconds)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, req.user.id, chatId, calleeId, type, status, callLinkCode || shortCode(10), now, status === 'ended' ? now : null, now, Number(durationSeconds) || 0);
  res.status(201).json({ id, calls: getCallHistory(req.user.id) });
});

app.post('/api/calls/link', requireAuth, (req, res) => {
  const code = shortCode(12);
  const type = req.body?.type === 'video' ? 'video' : 'voice';
  const id = newId();
  const now = Date.now();
  db.prepare(`
    INSERT INTO calls (id, caller_id, type, status, call_link_code, started_at)
    VALUES (?, ?, ?, 'link', ?, ?)
  `).run(id, req.user.id, type, code, now);
  res.json({ code, type, url: `${req.protocol}://${req.get('host')}/?call=${code}` });
});

app.delete('/api/calls', requireAuth, (req, res) => {
  db.prepare('DELETE FROM calls WHERE caller_id = ? OR callee_id = ?').run(req.user.id, req.user.id);
  res.json({ ok: true });
});

app.get('/api/storage', requireAuth, (req, res) => {
  const msgCount = db.prepare(`
    SELECT COUNT(*) as c FROM messages m
    JOIN chat_members cm ON cm.chat_id = m.chat_id AND cm.user_id = ?
  `).get(req.user.id).c;
  const mediaBytes = db.prepare(`
    SELECT COALESCE(SUM(m.media_size), 0) as s FROM messages m
    JOIN chat_members cm ON cm.chat_id = m.chat_id AND cm.user_id = ?
  `).get(req.user.id).s;
  const chatsCount = db.prepare('SELECT COUNT(*) as c FROM chat_members WHERE user_id = ?').get(req.user.id).c;
  const starredCount = db.prepare('SELECT COUNT(*) as c FROM starred_messages WHERE user_id = ?').get(req.user.id).c;
  res.json({ messages: msgCount, mediaBytes, chats: chatsCount, starred: starredCount });
});

app.get('/api/backup', requireAuth, (req, res) => {
  const chats = getUserChats(req.user.id, getOnlineUserIds());
  const data = {
    exportedAt: new Date().toISOString(),
    user: sanitizeUser(req.user, { includeSettings: true }),
    chats: chats.map(c => ({ ...c, messages: getChatMessages(c.id, req.user.id, { limit: 1000 }) }))
  };
  res.setHeader('Content-Disposition', `attachment; filename="vibe-chat-backup-${req.user.username}.json"`);
  res.json(data);
});

// SPA fallback
app.use((req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'API route not found' });
  }
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

// ----------------- SOCKET.IO REAL-TIME + WEBRTC SIGNALING -----------------
io.use((socket, next) => {
  const token = socket.handshake.auth?.token || socket.handshake.query?.token || '';
  const found = getUserByToken(token);
  if (!found) return next(new Error('Unauthorized'));
  socket.userId = found.user.id;
  socket.userDisplay = found.user.display_name;
  next();
});

io.on('connection', (socket) => {
  const uid = socket.userId;
  if (!userSockets.has(uid)) userSockets.set(uid, new Set());
  userSockets.get(uid).add(socket.id);
  db.prepare('UPDATE users SET last_seen = ? WHERE id = ?').run(Date.now(), uid);
  io.emit('presence:update', { userId: uid, online: true, lastSeen: Date.now() });

  // Typing / Recording indicator
  socket.on('typing:start', ({ chatId, mode = 'text' }) => {
    if (!chatId || !isMemberOf(chatId, uid)) return;
    emitToChatMembers(chatId, 'typing:update', { chatId, userId: uid, displayName: socket.userDisplay, isTyping: true, mode }, uid);
  });

  socket.on('typing:stop', ({ chatId }) => {
    if (!chatId || !isMemberOf(chatId, uid)) return;
    emitToChatMembers(chatId, 'typing:update', { chatId, userId: uid, isTyping: false, mode: 'text' }, uid);
  });

  // WebRTC Calling Signaling
  socket.on('call:invite', ({ callId, targetUserId, chatId, type }) => {
    const caller = sanitizeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(uid));
    const targetSockets = userSockets.get(targetUserId);
    if (targetSockets && targetSockets.size > 0) {
      emitToUser(targetUserId, 'call:incoming', { callId, fromUser: caller, chatId, type });
      socket.emit('call:ringing', { callId, targetUserId, online: true });
    } else {
      socket.emit('call:ringing', { callId, targetUserId, online: false });
    }
  });

  socket.on('call:accept', ({ callId, targetUserId }) => {
    emitToUser(targetUserId, 'call:accepted', { callId, byUserId: uid });
  });

  socket.on('call:reject', ({ callId, targetUserId, reason = 'declined' }) => {
    emitToUser(targetUserId, 'call:rejected', { callId, byUserId: uid, reason });
  });

  socket.on('call:end', ({ callId, targetUserId }) => {
    if (targetUserId) emitToUser(targetUserId, 'call:ended', { callId, byUserId: uid });
  });

  socket.on('webrtc:offer', ({ callId, targetUserId, sdp }) => {
    emitToUser(targetUserId, 'webrtc:offer', { callId, fromUserId: uid, sdp });
  });

  socket.on('webrtc:answer', ({ callId, targetUserId, sdp }) => {
    emitToUser(targetUserId, 'webrtc:answer', { callId, fromUserId: uid, sdp });
  });

  socket.on('webrtc:ice', ({ callId, targetUserId, candidate }) => {
    emitToUser(targetUserId, 'webrtc:ice', { callId, fromUserId: uid, candidate });
  });

  socket.on('disconnect', () => {
    const set = userSockets.get(uid);
    if (set) {
      set.delete(socket.id);
      if (set.size === 0) {
        userSockets.delete(uid);
        const now = Date.now();
        db.prepare('UPDATE users SET last_seen = ? WHERE id = ?').run(now, uid);
        io.emit('presence:update', { userId: uid, online: false, lastSeen: now });
      }
    }
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Vibe Chat server listening on http://localhost:${PORT}`);
});
