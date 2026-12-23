const { db, parseJson, sanitizeUser, pruneExpiredMessages, pruneExpiredStatuses } = require('./db');

function hydrateMessage(row, viewerId, { includeReceipts = false } = {}) {
  if (!row) return null;
  const sender = db.prepare('SELECT id, username, phone, display_name, about, avatar_url, avatar_color, role, is_verified, last_seen, created_at FROM users WHERE id = ?').get(row.sender_id);
  const metadata = parseJson(row.metadata_json, {});
  const openedBy = parseJson(row.view_once_opened_by_json, []);
  const deletedForEveryone = Boolean(row.deleted_for_everyone);

  const reactionsRows = db.prepare(`
    SELECT mr.emoji, mr.user_id, mr.created_at, u.display_name, u.avatar_url
    FROM message_reactions mr
    JOIN users u ON u.id = mr.user_id
    WHERE mr.message_id = ?
    ORDER BY mr.created_at ASC
  `).all(row.id);

  const reactions = reactionsRows.map(r => ({
    emoji: r.emoji,
    userId: r.user_id,
    displayName: r.display_name,
    avatarUrl: r.avatar_url || ''
  }));

  const starred = viewerId
    ? Boolean(db.prepare('SELECT 1 FROM starred_messages WHERE user_id = ? AND message_id = ?').get(viewerId, row.id))
    : false;

  let replyTo = null;
  if (row.reply_to_id) {
    const ref = db.prepare(`
      SELECT m.id, m.sender_id, m.type, m.body, m.media_url, m.media_name, m.deleted_for_everyone, u.display_name
      FROM messages m
      JOIN users u ON u.id = m.sender_id
      WHERE m.id = ?
    `).get(row.reply_to_id);
    if (ref) {
      replyTo = {
        id: ref.id,
        senderId: ref.sender_id,
        senderName: ref.display_name,
        type: ref.type,
        body: ref.deleted_for_everyone ? 'This message was deleted' : ref.body,
        mediaUrl: ref.deleted_for_everyone ? '' : ref.media_url,
        mediaName: ref.media_name || ''
      };
    }
  }

  let pollData = null;
  if (row.type === 'poll' && !deletedForEveryone) {
    const votes = db.prepare(`
      SELECT pv.option_index, pv.user_id, u.display_name, u.avatar_url
      FROM poll_votes pv
      JOIN users u ON u.id = pv.user_id
      WHERE pv.message_id = ?
    `).all(row.id);
    const options = Array.isArray(metadata.options) ? metadata.options : [];
    pollData = {
      question: metadata.question || row.body,
      allowMultiple: Boolean(metadata.allowMultiple),
      totalVoters: new Set(votes.map(v => v.user_id)).size,
      options: options.map((label, idx) => {
        const voters = votes.filter(v => v.option_index === idx).map(v => ({
          userId: v.user_id,
          displayName: v.display_name,
          avatarUrl: v.avatar_url || ''
        }));
        return {
          index: idx,
          label,
          votes: voters.length,
          voters,
          votedByMe: viewerId ? voters.some(v => v.userId === viewerId) : false
        };
      })
    };
  }

  let eventData = null;
  if (row.type === 'event' && !deletedForEveryone) {
    const rsvps = db.prepare(`
      SELECT er.status, er.user_id, u.display_name, u.avatar_url
      FROM event_rsvps er
      JOIN users u ON u.id = er.user_id
      WHERE er.message_id = ?
    `).all(row.id);
    const myRsvp = viewerId ? (rsvps.find(r => r.user_id === viewerId)?.status || null) : null;
    eventData = {
      title: metadata.title || row.body,
      dateTime: metadata.dateTime || '',
      location: metadata.location || '',
      description: metadata.description || '',
      myRsvp,
      going: rsvps.filter(r => r.status === 'going').map(r => ({ userId: r.user_id, displayName: r.display_name })),
      maybe: rsvps.filter(r => r.status === 'maybe').map(r => ({ userId: r.user_id, displayName: r.display_name })),
      declined: rsvps.filter(r => r.status === 'declined').map(r => ({ userId: r.user_id, displayName: r.display_name }))
    };
  }

  // Delivery & read status for outgoing messages
  const receiptsRows = db.prepare(`
    SELECT mr.user_id, mr.delivered_at, mr.read_at, u.display_name, u.avatar_url
    FROM message_receipts mr
    JOIN users u ON u.id = mr.user_id
    WHERE mr.message_id = ?
  `).all(row.id);

  let status = 'sent';
  const nonSenderReceipts = receiptsRows.filter(r => r.user_id !== row.sender_id);
  if (nonSenderReceipts.length > 0) {
    if (nonSenderReceipts.every(r => r.read_at)) {
      status = 'read';
    } else if (nonSenderReceipts.some(r => r.delivered_at)) {
      status = 'delivered';
    }
  }

  const isViewOnce = Boolean(row.view_once);
  const viewOnceOpenedByMe = isViewOnce && viewerId && openedBy.includes(viewerId);
  const shouldRedactMedia = deletedForEveryone || (isViewOnce && row.sender_id !== viewerId && viewOnceOpenedByMe);

  const out = {
    id: row.id,
    chatId: row.chat_id,
    senderId: row.sender_id,
    sender: sender ? sanitizeUser(sender) : null,
    type: deletedForEveryone ? 'text' : row.type,
    body: deletedForEveryone ? 'This message was deleted' : row.body,
    mediaUrl: shouldRedactMedia ? '' : (row.media_url || ''),
    mediaName: shouldRedactMedia ? '' : (row.media_name || ''),
    mediaSize: row.media_size || 0,
    mediaMime: row.media_mime || '',
    mediaDuration: row.media_duration || 0,
    metadata: deletedForEveryone ? {} : metadata,
    replyTo,
    isForwarded: Boolean(row.is_forwarded),
    viewOnce: isViewOnce,
    viewOnceOpened: viewOnceOpenedByMe || (isViewOnce && openedBy.length > 0 && row.sender_id === viewerId),
    isPinned: Boolean(row.is_pinned),
    pinnedAt: row.pinned_at || null,
    editedAt: row.edited_at || null,
    deletedForEveryone,
    expiresAt: row.expires_at || null,
    createdAt: row.created_at,
    reactions,
    starred,
    status,
    poll: pollData,
    event: eventData
  };

  if (includeReceipts) {
    out.receipts = nonSenderReceipts.map(r => ({
      userId: r.user_id,
      displayName: r.display_name,
      avatarUrl: r.avatar_url || '',
      deliveredAt: r.delivered_at || null,
      readAt: r.read_at || null
    }));
  }

  return out;
}

