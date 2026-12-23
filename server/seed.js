const { db, DEFAULT_SETTINGS, hashSecret, newId, shortCode, parseJson, sanitizeUser } = require('./db');

const FORCE_SEED = process.argv.includes('--force');

function upsertUser({ id, username, phone, email, displayName, about, avatarUrl, avatarColor, role = 'user', isVerified = 0, lastSeen }) {
  const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
  if (existing && !FORCE_SEED) return existing.id;
  const userId = existing ? existing.id : (id || newId());
  const { hash, salt } = hashSecret('vibe1234');
  const now = Date.now();
  if (existing) {
    db.prepare(`
      UPDATE users SET display_name = ?, about = ?, avatar_url = ?, avatar_color = ?, role = ?, is_verified = ?, last_seen = ?, password_hash = ?, password_salt = ?
      WHERE id = ?
    `).run(displayName, about, avatarUrl, avatarColor, role, isVerified, lastSeen || now, hash, salt, userId);
  } else {
    db.prepare(`
      INSERT INTO users (id, username, phone, email, display_name, about, avatar_url, avatar_color, password_hash, password_salt, role, is_verified, last_seen, settings_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(userId, username, phone, email || '', displayName, about, avatarUrl, avatarColor, hash, salt, role, isVerified, lastSeen || now, JSON.stringify(DEFAULT_SETTINGS), now - 86400000 * 30);
  }
  return userId;
}

function seedDatabase({ force = false } = {}) {
  const userCount = db.prepare('SELECT COUNT(*) as c FROM users').get().c;
  if (userCount > 0 && !force) {
    return { seeded: false, reason: 'already_seeded' };
  }

  if (force) {
    db.exec(`
      DELETE FROM event_rsvps;
      DELETE FROM poll_votes;
      DELETE FROM message_receipts;
      DELETE FROM starred_messages;
      DELETE FROM message_reactions;
      DELETE FROM message_deletions;
      DELETE FROM messages;
      DELETE FROM chat_members;
      DELETE FROM chats;
      DELETE FROM contacts;
      DELETE FROM status_likes;
      DELETE FROM status_views;
      DELETE FROM statuses;
      DELETE FROM calls;
      DELETE FROM sessions;
      DELETE FROM users;
    `);
  }

  const now = Date.now();
  const min = 60 * 1000;
  const hr = 60 * min;
  const day = 24 * hr;

  const aaravId = upsertUser({
    id: 'user-aarav',
    username: 'aarav',
    phone: '+91 98201 44510',
    email: 'aarav@vibechat.app',
    displayName: 'Aarav Mehta',
    about: 'Building cool things & chasing good coffee',
    avatarUrl: '/assets/avatar_aarav.jpg',
    avatarColor: '#008069',
    role: 'user',
    isVerified: 1,
    lastSeen: now
  });

  const priyaId = upsertUser({
    id: 'user-priya',
    username: 'priya',
    phone: '+91 98450 22819',
    email: 'priya@vibechat.app',
    displayName: 'Priya Nair',
    about: 'Product designer · Typography & matcha',
    avatarUrl: '/assets/avatar_priya.jpg',
    avatarColor: '#0f766e',
    role: 'bot',
    isVerified: 1,
    lastSeen: now - 3 * min
  });

  const mayaId = upsertUser({
    id: 'user-maya',
    username: 'maya',
    phone: '+91 98111 77432',
    email: 'maya@vibechat.app',
    displayName: 'Maya Kapoor',
    about: 'Creative Lead @ Studio Vibe',
    avatarUrl: '/assets/avatar_maya.jpg',
    avatarColor: '#b45309',
    role: 'bot',
    isVerified: 0,
    lastSeen: now - 18 * min
  });

  const kabirId = upsertUser({
    id: 'user-kabir',
    username: 'kabir',
    phone: '+91 99002 61544',
    email: 'kabir@vibechat.app',
    displayName: 'Kabir Sharma',
    about: 'Outdoors, film cameras & mountain air',
    avatarUrl: '/assets/avatar_kabir.jpg',
    avatarColor: '#1d4ed8',
    role: 'bot',
    isVerified: 0,
    lastSeen: now - 2 * hr
  });

  const rohanId = upsertUser({
    id: 'user-rohan',
    username: 'rohan',
    phone: '+91 97412 33908',
    email: 'rohan@vibechat.app',
    displayName: 'Rohan Verma',
    about: 'Vinyl collector · 5K mornings',
    avatarUrl: '/assets/avatar_rohan.jpg',
    avatarColor: '#4338ca',
    role: 'bot',
    isVerified: 0,
    lastSeen: now - 42 * min
  });

  // Add contacts mutually
  const insertContact = db.prepare(`
    INSERT OR IGNORE INTO contacts (owner_id, contact_id, saved_name, is_blocked, is_favorite, created_at)
    VALUES (?, ?, ?, 0, ?, ?)
  `);
  const allUsers = [
    { id: aaravId, name: 'Aarav Mehta' },
    { id: priyaId, name: 'Priya Nair' },
    { id: mayaId, name: 'Maya Kapoor' },
    { id: kabirId, name: 'Kabir Sharma' },
    { id: rohanId, name: 'Rohan Verma' }
  ];
  for (const u of allUsers) {
    for (const v of allUsers) {
      if (u.id === v.id) continue;
      const fav = (u.id === aaravId && (v.id === priyaId || v.id === mayaId)) ? 1 : 0;
      insertContact.run(u.id, v.id, v.name, fav, now - 15 * day);
    }
  }

  const insertChat = db.prepare(`
    INSERT INTO chats (id, type, name, description, avatar_url, avatar_color, invite_code, disappearing_seconds, only_admins_send, only_admins_edit, is_announcement, community_id, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertMember = db.prepare(`
    INSERT INTO chat_members (chat_id, user_id, role, joined_at, last_read_ts, pinned_at, is_favorite)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const insertMsg = db.prepare(`
    INSERT INTO messages (id, chat_id, sender_id, type, body, media_url, media_name, media_size, media_mime, media_duration, metadata_json, reply_to_id, is_forwarded, view_once, is_pinned, pinned_by, pinned_at, edited_at, deleted_for_everyone, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertReceipt = db.prepare(`
    INSERT OR IGNORE INTO message_receipts (message_id, user_id, delivered_at, read_at)
    VALUES (?, ?, ?, ?)
  `);

  function addMsg(opts) {
    const id = opts.id || newId();
    insertMsg.run(
      id,
      opts.chatId,
      opts.senderId,
      opts.type || 'text',
      opts.body || '',
      opts.mediaUrl || '',
      opts.mediaName || '',
      opts.mediaSize || 0,
      opts.mediaMime || '',
      opts.mediaDuration || 0,
      JSON.stringify(opts.metadata || {}),
      opts.replyToId || null,
      opts.isForwarded ? 1 : 0,
      opts.viewOnce ? 1 : 0,
      opts.isPinned ? 1 : 0,
      opts.isPinned ? opts.senderId : null,
      opts.isPinned ? opts.createdAt : null,
      opts.editedAt || null,
      0,
      opts.expiresAt || null,
      opts.createdAt
    );
    if (opts.receipts) {
      for (const r of opts.receipts) {
        insertReceipt.run(id, r.userId, r.deliveredAt || opts.createdAt + 2000, r.readAt || null);
      }
    }
    return id;
  }

  // 1. Self Chat (Message Yourself / Saved Notes)
  const selfChatId = 'chat-self-aarav';
  insertChat.run(selfChatId, 'self', 'Aarav Mehta (You)', 'Message yourself — notes, links & files', aaravId === 'user-aarav' ? '/assets/avatar_aarav.jpg' : '', '#008069', null, 0, 0, 0, 0, null, aaravId, now - 10 * day, now - 1 * day);
  insertMember.run(selfChatId, aaravId, 'owner', now - 10 * day, now - 1 * day, null, 0);
  addMsg({
    chatId: selfChatId,
    senderId: aaravId,
    body: '*Weekend checklist*\n• Pick up roasted espresso beans\n• Back up Goa trip photos\n• Finalize _Vibe Chat_ release notes',
    createdAt: now - 1 * day - 2 * hr
  });
  addMsg({
    chatId: selfChatId,
    senderId: aaravId,
    type: 'location',
    body: 'Third Wave Coffee — Indiranagar',
    metadata: { lat: 12.9716, lng: 77.6412, label: 'Third Wave Coffee, 12th Main', address: 'Indiranagar, Bengaluru' },
    createdAt: now - 1 * day
  });

  // 2. Direct Chat: Aarav <-> Priya (Pinned, Favorite, rich media + voice note)
  const chatPriya = 'chat-dm-aarav-priya';
  insertChat.run(chatPriya, 'direct', '', '', '', '#0f766e', null, 0, 0, 0, 0, null, aaravId, now - 14 * day, now - 6 * min);
  insertMember.run(chatPriya, aaravId, 'member', now - 14 * day, now - 40 * min, now - 2 * day, 1);
  insertMember.run(chatPriya, priyaId, 'member', now - 14 * day, now - 6 * min, null, 1);

  const pMsg1 = addMsg({
    chatId: chatPriya,
    senderId: priyaId,
    body: 'Morning! Just landed at the sunlit corner table. The light in here is *so* good today ☕',
    createdAt: now - 3 * hr,
    receipts: [{ userId: aaravId, deliveredAt: now - 3 * hr + 1000, readAt: now - 2 * hr }]
  });
  const pMsg2 = addMsg({
    chatId: chatPriya,
    senderId: priyaId,
    type: 'image',
    body: 'Sketching the new navigation rail & message bubbles!',
    mediaUrl: '/assets/status_coffee.jpg',
    mediaName: 'morning-sketchbook.jpg',
    mediaSize: 756000,
    mediaMime: 'image/jpeg',
    createdAt: now - 2 * hr - 58 * min,
    receipts: [{ userId: aaravId, deliveredAt: now - 2 * hr - 58 * min + 1000, readAt: now - 2 * hr }]
  });
  const pMsg3 = addMsg({
    chatId: chatPriya,
    senderId: aaravId,
    body: 'Whoa that shot looks straight out of a magazine! The emerald + warm sand palette is clicking really well.',
    replyToId: pMsg2,
    createdAt: now - 2 * hr - 30 * min,
    receipts: [{ userId: priyaId, deliveredAt: now - 2 * hr - 30 * min + 1200, readAt: now - 2 * hr - 25 * min }]
  });
  db.prepare('INSERT INTO message_reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)').run(pMsg2, aaravId, '❤️', now - 2 * hr - 29 * min);
  db.prepare('INSERT INTO message_reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)').run(pMsg3, priyaId, '🙏', now - 2 * hr - 24 * min);
  db.prepare('INSERT INTO starred_messages (user_id, message_id, created_at) VALUES (?, ?, ?)').run(aaravId, pMsg2, now - 2 * hr);

  addMsg({
    chatId: chatPriya,
    senderId: priyaId,
    type: 'audio',
    body: 'Voice note',
    mediaDuration: 18,
    metadata: { simulated: true, waveform: [18, 34, 62, 48, 80, 92, 70, 56, 40, 68, 88, 76, 44, 30, 58, 82, 64, 36, 26, 45, 72, 54, 38, 22, 16, 42, 66, 48, 28, 18] },
    createdAt: now - 1 * hr - 15 * min,
    receipts: [{ userId: aaravId, deliveredAt: now - 1 * hr - 15 * min + 1000, readAt: now - 1 * hr }]
  });
  addMsg({
    chatId: chatPriya,
    senderId: aaravId,
    body: 'Checking out https://vibechat.app/design-tokens — pushed the updated CSS variables too!',
    createdAt: now - 45 * min,
    receipts: [{ userId: priyaId, deliveredAt: now - 45 * min + 800, readAt: now - 40 * min }]
  });
  addMsg({
    chatId: chatPriya,
    senderId: priyaId,
    body: 'Just reviewed your dark mode contrast — super clean! Let me know when you want to hop on a quick call.',
    createdAt: now - 6 * min,
    receipts: [{ userId: aaravId, deliveredAt: now - 6 * min + 1000, readAt: null }]
  });

  // 3. Direct Chat: Aarav <-> Maya
  const chatMaya = 'chat-dm-aarav-maya';
  insertChat.run(chatMaya, 'direct', '', '', '', '#b45309', null, 0, 0, 0, 0, null, aaravId, now - 12 * day, now - 35 * min);
  insertMember.run(chatMaya, aaravId, 'member', now - 12 * day, now - 30 * min, null, 1);
  insertMember.run(chatMaya, mayaId, 'member', now - 12 * day, now - 35 * min, null, 0);

  addMsg({
    chatId: chatMaya,
    senderId: mayaId,
    body: 'Hey! Sharing Kabir’s contact in case you still need his raw hike photos for the launch deck.',
    createdAt: now - 5 * hr,
    receipts: [{ userId: aaravId, deliveredAt: now - 5 * hr + 1000, readAt: now - 4 * hr }]
  });
  addMsg({
    chatId: chatMaya,
    senderId: mayaId,
    type: 'contact',
    body: 'Kabir Sharma',
    metadata: { userId: kabirId, displayName: 'Kabir Sharma', phone: '+91 99002 61544', about: 'Outdoors, film cameras & mountain air', avatarUrl: '/assets/avatar_kabir.jpg' },
    createdAt: now - 4 * hr - 59 * min,
    receipts: [{ userId: aaravId, deliveredAt: now - 4 * hr - 59 * min + 1000, readAt: now - 4 * hr }]
  });
  addMsg({
    chatId: chatMaya,
    senderId: aaravId,
    body: 'Got it! Also bumped the SQLite schema with `poll_votes` and `event_rsvps`. Ready for QA.',
    editedAt: now - 40 * min,
    createdAt: now - 42 * min,
    receipts: [{ userId: mayaId, deliveredAt: now - 42 * min + 1000, readAt: now - 38 * min }]
  });
  addMsg({
    chatId: chatMaya,
    senderId: mayaId,
    body: 'Perfect, I dropped the review invite inside *Studio Vibe*!',
    createdAt: now - 35 * min,
    receipts: [{ userId: aaravId, deliveredAt: now - 35 * min + 1000, readAt: now - 30 * min }]
  });

  // 4. Direct Chat: Aarav <-> Kabir (Disappearing messages enabled: 7 days)
  const chatKabir = 'chat-dm-aarav-kabir';
  insertChat.run(chatKabir, 'direct', '', '', '', '#1d4ed8', null, 7 * 86400, 0, 0, 0, null, aaravId, now - 9 * day, now - 2 * hr);
  insertMember.run(chatKabir, aaravId, 'member', now - 9 * day, now - 1 * hr, null, 0);
  insertMember.run(chatKabir, kabirId, 'member', now - 9 * day, now - 2 * hr, null, 0);

  addMsg({
    chatId: chatKabir,
    senderId: kabirId,
    type: 'system',
    body: 'Kabir turned on disappearing messages. New messages will disappear after 7 days.',
    createdAt: now - 3 * day
  });
  const kImg = addMsg({
    chatId: chatKabir,
    senderId: kabirId,
    type: 'image',
    body: 'Sunrise trail from Triund ridge last week. Zero filters!',
    mediaUrl: '/assets/media_mountains.jpg',
    mediaName: 'triund-sunrise.jpg',
    mediaSize: 812000,
    mediaMime: 'image/jpeg',
    expiresAt: now + 6 * day,
    createdAt: now - 1 * day + 2 * hr,
    receipts: [{ userId: aaravId, deliveredAt: now - 1 * day + 2 * hr + 1000, readAt: now - 1 * day + 3 * hr }]
  });
  db.prepare('INSERT INTO message_reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)').run(kImg, aaravId, '😮', now - 1 * day + 3 * hr);
  addMsg({
    chatId: chatKabir,
    senderId: aaravId,
    body: 'Unreal view!! Definitely doing this trek next month.',
    expiresAt: now + 6 * day,
    createdAt: now - 2 * hr,
    receipts: [{ userId: kabirId, deliveredAt: now - 2 * hr + 1500, readAt: null }]
  });

  // 5. Direct Chat: Aarav <-> Rohan (Unread)
  const chatRohan = 'chat-dm-aarav-rohan';
  insertChat.run(chatRohan, 'direct', '', '', '', '#4338ca', null, 0, 0, 0, 0, null, aaravId, now - 8 * day, now - 19 * min);
  insertMember.run(chatRohan, aaravId, 'member', now - 8 * day, now - 1 * day, null, 0);
  insertMember.run(chatRohan, rohanId, 'member', now - 8 * day, now - 19 * min, null, 0);

  addMsg({
    chatId: chatRohan,
    senderId: rohanId,
    body: 'Just picked up a fresh vinyl pressing — Khruangbin live at Sydney Opera House 🎶',
    createdAt: now - 22 * min,
    receipts: [{ userId: aaravId, deliveredAt: now - 22 * min + 1000, readAt: null }]
  });
  addMsg({
    chatId: chatRohan,
    senderId: rohanId,
    body: 'Swing by Saturday evening if you’re free!',
    createdAt: now - 19 * min,
    receipts: [{ userId: aaravId, deliveredAt: now - 19 * min + 1000, readAt: null }]
  });

  // 6. Group Chat: Studio Vibe
  const chatGroup = 'chat-group-studio-vibe';
  insertChat.run(
    chatGroup,
    'group',
    'Studio Vibe',
    'Product craft, weekly design critiques, release updates & coffee runs.',
    '/assets/group_design.jpg',
    '#008069',
    shortCode(12),
    0, 0, 0, 0, null,
    aaravId,
    now - 20 * day,
    now - 12 * min
  );
  insertMember.run(chatGroup, aaravId, 'owner', now - 20 * day, now - 55 * min, now - 1 * day, 1);
  insertMember.run(chatGroup, priyaId, 'admin', now - 20 * day, now - 15 * min, null, 0);
  insertMember.run(chatGroup, mayaId, 'member', now - 19 * day, now - 12 * min, null, 0);
  insertMember.run(chatGroup, kabirId, 'member', now - 18 * day, now - 40 * min, null, 0);

  addMsg({
    chatId: chatGroup,
    senderId: aaravId,
    type: 'system',
    body: 'Aarav Mehta created group "Studio Vibe"',
    createdAt: now - 20 * day
  });
  addMsg({
    chatId: chatGroup,
    senderId: aaravId,
    body: 'Welcome everyone! Drop screenshots, quick polls, and ship notes here. Let’s keep the signal high and the vibes warm.',
    isPinned: true,
    createdAt: now - 14 * day,
    receipts: [
      { userId: priyaId, deliveredAt: now - 14 * day + 2000, readAt: now - 14 * day + 6000 },
      { userId: mayaId, deliveredAt: now - 14 * day + 3000, readAt: now - 14 * day + 8000 },
      { userId: kabirId, deliveredAt: now - 14 * day + 4000, readAt: now - 14 * day + 12000 }
    ]
  });
  const pollMsgId = addMsg({
    chatId: chatGroup,
    senderId: priyaId,
    type: 'poll',
    body: 'Where should we host Friday’s design sync?',
    metadata: {
      question: 'Where should we host Friday’s design sync?',
      options: ['Rooftop Cafe (12th Main)', 'Studio Lounge Room B', 'Remote on Vibe Call'],
      allowMultiple: false
    },
    createdAt: now - 4 * hr,
    receipts: [
      { userId: aaravId, deliveredAt: now - 4 * hr + 1000, readAt: now - 3 * hr },
      { userId: mayaId, deliveredAt: now - 4 * hr + 1000, readAt: now - 3 * hr },
      { userId: kabirId, deliveredAt: now - 4 * hr + 1000, readAt: now - 3 * hr }
    ]
  });
  const insVote = db.prepare('INSERT INTO poll_votes (message_id, user_id, option_index, created_at) VALUES (?, ?, ?, ?)');
  insVote.run(pollMsgId, priyaId, 0, now - 3 * hr - 30 * min);
  insVote.run(pollMsgId, mayaId, 0, now - 3 * hr - 15 * min);
  insVote.run(pollMsgId, kabirId, 2, now - 2 * hr - 45 * min);

  const eventMsgId = addMsg({
    chatId: chatGroup,
    senderId: mayaId,
    type: 'event',
    body: 'Vibe Chat v2 Design Review',
    metadata: {
      title: 'Vibe Chat v2 Design Review',
      dateTime: new Date(now + 2 * day).toISOString().slice(0, 16),
      location: 'Studio Lounge + Vibe Video Link',
      description: 'Walk through messaging polish, WebRTC calls, status stories, and dark mode tokens.'
    },
    createdAt: now - 1 * hr - 30 * min,
    receipts: [
      { userId: aaravId, deliveredAt: now - 1 * hr - 30 * min + 1000, readAt: now - 1 * hr },
      { userId: priyaId, deliveredAt: now - 1 * hr - 30 * min + 1000, readAt: now - 1 * hr }
    ]
  });
  const insRsvp = db.prepare('INSERT INTO event_rsvps (message_id, user_id, status, updated_at) VALUES (?, ?, ?, ?)');
  insRsvp.run(eventMsgId, mayaId, 'going', now - 1 * hr - 20 * min);
  insRsvp.run(eventMsgId, priyaId, 'going', now - 50 * min);
  insRsvp.run(eventMsgId, kabirId, 'maybe', now - 40 * min);

  addMsg({
    chatId: chatGroup,
    senderId: mayaId,
    body: 'Quick reminder to RSVP above before Thursday evening!',
    createdAt: now - 12 * min,
    receipts: [{ userId: aaravId, deliveredAt: now - 12 * min + 1000, readAt: null }]
  });

  // 7. Community: Weekend Trekkers
  const commId = 'comm-weekend-trekkers';
  insertChat.run(commId, 'community', 'Weekend Trekkers', 'Trail plans, carpool coordination, gear tips & sunrise photos.', '/assets/media_mountains.jpg', '#15803d', shortCode(12), 0, 0, 0, 0, null, kabirId, now - 30 * day, now - 6 * hr);
  insertMember.run(commId, kabirId, 'owner', now - 30 * day, now, null, 0);
  insertMember.run(commId, aaravId, 'member', now - 25 * day, now, null, 0);
  insertMember.run(commId, rohanId, 'member', now - 22 * day, now, null, 0);

  const commAnn = 'chat-comm-announce';
  insertChat.run(commAnn, 'group', 'Announcements', 'Community-wide updates from Weekend Trekkers admins.', '/assets/media_mountains.jpg', '#15803d', shortCode(12), 0, 1, 1, 1, commId, kabirId, now - 30 * day, now - 6 * hr);
  insertMember.run(commAnn, kabirId, 'owner', now - 30 * day, now, null, 0);
  insertMember.run(commAnn, aaravId, 'member', now - 25 * day, now - 1 * hr, null, 0);
  insertMember.run(commAnn, rohanId, 'member', now - 22 * day, now - 1 * day, null, 0);
  addMsg({
    chatId: commAnn,
    senderId: kabirId,
    body: 'January trail calendar is out! We’re kicking off with *Kudremukh* on the 16th — packing list pinned shortly.',
    createdAt: now - 6 * hr
  });

  const commSub = 'chat-comm-bir';
  insertChat.run(commSub, 'group', 'Bir Billing Trip', 'Paragliding, homestays & bonfire playlist.', '/assets/status_sunset.jpg', '#0369a1', shortCode(12), 0, 0, 0, 0, commId, aaravId, now - 15 * day, now - 2 * day);
  insertMember.run(commSub, aaravId, 'owner', now - 15 * day, now - 2 * day, null, 0);
  insertMember.run(commSub, kabirId, 'admin', now - 15 * day, now - 2 * day, null, 0);
  insertMember.run(commSub, rohanId, 'member', now - 14 * day, now - 2 * day, null, 0);
  addMsg({
    chatId: commSub,
    senderId: rohanId,
    body: 'Booked the hillside cabins near the landing site! Four beds left.',
    createdAt: now - 2 * day
  });

  // 8. Channels (Broadcasts)
  const chanMusic = 'chan-indie-music';
  insertChat.run(chanMusic, 'channel', 'Indie Music Radar', 'Weekly discoveries in indie soul, dream pop, lo-fi beats & vinyl finds.', '/assets/group_music.jpg', '#0f766e', shortCode(12), 0, 1, 1, 0, null, rohanId, now - 40 * day, now - 3 * hr);
  insertMember.run(chanMusic, rohanId, 'owner', now - 40 * day, now, null, 0);
  insertMember.run(chanMusic, aaravId, 'follower', now - 12 * day, now - 1 * day, null, 0);
  insertMember.run(chanMusic, priyaId, 'follower', now - 10 * day, now - 1 * day, null, 0);
  const cm1 = addMsg({
    chatId: chanMusic,
    senderId: rohanId,
    type: 'image',
    body: '*Spin of the Week*: Late-afternoon analog grooves to code or sketch to. What are you listening to right now?',
    mediaUrl: '/assets/group_music.jpg',
    mediaName: 'vinyl-radar.jpg',
    mediaSize: 642000,
    mediaMime: 'image/jpeg',
    createdAt: now - 3 * hr
  });
  db.prepare('INSERT INTO message_reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)').run(cm1, aaravId, '🔥', now - 2 * hr);
  db.prepare('INSERT INTO message_reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)').run(cm1, priyaId, '❤️', now - 2 * hr + 5000);

  const chanDesign = 'chan-vibe-design';
  insertChat.run(chanDesign, 'channel', 'Vibe Design Drops', 'Minimal interfaces, typography notes, color pairings & motion studies.', '/assets/group_design.jpg', '#008069', shortCode(12), 0, 1, 1, 0, null, priyaId, now - 35 * day, now - 1 * day);
  insertMember.run(chanDesign, priyaId, 'owner', now - 35 * day, now, null, 0);
  insertMember.run(chanDesign, mayaId, 'follower', now - 20 * day, now, null, 0);
  addMsg({
    chatId: chanDesign,
    senderId: priyaId,
    body: 'Tip #14: Swap harsh pure black (`#000`) dark mode surfaces for deep blue-slate (`#0b141a` / `#111b21`) — your readers’ eyes will thank you.',
    createdAt: now - 1 * day
  });

  // 9. Statuses (24h stories)
  const insertStatus = db.prepare(`
    INSERT INTO statuses (id, user_id, type, text, bg_color, font_style, media_url, caption, privacy, privacy_list_json, created_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'contacts', '[]', ?, ?)
  `);
  insertStatus.run('status-priya-1', priyaId, 'image', '', '#0f766e', 'sans', '/assets/status_coffee.jpg', 'Morning latte & UI sketches before standup', now - 2 * hr, now + 22 * hr);
  insertStatus.run('status-kabir-1', kabirId, 'image', '', '#b45309', 'sans', '/assets/status_sunset.jpg', 'Golden hour cliffs never get old', now - 5 * hr, now + 19 * hr);
  insertStatus.run('status-maya-1', mayaId, 'text', 'Shipping Vibe Chat v2 tonight — cannot wait for everyone to try the new voice notes & polls!', '#0d5f4e', 'serif', '', '', now - 4 * hr, now + 20 * hr);
  insertStatus.run('status-rohan-1', rohanId, 'text', 'Drop your top 3 late-night driving tracks in my DMs', '#9a3412', 'display', '', '', now - 7 * hr, now + 17 * hr);

  // Mark one status viewed so "Viewed Updates" section shows up immediately
  db.prepare('INSERT INTO status_views (status_id, viewer_id, viewed_at) VALUES (?, ?, ?)').run('status-rohan-1', aaravId, now - 6 * hr);

  // 10. Call History
  const insertCall = db.prepare(`
    INSERT INTO calls (id, caller_id, chat_id, callee_id, type, status, call_link_code, started_at, connected_at, ended_at, duration_seconds)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertCall.run('call-1', mayaId, chatMaya, aaravId, 'video', 'missed', null, now - 2 * hr, null, now - 2 * hr + 28000, 0);
  insertCall.run('call-2', aaravId, chatPriya, priyaId, 'voice', 'ended', null, now - 1 * day, now - 1 * day + 6000, now - 1 * day + 528000, 522);
  insertCall.run('call-3', kabirId, chatKabir, aaravId, 'video', 'ended', null, now - 2 * day, now - 2 * day + 5000, now - 2 * day + 860000, 855);
  insertCall.run('call-4', aaravId, chatGroup, null, 'voice', 'ended', shortCode(10), now - 3 * day, now - 3 * day + 4000, now - 3 * day + 1332000, 1328);

  return { seeded: true };
}

if (require.main === module) {
  const res = seedDatabase({ force: FORCE_SEED });
  console.log('Seed result:', res);
}

module.exports = { seedDatabase };