function getChatSummary(chatId, viewerId, onlineUserIds = new Set()) {
  const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(chatId);
  if (!chat) return null;
  const member = db.prepare('SELECT * FROM chat_members WHERE chat_id = ? AND user_id = ?').get(chatId, viewerId);

  const membersRows = db.prepare(`
    SELECT cm.user_id, cm.role, cm.joined_at, u.username, u.phone, u.display_name, u.about, u.avatar_url, u.avatar_color, u.role as user_role, u.is_verified, u.last_seen, u.created_at
    FROM chat_members cm
    JOIN users u ON u.id = cm.user_id
    WHERE cm.chat_id = ?
    ORDER BY CASE cm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, u.display_name ASC
  `).all(chatId);

  const members = membersRows.map(m => ({
    ...sanitizeUser({
      id: m.user_id,
      username: m.username,
      phone: m.phone,
      display_name: m.display_name,
      about: m.about,
      avatar_url: m.avatar_url,
      avatar_color: m.avatar_color,
      role: m.user_role,
      is_verified: m.is_verified,
      last_seen: m.last_seen,
      created_at: m.created_at
    }),
    chatRole: m.role,
    joinedAt: m.joined_at,
    online: onlineUserIds.has(m.user_id) || m.user_role === 'bot'
  }));

  let displayName = chat.name;
  let avatarUrl = chat.avatar_url || '';
  let avatarColor = chat.avatar_color || '#008069';
  let peer = null;
  let online = false;
  let isBlocked = false;

  if (chat.type === 'direct') {
    const other = members.find(m => m.id !== viewerId) || members[0];
    if (other) {
      peer = other;
      const contactRow = db.prepare('SELECT saved_name, is_blocked FROM contacts WHERE owner_id = ? AND contact_id = ?').get(viewerId, other.id);
      displayName = (contactRow && contactRow.saved_name) ? contactRow.saved_name : other.displayName;
      avatarUrl = other.avatarUrl;
      avatarColor = other.avatarColor;
      online = other.online;
      isBlocked = Boolean(contactRow?.is_blocked);
    }
  } else if (chat.type === 'self') {
    const me = members[0];
    displayName = `${me ? me.displayName : 'Me'} (You)`;
    avatarUrl = me ? me.avatarUrl : '';
    online = true;
  }

  const clearedBefore = member ? (member.cleared_before_ts || 0) : 0;
  const lastMsgRow = db.prepare(`
    SELECT m.* FROM messages m
    WHERE m.chat_id = ?
      AND m.created_at > ?
      AND NOT EXISTS (SELECT 1 FROM message_deletions md WHERE md.message_id = m.id AND md.user_id = ?)
    ORDER BY m.created_at DESC
    LIMIT 1
  `).get(chatId, clearedBefore, viewerId);

  const lastMessage = lastMsgRow ? hydrateMessage(lastMsgRow, viewerId) : null;

  let unreadCount = 0;
  if (member && chat.type !== 'self') {
    const lastReadTs = member.last_read_ts || 0;
    const row = db.prepare(`
      SELECT COUNT(*) as c FROM messages m
      WHERE m.chat_id = ?
        AND m.sender_id != ?
        AND m.type != 'system'
        AND m.created_at > ?
        AND m.created_at > ?
        AND NOT EXISTS (SELECT 1 FROM message_deletions md WHERE md.message_id = m.id AND md.user_id = ?)
    `).get(chatId, viewerId, lastReadTs, clearedBefore, viewerId);
    unreadCount = row ? row.c : 0;
    if (unreadCount === 0 && member.marked_unread) unreadCount = 1;
  }

  const pinnedMessagesCount = db.prepare(`
    SELECT COUNT(*) as c FROM messages WHERE chat_id = ? AND is_pinned = 1 AND deleted_for_everyone = 0
  `).get(chatId).c;

  let subgroups = [];
  if (chat.type === 'community') {
    subgroups = db.prepare(`
      SELECT id, name, description, avatar_url, is_announcement, updated_at FROM chats WHERE community_id = ? ORDER BY is_announcement DESC, created_at ASC
    `).all(chat.id).map(sg => ({
      id: sg.id,
      name: sg.name,
      description: sg.description,
      avatarUrl: sg.avatar_url || '',
      isAnnouncement: Boolean(sg.is_announcement),
      updatedAt: sg.updated_at,
      memberCount: db.prepare('SELECT COUNT(*) as c FROM chat_members WHERE chat_id = ?').get(sg.id).c
    }));
  }

  return {
    id: chat.id,
    type: chat.type,
    name: displayName,
    rawName: chat.name,
    description: chat.description || '',
    avatarUrl,
    avatarColor,
    inviteCode: chat.invite_code || '',
    disappearingSeconds: chat.disappearing_seconds || 0,
    onlyAdminsSend: Boolean(chat.only_admins_send),
    onlyAdminsEdit: Boolean(chat.only_admins_edit),
    isAnnouncement: Boolean(chat.is_announcement),
    communityId: chat.community_id || null,
    createdBy: chat.created_by || null,
    createdAt: chat.created_at,
    updatedAt: lastMessage ? lastMessage.createdAt : chat.updated_at,
    isMember: Boolean(member),
    myRole: member ? member.role : null,
    pinnedAt: member ? (member.pinned_at || null) : null,
    mutedUntil: member ? (member.muted_until || 0) : 0,
    archived: member ? Boolean(member.archived) : false,
    locked: member ? Boolean(member.locked) : false,
    markedUnread: member ? Boolean(member.marked_unread) : false,
    isFavorite: member ? Boolean(member.is_favorite) : false,
    draft: member ? (member.draft || '') : '',
    lastReadTs: member ? (member.last_read_ts || 0) : 0,
    unreadCount,
    pinnedMessagesCount,
    peer,
    online,
    isBlocked,
    members,
    memberCount: members.length,
    subgroups,
    lastMessage
  };
}

function getUserChats(viewerId, onlineUserIds = new Set()) {
  pruneExpiredMessages();
  const rows = db.prepare(`
    SELECT cm.chat_id, c.type FROM chat_members cm
    JOIN chats c ON c.id = cm.chat_id
    WHERE cm.user_id = ?
      AND c.type IN ('direct', 'group', 'self')
  `).all(viewerId);
  const chats = rows
    .map(r => getChatSummary(r.chat_id, viewerId, onlineUserIds))
    .filter(Boolean);
  chats.sort((a, b) => {
    const aPin = a.pinnedAt ? 1 : 0;
    const bPin = b.pinnedAt ? 1 : 0;
    if (aPin !== bPin) return bPin - aPin;
    if (aPin && bPin) return b.pinnedAt - a.pinnedAt;
    return b.updatedAt - a.updatedAt;
  });
  return chats;
}

function getUserCommunities(viewerId, onlineUserIds = new Set()) {
  const rows = db.prepare(`
    SELECT c.id FROM chats c
    JOIN chat_members cm ON cm.chat_id = c.id
    WHERE cm.user_id = ? AND c.type = 'community'
    ORDER BY c.updated_at DESC
  `).all(viewerId);
  return rows.map(r => getChatSummary(r.id, viewerId, onlineUserIds)).filter(Boolean);
}

function getAllChannels(viewerId, onlineUserIds = new Set()) {
  const rows = db.prepare(`
    SELECT id FROM chats WHERE type = 'channel' ORDER BY updated_at DESC
  `).all();
  return rows.map(r => getChatSummary(r.id, viewerId, onlineUserIds)).filter(Boolean);
}

function getChatMessages(chatId, viewerId, { limit = 150, before = null } = {}) {
  pruneExpiredMessages();
  const member = db.prepare('SELECT cleared_before_ts FROM chat_members WHERE chat_id = ? AND user_id = ?').get(chatId, viewerId);
  const clearedBefore = member ? (member.cleared_before_ts || 0) : 0;
  let rows;
  if (before) {
    rows = db.prepare(`
      SELECT m.* FROM messages m
      WHERE m.chat_id = ?
        AND m.created_at > ?
        AND m.created_at < ?
        AND NOT EXISTS (SELECT 1 FROM message_deletions md WHERE md.message_id = m.id AND md.user_id = ?)
      ORDER BY m.created_at DESC
      LIMIT ?
    `).all(chatId, clearedBefore, Number(before), viewerId, limit);
  } else {
    rows = db.prepare(`
      SELECT m.* FROM messages m
      WHERE m.chat_id = ?
        AND m.created_at > ?
        AND NOT EXISTS (SELECT 1 FROM message_deletions md WHERE md.message_id = m.id AND md.user_id = ?)
      ORDER BY m.created_at DESC
      LIMIT ?
    `).all(chatId, clearedBefore, viewerId, limit);
  }
  return rows.reverse().map(r => hydrateMessage(r, viewerId));
}

function getStatusesFeed(viewerId) {
  pruneExpiredStatuses();
  const now = Date.now();
  const rows = db.prepare(`
    SELECT s.*, u.username, u.display_name, u.avatar_url, u.avatar_color, u.role
    FROM statuses s
    JOIN users u ON u.id = s.user_id
    WHERE s.expires_at > ?
    ORDER BY s.created_at ASC
  `).all(now);

  const grouped = new Map();
  for (const row of rows) {
    const privacy = row.privacy || 'contacts';
    const privacyList = parseJson(row.privacy_list_json, []);
    if (row.user_id !== viewerId) {
      if (privacy === 'except' && privacyList.includes(viewerId)) continue;
      if (privacy === 'only' && !privacyList.includes(viewerId)) continue;
    }

    const viewed = Boolean(db.prepare('SELECT 1 FROM status_views WHERE status_id = ? AND viewer_id = ?').get(row.id, viewerId));
    const liked = Boolean(db.prepare('SELECT 1 FROM status_likes WHERE status_id = ? AND user_id = ?').get(row.id, viewerId));
    const likesCount = db.prepare('SELECT COUNT(*) as c FROM status_likes WHERE status_id = ?').get(row.id).c;
    const viewers = row.user_id === viewerId
      ? db.prepare(`
          SELECT sv.viewed_at, u.id, u.display_name, u.avatar_url
          FROM status_views sv
          JOIN users u ON u.id = sv.viewer_id
          WHERE sv.status_id = ?
          ORDER BY sv.viewed_at DESC
        `).all(row.id).map(v => ({ userId: v.id, displayName: v.display_name, avatarUrl: v.avatar_url || '', viewedAt: v.viewed_at }))
      : [];

    const item = {
      id: row.id,
      userId: row.user_id,
      type: row.type,
      text: row.text || '',
      bgColor: row.bg_color || '#0f766e',
      fontStyle: row.font_style || 'sans',
      mediaUrl: row.media_url || '',
      caption: row.caption || '',
      privacy,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      viewed,
      liked,
      likesCount,
      viewers
    };

    if (!grouped.has(row.user_id)) {
      grouped.set(row.user_id, {
        user: {
          id: row.user_id,
          username: row.username,
          displayName: row.display_name,
          avatarUrl: row.avatar_url || '',
          avatarColor: row.avatar_color || '#00a884'
        },
        isMe: row.user_id === viewerId,
        statuses: [],
        hasUnviewed: false,
        latestAt: 0
      });
    }
    const bucket = grouped.get(row.user_id);
    bucket.statuses.push(item);
    if (!viewed && row.user_id !== viewerId) bucket.hasUnviewed = true;
    if (row.created_at > bucket.latestAt) bucket.latestAt = row.created_at;
  }

  const all = Array.from(grouped.values()).sort((a, b) => b.latestAt - a.latestAt);
  return {
    mine: all.find(g => g.isMe) || null,
    recent: all.filter(g => !g.isMe && g.hasUnviewed),
    viewed: all.filter(g => !g.isMe && !g.hasUnviewed)
  };
}

function getCallHistory(viewerId) {
  const rows = db.prepare(`
    SELECT * FROM calls
    WHERE caller_id = ? OR callee_id = ? OR chat_id IN (SELECT chat_id FROM chat_members WHERE user_id = ?)
    ORDER BY started_at DESC
    LIMIT 60
  `).all(viewerId, viewerId, viewerId);

  return rows.map(c => {
    const caller = sanitizeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(c.caller_id));
    const callee = c.callee_id ? sanitizeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(c.callee_id)) : null;
    const chat = c.chat_id ? db.prepare('SELECT id, type, name, avatar_url FROM chats WHERE id = ?').get(c.chat_id) : null;
    const direction = c.caller_id === viewerId ? 'outgoing' : 'incoming';
    const isGroup = chat && chat.type === 'group';
    const peer = direction === 'outgoing' ? callee : caller;
    return {
      id: c.id,
      type: c.type,
      status: c.status,
      direction,
      isGroup: Boolean(isGroup),
      chatId: c.chat_id,
      displayName: isGroup ? chat.name : (peer ? peer.displayName : 'Unknown'),
      avatarUrl: isGroup ? (chat.avatar_url || '') : (peer ? peer.avatarUrl : ''),
      avatarColor: peer ? peer.avatarColor : '#008069',
      peerId: peer ? peer.id : null,
      callLinkCode: c.call_link_code || '',
      startedAt: c.started_at,
      durationSeconds: c.duration_seconds || 0
    };
  });
}

function ensureSelfChat(userId, displayName, avatarUrl) {
  const existing = db.prepare(`
    SELECT c.id FROM chats c
    JOIN chat_members cm ON cm.chat_id = c.id
    WHERE c.type = 'self' AND cm.user_id = ?
  `).get(userId);
  if (existing) return existing.id;
  const id = `chat-self-${userId}`;
  const now = Date.now();
  db.prepare(`
    INSERT INTO chats (id, type, name, description, avatar_url, avatar_color, created_by, created_at, updated_at)
    VALUES (?, 'self', ?, 'Message yourself — notes, links & files', ?, '#008069', ?, ?, ?)
  `).run(id, `${displayName} (You)`, avatarUrl || '', userId, now, now);
  db.prepare(`
    INSERT INTO chat_members (chat_id, user_id, role, joined_at, last_read_ts)
    VALUES (?, ?, 'owner', ?, ?)
  `).run(id, userId, now, now);
  return id;
}

module.exports = {
  hydrateMessage,
  getChatSummary,
  getUserChats,
  getUserCommunities,
  getAllChannels,
  getChatMessages,
  getStatusesFeed,
  getCallHistory,
  ensureSelfChat
};
