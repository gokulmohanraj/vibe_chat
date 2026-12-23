// Vibe Chat — Main Application Controller
import {
  icon, hydrateIcons, escapeHtml, formatWhatsAppText, extractFirstUrl, stripMarkdown,
  avatarHtml, formatTime, formatChatListTime, formatDateDivider, formatRelativeTime,
  formatBytes, formatDuration, senderColor, showToast, playChime, apiFetch
} from './utils.js';
import { QUICK_REACTIONS, EMOJI_LIST, STICKERS, stickerSvgById } from './stickers.js';
import {
  closeModal, openModal, openLightbox, openProfileModal, openNewChatModal,
  openCreateGroupModal, openCreateCommunityModal, openCreateChannelModal,
  openPollModal, openEventModal, openLocationModal, openContactShareModal,
  openDoodleModal, openMediaPreviewModal, openForwardModal, openMessageInfoModal,
  openPinPromptModal, openCreateStatusModal, openStoryViewer, createCallManager,
  openShortcutsModal
} from './features.js';

const TOKEN_KEY = 'vibe_chat_token';

const state = {
  token: localStorage.getItem(TOKEN_KEY) || '',
  user: null,
  socket: null,
  users: [],
  chats: [],
  communities: [],
  channels: [],
  statuses: { mine: null, recent: [], viewed: [] },
  calls: [],
  starred: [],
  activeTab: 'chats',
  chatFilter: 'all',
  showingArchived: false,
  showingLocked: false,
  lockedUnlocked: false,
  sidebarSearch: '',
  globalMsgResults: [],
  activeChatId: null,
  messages: [],
  typingByChat: {}, // chatId -> { userId: { displayName, mode } }
  replyTo: null,
  editingMessage: null,
  emojiOpen: false,
  emojiTab: 'emoji',
  fmtBarOpen: false,
  drawerMode: null, // null | 'info' | 'search' | 'media'
  settingsPage: 'appearance',
  recording: null, // { mediaRecorder, chunks, timer, seconds, simulated }
  playingVoice: null, // { msgId, timer, pct, speed, audioEl }
  pinnedCursor: 0
};

const ctx = {
  get token() { return state.token; },
  get user() { return state.user; },
  set user(v) { state.user = v; },
  get users() { return state.users; },
  get chats() { return state.chats; },
  get socket() { return state.socket; },
  renderRailAvatar,
  loadAll,
  loadStatuses,
  loadCalls,
  setActiveTab,
  openChat,
  sendMessage,
  logout
};

const callManager = createCallManager(ctx);

// ---------------- THEME & SETTINGS APPLICATION ----------------
function applyUserSettings(settings = {}) {
  const html = document.documentElement;
  html.setAttribute('data-theme', settings.theme || 'light');
  html.setAttribute('data-accent', settings.accent || 'emerald');
  html.setAttribute('data-font', settings.fontSize || 'medium');
  const msgWrap = document.getElementById('messages-wrap');
  if (msgWrap) msgWrap.setAttribute('data-wallpaper', settings.wallpaper || 'doodle-warm');
  const themeBtn = document.getElementById('rail-theme');
  if (themeBtn) {
    themeBtn.innerHTML = `<span class="rail-icon">${icon(settings.theme === 'dark' ? 'sun' : 'moon')}</span>`;
  }
}

function renderRailAvatar() {
  const el = document.getElementById('rail-my-avatar');
  if (!el || !state.user) return;
  el.style.background = state.user.avatarColor || '#008069';
  el.innerHTML = state.user.avatarUrl
    ? `<img src="${escapeHtml(state.user.avatarUrl)}" alt="${escapeHtml(state.user.displayName)}" />`
    : escapeHtml((state.user.displayName || 'VC').slice(0, 2).toUpperCase());
}

function updateRailBadges() {
  const unreadChats = state.chats.filter(c => !c.archived && !c.locked && c.unreadCount > 0).length;
  const bChats = document.getElementById('badge-chats');
  if (bChats) {
    bChats.textContent = unreadChats > 99 ? '99+' : String(unreadChats);
    bChats.classList.toggle('hidden', unreadChats === 0);
  }
  const hasNewStatus = state.statuses.recent.length > 0;
  document.getElementById('badge-status')?.classList.toggle('hidden', !hasNewStatus);
  const missedCalls = state.calls.filter(c => c.status === 'missed' && c.direction === 'incoming').length;
  const bCalls = document.getElementById('badge-calls');
  if (bCalls) {
    bCalls.textContent = String(missedCalls);
    bCalls.classList.toggle('hidden', missedCalls === 0);
  }
}

// ---------------- AUTH FLOW ----------------
async function initAuthScreen() {
  document.getElementById('auth-screen').classList.remove('hidden');
  document.getElementById('app-shell').classList.add('hidden');
  try {
    const res = await apiFetch('/api/auth/demo-users');
    const grid = document.getElementById('demo-users-grid');
    grid.innerHTML = (res.users || []).slice(0, 5).map(u => `
      <button type="button" class="demo-user-chip" data-demo-user="${escapeHtml(u.username)}">
        ${avatarHtml(u, 'xs')}
        <span>${escapeHtml(u.displayName.split(' ')[0])}</span>
      </button>
    `).join('');
    grid.querySelectorAll('[data-demo-user]').forEach(btn => {
      btn.onclick = () => loginWithCredentials(btn.dataset.demoUser, 'vibe1234');
    });
  } catch { /* ignore */ }
}

async function loginWithCredentials(username, password) {
  const errEl = document.getElementById('login-error');
  errEl.classList.add('hidden');
  try {
    const res = await apiFetch('/api/auth/login', { method: 'POST', body: { username, password } });
    state.token = res.token;
    state.user = res.user;
    localStorage.setItem(TOKEN_KEY, state.token);
    await enterApp();
  } catch (err) {
    errEl.textContent = err.message;
    errEl.classList.remove('hidden');
  }
}

async function logout() {
  try { await apiFetch('/api/auth/logout', { method: 'POST' }, state.token); } catch { /* ignore */ }
  state.socket?.disconnect();
  state.socket = null;
  state.token = '';
  state.user = null;
  state.activeChatId = null;
  state.lockedUnlocked = false;
  localStorage.removeItem(TOKEN_KEY);
  initAuthScreen();
}

// ---------------- BOOT & SOCKET.IO ----------------
async function enterApp() {
  document.getElementById('auth-screen').classList.add('hidden');
  document.getElementById('app-shell').classList.remove('hidden');
  applyUserSettings(state.user.settings || {});
  renderRailAvatar();
  connectSocket();
  await loadAll();
  setActiveTab('chats');
  // Open first pinned chat automatically on desktop for rich first impression
  if (window.innerWidth > 760 && state.chats.length > 0) {
    const first = state.chats.find(c => !c.archived && !c.locked) || state.chats[0];
    if (first) openChat(first.id);
  }
}

function connectSocket() {
  if (state.socket) state.socket.disconnect();
  if (typeof io !== 'function') return;
  const sock = io({ auth: { token: state.token } });
  state.socket = sock;

  sock.on('message:new', ({ chatId, message }) => {
    if (chatId === state.activeChatId) {
      if (!state.messages.some(m => m.id === message.id)) {
        state.messages.push(message);
        appendOrRenderMessages(true);
      }
      if (message.senderId !== state.user.id) {
        apiFetch(`/api/chats/${chatId}/read`, { method: 'POST' }, state.token).catch(() => {});
        if (state.user.settings?.soundEnabled) playChime('receive');
      }
    } else if (message.senderId !== state.user.id && message.type !== 'system') {
      if (state.user.settings?.soundEnabled) playChime('receive');
      if (state.user.settings?.desktopNotifs && Notification.permission === 'granted') {
        new Notification(message.sender?.displayName || 'Vibe Chat', {
          body: state.user.settings?.showPreview ? (message.body || `[${message.type}]`) : 'New message'
        });
      }
    }
    loadChatsOnly();
  });

  sock.on('message:updated', ({ chatId, message }) => {
    if (chatId === state.activeChatId) {
      const idx = state.messages.findIndex(m => m.id === message.id);
      if (idx !== -1) state.messages[idx] = message;
      renderMessages();
      renderPinnedBanner();
    }
    loadChatsOnly();
  });

  sock.on('message:deleted', ({ chatId, messageId, forEveryone, expired }) => {
    if (chatId === state.activeChatId) {
      if (expired) {
        state.messages = state.messages.filter(m => m.id !== messageId);
      } else if (forEveryone) {
        const m = state.messages.find(x => x.id === messageId);
        if (m) { m.deletedForEveryone = true; m.body = 'This message was deleted'; m.mediaUrl = ''; m.isPinned = false; }
      }
      renderMessages();
      renderPinnedBanner();
    }
    loadChatsOnly();
  });

  sock.on('messages:read', ({ chatId }) => {
    if (chatId === state.activeChatId) {
      state.messages.forEach(m => { if (m.senderId === state.user.id) m.status = 'read'; });
      renderMessages();
    }
    loadChatsOnly();
  });

  sock.on('typing:update', ({ chatId, userId, displayName, isTyping, mode }) => {
    if (!state.typingByChat[chatId]) state.typingByChat[chatId] = {};
    if (isTyping) state.typingByChat[chatId][userId] = { displayName, mode };
    else delete state.typingByChat[chatId][userId];
    if (state.activeTab === 'chats') renderSidebarContent();
    if (chatId === state.activeChatId) renderChatHeader();
  });

  sock.on('presence:update', ({ userId, online, lastSeen }) => {
    state.users.forEach(u => { if (u.id === userId) { u.online = online; u.lastSeen = lastSeen; } });
    state.chats.forEach(c => {
      if (c.peer?.id === userId) { c.online = online; c.peer.online = online; c.peer.lastSeen = lastSeen; }
    });
    if (state.activeTab === 'chats') renderSidebarContent();
    if (state.activeChatId) renderChatHeader();
  });

  sock.on('chats:refresh', () => loadAll());
  sock.on('chat:created', () => loadChatsOnly());
  sock.on('statuses:refresh', () => loadStatuses());
  sock.on('user:updated', () => loadAll());

  // WebRTC Calling Events
  sock.on('call:incoming', (payload) => callManager.handleIncoming(payload));
  sock.on('call:accepted', () => callManager.handleAccepted());
  sock.on('call:rejected', () => { callManager.cleanup(); showToast('Call declined'); });
  sock.on('call:ended', () => callManager.endCall(true));
  sock.on('webrtc:offer', (payload) => callManager.handleOffer(payload));
  sock.on('webrtc:answer', (payload) => callManager.handleAnswer(payload));
  sock.on('webrtc:ice', (payload) => callManager.handleIce(payload));
}

async function loadAll() {
  const [chatsRes, usersRes, stRes, callsRes, starRes] = await Promise.all([
    apiFetch('/api/chats', {}, state.token),
    apiFetch('/api/users', {}, state.token),
    apiFetch('/api/statuses', {}, state.token),
    apiFetch('/api/calls', {}, state.token),
    apiFetch('/api/starred', {}, state.token)
  ]);
  state.chats = chatsRes.chats || [];
  state.communities = chatsRes.communities || [];
  state.channels = chatsRes.channels || [];
  state.users = usersRes.users || [];
  state.statuses = stRes;
  state.calls = callsRes.calls || [];
  state.starred = starRes.messages || [];
  updateRailBadges();
  renderSidebar();
  if (state.activeChatId) renderChatHeader();
}

async function loadChatsOnly() {
  const res = await apiFetch('/api/chats', {}, state.token);
  state.chats = res.chats || [];
  state.communities = res.communities || [];
  state.channels = res.channels || [];
  updateRailBadges();
  if (['chats', 'channels', 'communities'].includes(state.activeTab)) renderSidebarContent();
}

async function loadStatuses() {
  state.statuses = await apiFetch('/api/statuses', {}, state.token);
  updateRailBadges();
  if (state.activeTab === 'status') renderSidebarContent();
}

async function loadCalls() {
  const res = await apiFetch('/api/calls', {}, state.token);
  state.calls = res.calls || [];
  updateRailBadges();
  if (state.activeTab === 'calls') renderSidebarContent();
}

async function loadStarred() {
  const res = await apiFetch('/api/starred', {}, state.token);
  state.starred = res.messages || [];
  if (state.activeTab === 'starred') renderSidebarContent();
}

function getChatById(id) {
  return state.chats.find(c => c.id === id)
    || state.channels.find(c => c.id === id)
    || state.communities.find(c => c.id === id)
    || null;
}

// ---------------- NAVIGATION & SIDEBAR ----------------
function setActiveTab(tab) {
  state.activeTab = tab;
  state.showingArchived = false;
  state.showingLocked = false;
  state.sidebarSearch = '';
  state.globalMsgResults = [];
  document.querySelectorAll('.rail-btn[data-tab]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });
  if (tab === 'starred') loadStarred();
  if (tab === 'calls') loadCalls();
  if (tab === 'status') loadStatuses();
  renderSidebar();
}

function renderSidebar() {
  const hdr = document.getElementById('sidebar-header');
  const searchWrap = document.getElementById('sidebar-search-wrap');
  const filters = document.getElementById('sidebar-filters');

  if (state.activeTab === 'chats') {
    const title = state.showingArchived ? 'Archived' : state.showingLocked ? 'Locked Chats' : 'Vibe Chat';
    hdr.innerHTML = `
      <div style="display:flex;align-items:center;gap:8px">
        ${(state.showingArchived || state.showingLocked) ? `<button id="sb-back-chats" class="icon-btn">${icon('arrowLeft')}</button>` : ''}
        <h2>${escapeHtml(title)}</h2>
      </div>
      <div class="sidebar-actions">
        <button id="sb-new-chat" class="icon-btn" title="New chat">${icon('edit')}</button>
        <button id="sb-more-menu" class="icon-btn" title="More options">${icon('moreVertical')}</button>
      </div>
    `;
    hdr.querySelector('#sb-back-chats')?.addEventListener('click', () => { state.showingArchived = false; state.showingLocked = false; renderSidebar(); });
    hdr.querySelector('#sb-new-chat').onclick = () => openNewChatModal(ctx);
    hdr.querySelector('#sb-more-menu').onclick = (e) => openSidebarMenu(e.currentTarget);

    searchWrap.innerHTML = `
      <div class="search-box">
        ${icon('search')}
        <input id="sidebar-search-input" placeholder="Search chats or messages (Ctrl+K)" value="${escapeHtml(state.sidebarSearch)}" />
        ${state.sidebarSearch ? `<button id="sb-search-clear" class="search-clear">${icon('x')}</button>` : ''}
      </div>
    `;
    const sinp = searchWrap.querySelector('#sidebar-search-input');
    let searchTimer = null;
    sinp.oninput = () => {
      state.sidebarSearch = sinp.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(async () => {
        if (state.sidebarSearch.trim().length >= 2) {
          try {
            const res = await apiFetch(`/api/search?q=${encodeURIComponent(state.sidebarSearch.trim())}`, {}, state.token);
            state.globalMsgResults = res.messages || [];
          } catch { state.globalMsgResults = []; }
        } else {
          state.globalMsgResults = [];
        }
        renderSidebarContent();
      }, 220);
      renderSidebarContent();
    };
    searchWrap.querySelector('#sb-search-clear')?.addEventListener('click', () => {
      state.sidebarSearch = '';
      state.globalMsgResults = [];
      renderSidebar();
    });

    filters.innerHTML = (!state.showingArchived && !state.showingLocked)
      ? [['all', 'All'], ['unread', 'Unread'], ['favorites', 'Favorites'], ['groups', 'Groups']].map(([k, lbl]) => `
          <button class="filter-chip ${state.chatFilter === k ? 'active' : ''}" data-filter="${k}">${lbl}</button>
        `).join('')
      : '';
    filters.querySelectorAll('[data-filter]').forEach(chip => {
      chip.onclick = () => { state.chatFilter = chip.dataset.filter; renderSidebar(); };
    });
  } else if (state.activeTab === 'status') {
    hdr.innerHTML = `<h2>Status</h2><div class="sidebar-actions"><button id="st-add-btn" class="icon-btn" title="Post status">${icon('plus')}</button></div>`;
    hdr.querySelector('#st-add-btn').onclick = () => openCreateStatusModal(ctx);
    searchWrap.innerHTML = '';
    filters.innerHTML = '';
  } else if (state.activeTab === 'channels') {
    hdr.innerHTML = `<h2>Channels</h2><div class="sidebar-actions"><button id="ch-add-btn" class="icon-btn" title="Create channel">${icon('plus')}</button></div>`;
    hdr.querySelector('#ch-add-btn').onclick = () => openCreateChannelModal(ctx);
    searchWrap.innerHTML = `<div class="search-box">${icon('search')}<input id="sidebar-search-input" placeholder="Discover channels..." value="${escapeHtml(state.sidebarSearch)}" /></div>`;
    searchWrap.querySelector('#sidebar-search-input').oninput = (e) => { state.sidebarSearch = e.target.value; renderSidebarContent(); };
    filters.innerHTML = '';
  } else if (state.activeTab === 'communities') {
    hdr.innerHTML = `<h2>Communities</h2><div class="sidebar-actions"><button id="cm-add-btn" class="icon-btn" title="Create community">${icon('plus')}</button></div>`;
    hdr.querySelector('#cm-add-btn').onclick = () => openCreateCommunityModal(ctx);
    searchWrap.innerHTML = '';
    filters.innerHTML = '';
  } else if (state.activeTab === 'calls') {
    hdr.innerHTML = `<h2>Calls</h2><div class="sidebar-actions"><button id="cl-link-btn" class="icon-btn" title="Create call link">${icon('link')}</button><button id="cl-clear-btn" class="icon-btn" title="Clear call log">${icon('trash')}</button></div>`;
    hdr.querySelector('#cl-link-btn').onclick = createAndShowCallLink;
    hdr.querySelector('#cl-clear-btn').onclick = async () => {
      await apiFetch('/api/calls', { method: 'DELETE' }, state.token);
      await loadCalls();
      showToast('Call log cleared');
    };
    searchWrap.innerHTML = '';
    filters.innerHTML = '';
  } else if (state.activeTab === 'starred') {
    hdr.innerHTML = `<h2>Starred Messages</h2>`;
    searchWrap.innerHTML = '';
    filters.innerHTML = '';
  } else if (state.activeTab === 'settings') {
    hdr.innerHTML = `<h2>Settings</h2>`;
    searchWrap.innerHTML = '';
    filters.innerHTML = '';
  }

  renderSidebarContent();
}

function renderSidebarContent() {
  const box = document.getElementById('sidebar-content');
  if (!box) return;

  if (state.activeTab === 'chats') {
    const q = state.sidebarSearch.trim().toLowerCase();
    const archivedCount = state.chats.filter(c => c.archived).length;
    const lockedCount = state.chats.filter(c => c.locked).length;
    let html = '';

    if (!q && !state.showingArchived && !state.showingLocked) {
      if (lockedCount > 0) {
        html += `<button class="folder-row" id="open-locked-folder"><div class="folder-row-icon">${icon('lock')}</div><span>Locked chats</span><span class="folder-row-count">${lockedCount}</span></button>`;
      }
      if (archivedCount > 0) {
        html += `<button class="folder-row" id="open-archived-folder"><div class="folder-row-icon">${icon('archive')}</div><span>Archived</span><span class="folder-row-count">${archivedCount}</span></button>`;
      }
    }

    let list = state.chats.filter(c => {
      if (state.showingArchived) return c.archived;
      if (state.showingLocked) return c.locked;
      if (q) return !c.locked && (c.name.toLowerCase().includes(q) || (c.lastMessage?.body || '').toLowerCase().includes(q));
      if (c.archived || c.locked) return false;
      if (state.chatFilter === 'unread') return c.unreadCount > 0;
      if (state.chatFilter === 'favorites') return c.isFavorite;
      if (state.chatFilter === 'groups') return c.type === 'group';
      return true;
    });

    if (q) html += `<div class="section-label">Chats</div>`;
    html += list.map(c => renderChatItemHtml(c)).join('') || `<p style="text-align:center;color:var(--text-muted);font-size:13.5px;padding:28px 18px">${state.showingArchived ? 'No archived chats.' : 'No matching conversations.'}</p>`;

    if (q && state.globalMsgResults.length > 0) {
      html += `<div class="section-label">Messages (${state.globalMsgResults.length})</div>`;
      html += state.globalMsgResults.map(m => `
        <button class="list-card" data-jump-chat="${m.chatId}" data-jump-msg="${m.id}">
          <div class="list-card-body">
            <div class="list-card-title" style="justify-content:space-between"><span>${escapeHtml(m.chatName)}</span><span class="chat-item-time">${formatChatListTime(m.createdAt)}</span></div>
            <div class="list-card-sub">${escapeHtml(m.sender?.displayName || '')}: ${escapeHtml(m.body)}</div>
          </div>
        </button>
      `).join('');
    }

    box.innerHTML = html;
    box.querySelector('#open-archived-folder')?.addEventListener('click', () => { state.showingArchived = true; renderSidebar(); });
    box.querySelector('#open-locked-folder')?.addEventListener('click', () => {
      if (state.user.hasChatLockPin && !state.lockedUnlocked) {
        openPinPromptModal(ctx, {
          title: 'Unlock Locked Chats',
          mode: 'verify',
          onSuccess: () => { state.lockedUnlocked = true; state.showingLocked = true; renderSidebar(); }
        });
      } else {
        state.showingLocked = true;
        renderSidebar();
      }
    });
    box.querySelectorAll('.chat-item').forEach(el => {
      const cid = el.dataset.chatId;
      el.onclick = () => openChat(cid);
      el.oncontextmenu = (e) => { e.preventDefault(); openChatContextMenu(e.clientX, e.clientY, cid); };
    });
    box.querySelectorAll('[data-jump-chat]').forEach(el => {
      el.onclick = async () => { await openChat(el.dataset.jumpChat); scrollToMessage(el.dataset.jumpMsg); };
    });
  } else if (state.activeTab === 'status') {
    const mine = state.statuses.mine;
    let html = `
      <div class="list-card" id="my-status-card">
        <div class="${mine ? 'status-ring' : ''}">${avatarHtml(state.user, 'md')}</div>
        <div class="list-card-body">
          <div class="list-card-title">My status</div>
          <div class="list-card-sub">${mine ? `${mine.statuses.length} update(s) · Tap to view` : 'Tap to add a text or photo status'}</div>
        </div>
        <button id="my-status-add-mini" class="icon-btn" title="Add status">${icon('plus')}</button>
      </div>
    `;
    if (state.statuses.recent.length > 0) {
      html += `<div class="section-label">Recent updates</div>`;
      html += state.statuses.recent.map((b, i) => `
        <button class="list-card" data-st-group="recent" data-st-idx="${i}">
          <div class="status-ring">${avatarHtml(b.user, 'md')}</div>
          <div class="list-card-body">
            <div class="list-card-title">${escapeHtml(b.user.displayName)}</div>
            <div class="list-card-sub">${formatTime(b.latestAt)} · ${b.statuses.length} update(s)</div>
          </div>
        </button>
      `).join('');
    }
    if (state.statuses.viewed.length > 0) {
      html += `<div class="section-label">Viewed updates</div>`;
      html += state.statuses.viewed.map((b, i) => `
        <button class="list-card" data-st-group="viewed" data-st-idx="${i}">
          <div class="status-ring viewed">${avatarHtml(b.user, 'md')}</div>
          <div class="list-card-body">
            <div class="list-card-title">${escapeHtml(b.user.displayName)}</div>
            <div class="list-card-sub">${formatTime(b.latestAt)}</div>
          </div>
        </button>
      `).join('');
    }
    box.innerHTML = html;
    box.querySelector('#my-status-card').onclick = () => mine ? openStoryViewer(ctx, mine) : openCreateStatusModal(ctx);
    box.querySelector('#my-status-add-mini').onclick = (e) => { e.stopPropagation(); openCreateStatusModal(ctx); };
    box.querySelectorAll('[data-st-group]').forEach(btn => {
      btn.onclick = () => openStoryViewer(ctx, state.statuses[btn.dataset.stGroup][Number(btn.dataset.stIdx)]);
    });
  } else if (state.activeTab === 'channels') {
    const q = state.sidebarSearch.trim().toLowerCase();
    const list = state.channels.filter(c => !q || c.name.toLowerCase().includes(q) || (c.description || '').toLowerCase().includes(q));
    box.innerHTML = list.map(ch => `
      <div class="list-card ${state.activeChatId === ch.id ? 'active' : ''}" data-chan-open="${ch.id}">
        ${avatarHtml(ch, 'md')}
        <div class="list-card-body">
          <div class="list-card-title">${escapeHtml(ch.name)} <span class="verified-badge">${icon('verified')}</span></div>
          <div class="list-card-sub">${ch.memberCount} follower(s) · ${escapeHtml(ch.description)}</div>
        </div>
        <button class="btn ${ch.isMember ? 'btn-secondary' : 'btn-primary'} btn-sm" data-follow-chan="${ch.id}">${ch.myRole === 'owner' ? 'Manage' : ch.isMember ? 'Following' : 'Follow'}</button>
      </div>
    `).join('') || `<p style="text-align:center;color:var(--text-muted);padding:24px">No channels yet.</p>`;
    box.querySelectorAll('[data-chan-open]').forEach(el => el.onclick = () => openChat(el.dataset.chanOpen));
    box.querySelectorAll('[data-follow-chan]').forEach(btn => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        await apiFetch(`/api/channels/${btn.dataset.followChan}/follow`, { method: 'POST' }, state.token);
        await loadChatsOnly();
        if (state.activeChatId === btn.dataset.followChan) renderComposer();
      };
    });
  } else if (state.activeTab === 'communities') {
    box.innerHTML = state.communities.map(cm => `
      <div class="community-block">
        <div class="list-card">
          ${avatarHtml(cm, 'md')}
          <div class="list-card-body">
            <div class="list-card-title">${escapeHtml(cm.name)}</div>
            <div class="list-card-sub">${cm.memberCount} members · ${cm.subgroups.length} groups</div>
          </div>
          <button class="icon-btn" data-add-subgroup="${cm.id}" title="Add subgroup">${icon('plus')}</button>
        </div>
        ${cm.subgroups.map(sg => `
          <button class="community-sub-row" data-open-sg="${sg.id}">
            <div class="folder-row-icon" style="width:32px;height:32px">${sg.isAnnouncement ? icon('radio') : icon('users')}</div>
            <div class="list-card-body">
              <div class="list-card-title" style="font-size:13.5px">${escapeHtml(sg.name)}</div>
              <div class="list-card-sub">${sg.memberCount} members</div>
            </div>
          </button>
        `).join('')}
      </div>
    `).join('') || `<div style="text-align:center;padding:30px 20px;color:var(--text-muted)"><p>Create a community to organize related groups.</p><button id="cm-empty-btn" class="btn btn-primary btn-sm">Create Community</button></div>`;
    box.querySelector('#cm-empty-btn')?.addEventListener('click', () => openCreateCommunityModal(ctx));
    box.querySelectorAll('[data-open-sg]').forEach(btn => btn.onclick = () => openChat(btn.dataset.openSg));
    box.querySelectorAll('[data-add-subgroup]').forEach(btn => {
      btn.onclick = () => openModal({
        title: 'Add Subgroup to Community',
        bodyHtml: `<div class="field"><label>Group name</label><input id="sg-name" placeholder="e.g. Carpool Planning" /></div><div class="field"><label>Description</label><input id="sg-desc" placeholder="Optional description" /></div>`,
        footerHtml: `<button class="btn btn-primary" id="sg-save">Add Group</button>`,
        onMount: (root) => {
          root.querySelector('#sg-save').onclick = async () => {
            try {
              const res = await apiFetch(`/api/communities/${btn.dataset.addSubgroup}/subgroups`, {
                method: 'POST',
                body: { name: root.querySelector('#sg-name').value.trim(), description: root.querySelector('#sg-desc').value.trim() }
              }, state.token);
              closeModal();
              await loadAll();
              openChat(res.chat.id);
            } catch (err) { showToast(err.message, 'error'); }
          };
        }
      });
    });
  } else if (state.activeTab === 'calls') {
    box.innerHTML = `
      <button class="folder-row" id="create-call-link-row"><div class="folder-row-icon">${icon('link')}</div><div><strong>Create call link</strong><div style="font-size:12px;color:var(--text-muted)">Share a link for a Vibe voice or video call</div></div></button>
      <div class="section-label">Recent</div>
      ${state.calls.map(c => `
        <div class="list-card">
          ${avatarHtml({ displayName: c.displayName, avatarUrl: c.avatarUrl, avatarColor: c.avatarColor }, 'md')}
          <div class="list-card-body">
            <div class="list-card-title ${c.status === 'missed' ? 'missed-text' : ''}">${escapeHtml(c.displayName)}</div>
            <div class="list-card-sub" style="display:flex;align-items:center;gap:5px">
              <span style="display:inline-flex;width:14px;height:14px;color:${c.status === 'missed' ? 'var(--text-danger)' : 'var(--accent-bright)'}">${c.direction === 'incoming' ? icon('phoneIncoming') : icon('phoneOutgoing')}</span>
              ${formatChatListTime(c.startedAt)} ${c.durationSeconds ? `· ${formatDuration(c.durationSeconds)}` : `· ${c.status}`}
            </div>
          </div>
          <button class="icon-btn" data-redial-id="${c.id}" title="Call again">${icon(c.type === 'video' ? 'video' : 'phone')}</button>
        </div>
      `).join('') || `<p style="text-align:center;color:var(--text-muted);padding:24px">No call history yet.</p>`}
    `;
    box.querySelector('#create-call-link-row').onclick = createAndShowCallLink;
    box.querySelectorAll('[data-redial-id]').forEach(btn => {
      btn.onclick = () => {
        const c = state.calls.find(x => x.id === btn.dataset.redialId);
        if (!c) return;
        const peer = state.users.find(u => u.id === c.peerId);
        callManager.startCall({ chatId: c.chatId, peer: peer || { displayName: c.displayName, avatarUrl: c.avatarUrl }, type: c.type, isDemoBot: !peer || peer.role === 'bot' });
      };
    });
  } else if (state.activeTab === 'starred') {
    box.innerHTML = state.starred.map(m => `
      <button class="list-card" data-star-chat="${m.chatId}" data-star-msg="${m.id}">
        ${avatarHtml(m.sender, 'sm')}
        <div class="list-card-body">
          <div class="list-card-title" style="justify-content:space-between;font-size:13.5px"><span>${escapeHtml(m.chatName)}</span><span class="chat-item-time">${formatChatListTime(m.createdAt)}</span></div>
          <div class="list-card-sub">${escapeHtml(m.body || `[${m.type}]`)}</div>
        </div>
      </button>
    `).join('') || `<p style="text-align:center;color:var(--text-muted);padding:32px 20px">Star important messages to find them quickly here.</p>`;
    box.querySelectorAll('[data-star-chat]').forEach(btn => {
      btn.onclick = async () => { await openChat(btn.dataset.starChat); scrollToMessage(btn.dataset.starMsg); };
    });
  } else if (state.activeTab === 'settings') {
    renderSettingsSidebar(box);
  }
}

function renderChatItemHtml(c) {
  const typingObj = state.typingByChat[c.id];
  const typingNames = typingObj ? Object.values(typingObj) : [];
  let previewHtml = '';
  if (typingNames.length > 0) {
    previewHtml = `<span class="typing-preview">${typingNames[0].mode === 'audio' ? 'recording audio...' : 'typing...'}</span>`;
  } else if (c.draft && c.draft.trim() && c.id !== state.activeChatId) {
    previewHtml = `<span class="draft-label">Draft:</span> <span>${escapeHtml(c.draft)}</span>`;
  } else if (c.lastMessage) {
    const lm = c.lastMessage;
    const prefix = lm.senderId === state.user.id && lm.type !== 'system'
      ? `<span class="${lm.status === 'read' ? 'tick-read' : 'tick-delivered'}" style="display:inline-flex;width:14px;height:14px">${lm.status === 'sent' ? icon('check') : icon('checkDouble')}</span>`
      : (c.type === 'group' && lm.type !== 'system' ? `<strong>${escapeHtml((lm.sender?.displayName || '').split(' ')[0])}:</strong> ` : '');
    const typeLabel = lm.deletedForEveryone ? '🚫 This message was deleted'
      : lm.type === 'image' ? `📷 ${lm.body || 'Photo'}`
      : lm.type === 'video' ? `🎬 ${lm.body || 'Video'}`
      : lm.type === 'audio' ? '🎤 Voice message'
      : lm.type === 'file' ? `📄 ${lm.mediaName || 'Document'}`
      : lm.type === 'poll' ? `📊 Poll: ${lm.body}`
      : lm.type === 'event' ? `📅 Event: ${lm.body}`
      : lm.type === 'location' ? `📍 ${lm.body || 'Location'}`
      : lm.type === 'contact' ? `👤 ${lm.body}`
      : lm.type === 'sticker' ? 'Sticker'
      : lm.body;
    previewHtml = `${prefix}<span>${escapeHtml(stripMarkdown(typeLabel))}</span>`;
  } else {
    previewHtml = `<span>No messages yet</span>`;
  }

  return `
    <div class="chat-item ${state.activeChatId === c.id ? 'active' : ''} ${c.unreadCount > 0 ? 'unread' : ''}" data-chat-id="${c.id}">
      ${avatarHtml(c, 'md', { online: c.type === 'direct' && c.online })}
      <div class="chat-item-body">
        <div class="chat-item-top">
          <div class="chat-item-name">
            ${escapeHtml(c.name)}
            ${c.peer?.isVerified ? `<span class="verified-badge">${icon('verified')}</span>` : ''}
            ${c.disappearingSeconds > 0 ? `<span title="Disappearing messages" style="color:var(--text-muted);display:inline-flex;width:13px;height:13px">${icon('clock')}</span>` : ''}
          </div>
          <span class="chat-item-time">${formatChatListTime(c.updatedAt)}</span>
        </div>
        <div class="chat-item-bottom">
          <div class="chat-item-preview">${previewHtml}</div>
          <div class="chat-item-meta">
            ${c.mutedUntil > Date.now() ? icon('volumeX') : ''}
            ${c.pinnedAt ? icon('pin') : ''}
            ${c.unreadCount > 0 ? `<span class="unread-pill">${c.unreadCount}</span>` : ''}
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderSettingsSidebar(box) {
  const s = state.user.settings || {};
  box.innerHTML = `
    <div class="list-card" id="set-profile-card" style="border-bottom:1px solid var(--divider);padding:16px">
      ${avatarHtml(state.user, 'lg')}
      <div class="list-card-body">
        <div class="list-card-title">${escapeHtml(state.user.displayName)}</div>
        <div class="list-card-sub">${escapeHtml(state.user.about || 'Hey there! I am using Vibe Chat.')}</div>
      </div>
    </div>
    <div style="padding:14px 18px;border-bottom:1px solid var(--divider)">
      <div class="drawer-section-title">Appearance</div>
      <div class="setting-row">
        <div><strong>Dark mode</strong><span>Switch between warm light &amp; slate dark</span></div>
        <button class="toggle ${s.theme === 'dark' ? 'on' : ''}" id="set-toggle-dark" role="switch" aria-checked="${s.theme === 'dark'}" aria-label="Dark mode"></button>
      </div>
      <div style="margin:10px 0">
        <span style="font-size:12.5px;color:var(--text-secondary);display:block;margin-bottom:8px;font-weight:600">Accent Palette</span>
        <div class="swatch-row">
          ${[['emerald', '#00a884'], ['ocean', '#0284c7'], ['amber', '#d97706'], ['coral', '#e11d48']].map(([k, col]) => `
            <button class="accent-swatch ${s.accent === k ? 'active' : ''}" data-accent-pick="${k}" style="background:${col}" title="${k}"></button>
          `).join('')}
        </div>
      </div>
      <div style="margin:12px 0">
        <span style="font-size:12.5px;color:var(--text-secondary);display:block;margin-bottom:8px;font-weight:600">Chat Wallpaper</span>
        <div class="wallpaper-grid">
          ${[['doodle-warm','Doodle','var(--bg-canvas)'],['forest','Forest','linear-gradient(135deg,#0f766e,#134e4a)'],['ocean','Ocean','linear-gradient(135deg,#0369a1,#1e3a8a)'],['sunset','Sunset','linear-gradient(135deg,#c2410c,#b45309)'],['slate','Dots','#64748b'],['minimal','Solid','#cbd5e1']].map(([k, lbl, bg]) => `
            <button class="wallpaper-tile ${s.wallpaper === k ? 'active' : ''}" data-wp-pick="${k}" style="background:${bg};color:${k === 'doodle-warm' || k === 'minimal' ? 'var(--text-primary)' : '#fff'}">${lbl}</button>
          `).join('')}
        </div>
      </div>
      <div class="setting-row">
        <div><strong>Message Font Size</strong></div>
        <select id="set-font-size" style="padding:5px 10px;border-radius:8px;background:var(--bg-input);border:1px solid var(--border-subtle)">
          <option value="small" ${s.fontSize === 'small' ? 'selected' : ''}>Small</option>
          <option value="medium" ${s.fontSize === 'medium' ? 'selected' : ''}>Medium</option>
          <option value="large" ${s.fontSize === 'large' ? 'selected' : ''}>Large</option>
        </select>
      </div>
      <div class="setting-row">
        <div><strong>Enter sends message</strong><span>Shift+Enter inserts a new line</span></div>
        <button class="toggle ${s.enterToSend !== false ? 'on' : ''}" id="set-toggle-enter" role="switch" aria-checked="${s.enterToSend !== false}" aria-label="Enter sends message"></button>
      </div>
    </div>
    <div style="padding:14px 18px;border-bottom:1px solid var(--divider)">
      <div class="drawer-section-title">Privacy &amp; Security</div>
      <div class="setting-row">
        <div><strong>Read receipts</strong><span>Blue ticks when you view messages</span></div>
        <button class="toggle ${s.readReceipts !== false ? 'on' : ''}" id="set-toggle-receipts" role="switch" aria-checked="${s.readReceipts !== false}" aria-label="Read receipts"></button>
      </div>
      <div class="setting-row">
        <div><strong>Notification sounds</strong><span>Subtle chimes on send &amp; receive</span></div>
        <button class="toggle ${s.soundEnabled !== false ? 'on' : ''}" id="set-toggle-sound" role="switch" aria-checked="${s.soundEnabled !== false}" aria-label="Notification sounds"></button>
      </div>
      <div class="setting-row">
        <div><strong>Chat Lock PIN</strong><span>${state.user.hasChatLockPin ? '4-digit PIN enabled' : 'Not configured yet'}</span></div>
        <button class="btn btn-secondary btn-sm" id="set-pin-btn">${state.user.hasChatLockPin ? 'Change' : 'Set PIN'}</button>
      </div>
    </div>
    <button class="settings-menu-item" id="set-devices-btn"><span class="settings-menu-icon">${icon('monitor')}</span><div><div class="settings-menu-title">Linked Devices</div><div class="settings-menu-desc">Manage active browser sessions</div></div></button>
    <button class="settings-menu-item" id="set-blocked-btn"><span class="settings-menu-icon">${icon('shield')}</span><div><div class="settings-menu-title">Blocked Contacts</div><div class="settings-menu-desc">View or unblock users</div></div></button>
    <button class="settings-menu-item" id="set-storage-btn"><span class="settings-menu-icon">${icon('database')}</span><div><div class="settings-menu-title">Storage &amp; Backup</div><div class="settings-menu-desc">Inspect usage &amp; export JSON backup</div></div></button>
    <button class="settings-menu-item" id="set-shortcuts-btn"><span class="settings-menu-icon">${icon('type')}</span><div><div class="settings-menu-title">Keyboard Shortcuts</div><div class="settings-menu-desc">Navigate faster</div></div></button>
    <button class="settings-menu-item" id="set-logout-btn" style="color:var(--text-danger)"><span class="settings-menu-icon" style="color:var(--text-danger)">${icon('logOut')}</span><div><div class="settings-menu-title">Log out</div><div class="settings-menu-desc">Signed in as @${escapeHtml(state.user.username)}</div></div></button>
  `;

  const savePref = async (patch) => {
    const res = await apiFetch('/api/me/settings', { method: 'PATCH', body: patch }, state.token);
    state.user.settings = res.settings;
    applyUserSettings(res.settings);
    renderSettingsSidebar(box);
  };

  box.querySelector('#set-profile-card').onclick = () => openProfileModal(ctx);
  box.querySelector('#set-toggle-dark').onclick = () => savePref({ theme: s.theme === 'dark' ? 'light' : 'dark' });
  box.querySelector('#set-toggle-enter').onclick = () => savePref({ enterToSend: !(s.enterToSend !== false) });
  box.querySelector('#set-toggle-receipts').onclick = () => savePref({ readReceipts: !(s.readReceipts !== false) });
  box.querySelector('#set-toggle-sound').onclick = () => savePref({ soundEnabled: !(s.soundEnabled !== false) });
  box.querySelector('#set-font-size').onchange = (e) => savePref({ fontSize: e.target.value });
  box.querySelectorAll('[data-accent-pick]').forEach(btn => btn.onclick = () => savePref({ accent: btn.dataset.accentPick }));
  box.querySelectorAll('[data-wp-pick]').forEach(btn => btn.onclick = () => savePref({ wallpaper: btn.dataset.wpPick }));
  box.querySelector('#set-pin-btn').onclick = () => openPinPromptModal(ctx, { title: 'Set Chat Lock PIN', mode: 'setup', onSuccess: () => renderSettingsSidebar(box) });
  box.querySelector('#set-devices-btn').onclick = openLinkedDevicesModal;
  box.querySelector('#set-blocked-btn').onclick = openBlockedContactsModal;
  box.querySelector('#set-storage-btn').onclick = openStorageModal;
  box.querySelector('#set-shortcuts-btn').onclick = openShortcutsModal;
  box.querySelector('#set-logout-btn').onclick = logout;
}

// ---------------- ACTIVE CHAT VIEW ----------------
async function openChat(chatId) {
  state.activeChatId = chatId;
  state.replyTo = null;
  state.editingMessage = null;
  state.emojiOpen = false;
  state.drawerMode = null;
  document.getElementById('emoji-drawer').classList.add('hidden');
  document.getElementById('right-drawer').classList.add('hidden');
  document.getElementById('empty-state').classList.add('hidden');
  document.getElementById('chat-view').classList.remove('hidden');
  document.getElementById('app-shell').classList.add('mobile-chat-open');

  renderChatHeader();
  renderComposer();
  renderReplyBar();
  renderSidebarContent();

  try {
    const res = await apiFetch(`/api/chats/${chatId}/messages`, {}, state.token);
    state.messages = res.messages || [];
    renderMessages(true);
    renderPinnedBanner();
    await apiFetch(`/api/chats/${chatId}/read`, { method: 'POST' }, state.token);
    const localChat = getChatById(chatId);
    if (localChat) localChat.unreadCount = 0;
    updateRailBadges();
    renderSidebarContent();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function renderChatHeader() {
  const hdr = document.getElementById('chat-header');
  const chat = getChatById(state.activeChatId);
  if (!hdr || !chat) return;

  const typingObj = state.typingByChat[chat.id];
  const typingList = typingObj ? Object.values(typingObj) : [];
  let sub = '';
  let isTyping = false;
  if (typingList.length > 0) {
    isTyping = true;
    sub = chat.type === 'group'
      ? `${typingList[0].displayName} is ${typingList[0].mode === 'audio' ? 'recording audio...' : 'typing...'}`
      : typingList[0].mode === 'audio' ? 'recording audio...' : 'typing...';
  } else if (chat.type === 'self') {
    sub = 'Message yourself · Saved notes & files';
  } else if (chat.type === 'channel') {
    sub = `Broadcast Channel · ${chat.memberCount} followers`;
  } else if (chat.type === 'group') {
    sub = chat.members.slice(0, 4).map(m => m.id === state.user.id ? 'You' : m.displayName.split(' ')[0]).join(', ') + (chat.memberCount > 4 ? ` +${chat.memberCount - 4}` : '');
  } else {
    sub = chat.online ? 'online' : formatRelativeTime(chat.peer?.lastSeen);
  }

  hdr.innerHTML = `
    <div class="chat-header-left" id="ch-hdr-info">
      <button class="icon-btn chat-back-btn" id="ch-back-btn" aria-label="Back">${icon('arrowLeft')}</button>
      ${avatarHtml(chat, 'md', { online: chat.type === 'direct' && chat.online })}
      <div class="chat-header-info">
        <div class="chat-header-title">
          ${escapeHtml(chat.name)}
          ${(chat.peer?.isVerified || chat.type === 'channel') ? `<span class="verified-badge">${icon('verified')}</span>` : ''}
          ${chat.disappearingSeconds > 0 ? `<span title="Disappearing messages active" style="display:inline-flex;width:14px;height:14px;color:var(--accent)">${icon('clock')}</span>` : ''}
        </div>
        <div class="chat-header-sub ${isTyping ? 'typing' : ''}">${escapeHtml(sub)}</div>
      </div>
    </div>
    <div class="chat-header-actions">
      ${(chat.type === 'direct' || chat.type === 'group') ? `
        <button class="icon-btn" id="ch-video-call" title="Video call">${icon('video')}</button>
        <button class="icon-btn" id="ch-voice-call" title="Voice call">${icon('phone')}</button>
      ` : ''}
      <button class="icon-btn" id="ch-search-btn" title="Search in chat">${icon('search')}</button>
      <button class="icon-btn" id="ch-more-btn" title="More options">${icon('moreVertical')}</button>
    </div>
  `;

  hdr.querySelector('#ch-back-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    document.getElementById('app-shell').classList.remove('mobile-chat-open');
  });
  hdr.querySelector('#ch-hdr-info').onclick = () => openRightDrawer('info');
  hdr.querySelector('#ch-search-btn').onclick = () => openRightDrawer('search');
  hdr.querySelector('#ch-voice-call')?.addEventListener('click', () => launchCall(chat, 'voice'));
  hdr.querySelector('#ch-video-call')?.addEventListener('click', () => launchCall(chat, 'video'));
  hdr.querySelector('#ch-more-btn').onclick = (e) => openChatContextMenu(e.clientX, e.clientY, chat.id, e.currentTarget);
}

function launchCall(chat, type) {
  const peer = chat.type === 'direct' ? chat.peer : null;
  const isDemoBot = !peer || peer.role === 'bot' || !peer.online;
  callManager.startCall({ chatId: chat.id, peer: peer || { displayName: chat.name, avatarUrl: chat.avatarUrl, avatarColor: chat.avatarColor }, type, isDemoBot });
}

function renderPinnedBanner() {
  const banner = document.getElementById('pinned-banner');
  const pinned = state.messages.filter(m => m.isPinned && !m.deletedForEveryone);
  if (!pinned.length) {
    banner.classList.add('hidden');
    return;
  }
  const current = pinned[state.pinnedCursor % pinned.length];
  banner.classList.remove('hidden');
  banner.innerHTML = `
    <span style="color:var(--accent);display:flex;width:16px;height:16px">${icon('pin')}</span>
    <div class="pinned-banner-bar"></div>
    <div class="pinned-banner-text">
      <span class="pinned-banner-label">Pinned message ${pinned.length > 1 ? `(${(state.pinnedCursor % pinned.length) + 1}/${pinned.length})` : ''}</span>
      ${escapeHtml(current.body || `[${current.type}]`)}
    </div>
    <button id="unpin-banner-btn" class="icon-btn" style="width:28px;height:28px" title="Unpin">${icon('x')}</button>
  `;
  banner.onclick = () => {
    scrollToMessage(current.id);
    state.pinnedCursor++;
    if (pinned.length > 1) renderPinnedBanner();
  };
  banner.querySelector('#unpin-banner-btn').onclick = async (e) => {
    e.stopPropagation();
    await apiFetch(`/api/messages/${current.id}/pin`, { method: 'POST' }, state.token);
  };
}

function renderMessages(scrollBottom = false) {
  const container = document.getElementById('messages-container');
  const chat = getChatById(state.activeChatId);
  if (!container || !chat) return;
  const wasNearBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 120;

  let html = '';
  let lastDay = '';
  let lastSender = null;

  for (const m of state.messages) {
    const dayStr = new Date(m.createdAt).toDateString();
    if (dayStr !== lastDay) {
      html += `<div class="date-divider">${formatDateDivider(m.createdAt)}</div>`;
      lastDay = dayStr;
      lastSender = null;
    }
    if (m.type === 'system') {
      html += `<div class="system-msg">${escapeHtml(m.body)}</div>`;
      lastSender = null;
      continue;
    }
    const isOut = m.senderId === state.user.id;
    const newSender = lastSender !== m.senderId;
    lastSender = m.senderId;
    html += renderMessageBubbleHtml(m, isOut, newSender, chat);
  }

  container.innerHTML = html || `<div class="system-msg">Messages are persisted locally in SQLite. Say hi to kick off the conversation!</div>`;
  bindMessageEvents(container);

  if (scrollBottom || wasNearBottom) {
    container.scrollTop = container.scrollHeight;
  }
}

function appendOrRenderMessages(scrollBottom) {
  renderMessages(scrollBottom);
}

function renderMessageBubbleHtml(m, isOut, newSender, chat) {
  const showSenderName = chat.type === 'group' && !isOut && newSender;
  const ticks = isOut && chat.type !== 'self' && chat.type !== 'channel'
    ? `<span class="tick-${m.status}" style="display:inline-flex">${m.status === 'sent' ? icon('check') : icon('checkDouble')}</span>`
    : '';
  const metaHtml = `
    <span class="msg-meta">
      ${m.starred ? `<span class="star-ind">${icon('starFill')}</span>` : ''}
      ${m.isPinned ? icon('pin') : ''}
      ${m.expiresAt ? `<span title="Disappearing message">${icon('clock')}</span>` : ''}
      ${m.editedAt && !m.deletedForEveryone ? '<span>edited</span>' : ''}
      <span>${formatTime(m.createdAt)}</span>
      ${ticks}
    </span>
  `;

  let bodyHtml = '';
  if (m.deletedForEveryone) {
    bodyHtml = `<div class="msg-text">🚫 This message was deleted ${metaHtml}</div>`;
  } else if (m.type === 'sticker') {
    bodyHtml = `<div>${stickerSvgById(m.metadata?.stickerId)}<div style="text-align:right">${metaHtml}</div></div>`;
  } else if (m.type === 'image' || m.type === 'video') {
    if (m.viewOnce) {
      bodyHtml = `
        <button class="view-once-card ${m.viewOnceOpened ? 'opened' : ''}" data-open-vo="${m.id}">
          <span>${m.viewOnceOpened ? '◯ Opened' : '① View once photo'}</span>
        </button>
        ${metaHtml}
      `;
    } else {
      bodyHtml = `
        <div class="msg-media-img" data-lightbox-id="${m.id}">
          ${m.type === 'video'
            ? `<video src="${escapeHtml(m.mediaUrl)}" controls playsinline preload="metadata"></video>`
            : `<img src="${escapeHtml(m.mediaUrl)}" alt="${escapeHtml(m.body || 'Photo')}" loading="lazy" />`}
        </div>
        ${m.body ? `<div class="msg-text">${formatWhatsAppText(m.body)} ${metaHtml}</div>` : metaHtml}
      `;
    }
  } else if (m.type === 'audio') {
    const wf = Array.isArray(m.metadata?.waveform) && m.metadata.waveform.length
      ? m.metadata.waveform
      : [24, 46, 72, 54, 88, 60, 38, 68, 92, 56, 40, 74, 82, 48, 30, 58, 76, 42, 28, 64, 52, 34, 22, 48];
    const isPlaying = state.playingVoice?.msgId === m.id;
    const pct = isPlaying ? state.playingVoice.pct : 0;
    const speed = isPlaying ? state.playingVoice.speed : 1;
    bodyHtml = `
      <div class="voice-player" data-voice-id="${m.id}">
        <button class="voice-play-btn" data-play-voice="${m.id}">${icon(isPlaying ? 'pause' : 'play')}</button>
        <div style="flex:1;min-width:0">
          <div class="voice-bars">
            ${wf.map((h, i) => `<div class="voice-bar ${(i / wf.length) * 100 < pct ? 'active' : ''}" style="height:${Math.max(4, Math.round((h / 100) * 26))}px"></div>`).join('')}
          </div>
          <div class="voice-foot">
            <span>${formatDuration(m.mediaDuration || 12)}</span>
            <button class="voice-speed-btn" data-speed-voice="${m.id}">${speed}x</button>
          </div>
        </div>
      </div>
      ${metaHtml}
    `;
  } else if (m.type === 'file') {
    const ext = (m.mediaName || 'FILE').split('.').pop().slice(0, 4);
    bodyHtml = `
      <a class="msg-doc-card" href="${escapeHtml(m.mediaUrl)}" download="${escapeHtml(m.mediaName || 'file')}" style="text-decoration:none;color:inherit">
        <div class="doc-icon-box">${escapeHtml(ext)}</div>
        <div class="doc-info"><div class="doc-name">${escapeHtml(m.mediaName || 'Document')}</div><div class="doc-size">${formatBytes(m.mediaSize)}</div></div>
        <span style="color:var(--accent)">${icon('download')}</span>
      </a>
      ${m.body ? `<div class="msg-text">${formatWhatsAppText(m.body)} ${metaHtml}</div>` : metaHtml}
    `;
  } else if (m.type === 'poll' && m.poll) {
    const total = Math.max(1, m.poll.totalVoters);
    bodyHtml = `
      <div class="poll-card">
        <div class="poll-question">${escapeHtml(m.poll.question)}</div>
        <div class="poll-hint">${m.poll.allowMultiple ? 'Select one or more' : 'Select one'} · ${m.poll.totalVoters} vote(s)</div>
        ${m.poll.options.map(opt => {
          const pct = Math.round((opt.votes / total) * 100);
          return `
            <button class="poll-option ${opt.votedByMe ? 'voted' : ''}" data-vote-msg="${m.id}" data-vote-idx="${opt.index}">
              <div class="poll-opt-top">
                <span class="poll-check">${opt.votedByMe ? '✓' : ''}</span>
                <span>${escapeHtml(opt.label)}</span>
                <span class="poll-opt-count">${opt.votes} (${m.poll.totalVoters ? pct : 0}%)</span>
              </div>
              <div class="poll-track"><div class="poll-fill" style="width:${m.poll.totalVoters ? pct : 0}%"></div></div>
            </button>
          `;
        }).join('')}
        ${metaHtml}
      </div>
    `;
  } else if (m.type === 'event' && m.event) {
    const dt = m.event.dateTime ? new Date(m.event.dateTime) : null;
    const month = dt && !isNaN(dt) ? dt.toLocaleString([], { month: 'short' }) : 'EVT';
    const day = dt && !isNaN(dt) ? dt.getDate() : '•';
    bodyHtml = `
      <div class="event-card">
        <div class="event-header">
          <div class="event-cal-icon"><small>${month}</small><strong>${day}</strong></div>
          <div>
            <div class="event-title">${escapeHtml(m.event.title)}</div>
            <div class="event-meta">${dt && !isNaN(dt) ? dt.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : ''}</div>
            ${m.event.location ? `<div class="event-meta">📍 ${escapeHtml(m.event.location)}</div>` : ''}
          </div>
        </div>
        ${m.event.description ? `<div style="font-size:12.5px;color:var(--text-secondary)">${escapeHtml(m.event.description)}</div>` : ''}
        <div class="event-rsvp-row">
          ${[['going', 'Going'], ['maybe', 'Maybe'], ['declined', "Can't"]].map(([k, lbl]) => `
            <button class="rsvp-btn ${m.event.myRsvp === k ? 'active' : ''}" data-rsvp-msg="${m.id}" data-rsvp-val="${k}">${lbl}</button>
          `).join('')}
        </div>
        <div class="event-summary">${m.event.going.length} going · ${m.event.maybe.length} maybe · ${m.event.declined.length} declined ${metaHtml}</div>
      </div>
    `;
  } else if (m.type === 'location') {
    const md = m.metadata || {};
    bodyHtml = `
      <div class="location-card">
        <div class="location-map-preview"><div class="location-pin"></div></div>
        <div class="location-info">
          <div class="location-label">${escapeHtml(md.label || m.body || 'Shared Location')}</div>
          <div class="location-coords">${escapeHtml(md.address || `${md.lat || 0}, ${md.lng || 0}`)}</div>
          <a href="https://maps.google.com/?q=${md.lat || 12.9716},${md.lng || 77.5946}" target="_blank" rel="noopener" style="font-size:12px;font-weight:600">Open in Maps ↗</a>
          ${metaHtml}
        </div>
      </div>
    `;
  } else if (m.type === 'contact') {
    const md = m.metadata || {};
    bodyHtml = `
      <div>
        <div class="contact-card">
          ${avatarHtml({ displayName: md.displayName || m.body, avatarUrl: md.avatarUrl || '' }, 'md')}
          <div><strong style="font-size:14px">${escapeHtml(md.displayName || m.body)}</strong><div style="font-size:12px;color:var(--text-secondary)">${escapeHtml(md.phone || '')}</div></div>
        </div>
        <div class="contact-card-actions">
          <button data-msg-contact="${escapeHtml(md.userId || '')}">Message</button>
        </div>
        ${metaHtml}
      </div>
    `;
  } else {
    const url = extractFirstUrl(m.body);
    let linkCard = '';
    if (url) {
      try {
        const host = new URL(url).hostname;
        linkCard = `<a class="link-preview" href="${escapeHtml(url)}" target="_blank" rel="noopener" style="text-decoration:none"><span style="color:var(--accent)">${icon('link')}</span><div><strong>${escapeHtml(host)}</strong><span>${escapeHtml(url.slice(0, 48))}</span></div></a>`;
      } catch { /* ignore */ }
    }
    bodyHtml = `<div class="msg-text">${formatWhatsAppText(m.body)} ${metaHtml}</div>${linkCard}`;
  }

  // Group reactions by emoji
  const reactMap = new Map();
  for (const r of (m.reactions || [])) {
    if (!reactMap.has(r.emoji)) reactMap.set(r.emoji, { emoji: r.emoji, count: 0, mine: false, names: [] });
    const b = reactMap.get(r.emoji);
    b.count++;
    if (r.userId === state.user.id) b.mine = true;
    b.names.push(r.displayName);
  }
  const reactionsHtml = reactMap.size > 0
    ? `<div class="msg-reactions">${Array.from(reactMap.values()).map(r => `<button class="reaction-pill ${r.mine ? 'mine' : ''}" data-react-msg="${m.id}" data-react-emoji="${r.emoji}" title="${escapeHtml(r.names.join(', '))}">${r.emoji} ${r.count > 1 ? `<span>${r.count}</span>` : ''}</button>`).join('')}</div>`
    : '';

  const replyQuoteHtml = m.replyTo && !m.deletedForEveryone
    ? `<div class="msg-reply-quote" data-scroll-ref="${m.replyTo.id}">
         <div class="msg-reply-quote-body">
           <div class="msg-reply-quote-name">${escapeHtml(m.replyTo.senderName)}</div>
           <div class="msg-reply-quote-text">${escapeHtml(m.replyTo.body || `[${m.replyTo.type}]`)}</div>
         </div>
       </div>`
    : '';

  const actionsBar = !m.deletedForEveryone ? `
    <div class="msg-actions-hover">
      ${QUICK_REACTIONS.slice(0, 4).map(em => `<button class="msg-action-mini" data-react-msg="${m.id}" data-react-emoji="${em}" title="React ${em}">${em}</button>`).join('')}
      <button class="msg-action-mini" data-reply-msg="${m.id}" title="Reply">${icon('reply')}</button>
      <button class="msg-action-mini" data-menu-msg="${m.id}" title="More">${icon('chevronDown')}</button>
    </div>
  ` : '';

  return `
    <div class="msg-row ${isOut ? 'out' : 'in'} ${newSender ? 'new-sender' : ''}" data-msg-id="${m.id}">
      <div class="msg-bubble-outer">
        <div class="msg-bubble ${m.deletedForEveryone ? 'deleted' : ''} ${m.type === 'sticker' ? 'sticker-bubble' : ''}">
          ${actionsBar}
          ${m.isForwarded && !m.deletedForEveryone ? `<div class="msg-forwarded">${icon('forward')} Forwarded</div>` : ''}
          ${showSenderName ? `<div class="msg-sender-name" style="color:${senderColor(m.senderId)}">${escapeHtml(m.sender?.displayName || 'Member')}</div>` : ''}
          ${replyQuoteHtml}
          ${bodyHtml}
        </div>
      </div>
      ${reactionsHtml}
    </div>
  `;
}

function bindMessageEvents(container) {
  container.querySelectorAll('[data-react-msg]').forEach(btn => {
    btn.onclick = () => apiFetch(`/api/messages/${btn.dataset.reactMsg}/react`, { method: 'POST', body: { emoji: btn.dataset.reactEmoji } }, state.token);
  });
  container.querySelectorAll('[data-reply-msg]').forEach(btn => {
    btn.onclick = () => {
      const m = state.messages.find(x => x.id === btn.dataset.replyMsg);
      if (m) { state.replyTo = m; state.editingMessage = null; renderReplyBar(); document.getElementById('composer-input')?.focus(); }
    };
  });
  container.querySelectorAll('[data-menu-msg]').forEach(btn => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const r = btn.getBoundingClientRect();
      openMessageContextMenu(r.left, r.bottom + 4, btn.dataset.menuMsg);
    };
  });
  container.querySelectorAll('.msg-bubble').forEach(el => {
    el.oncontextmenu = (e) => {
      const id = el.closest('[data-msg-id]')?.dataset.msgId;
      if (!id) return;
      e.preventDefault();
      openMessageContextMenu(e.clientX, e.clientY, id);
    };
  });
  container.querySelectorAll('[data-scroll-ref]').forEach(el => el.onclick = () => scrollToMessage(el.dataset.scrollRef));
  container.querySelectorAll('[data-lightbox-id]').forEach(el => {
    el.onclick = () => {
      const m = state.messages.find(x => x.id === el.dataset.lightboxId);
      if (m) openLightbox({ url: m.mediaUrl, mime: m.mediaMime, caption: m.body, name: m.mediaName });
    };
  });
  container.querySelectorAll('[data-open-vo]').forEach(btn => {
    btn.onclick = async () => {
      const m = state.messages.find(x => x.id === btn.dataset.openVo);
      if (!m || (m.viewOnceOpened && m.senderId !== state.user.id)) return;
      try {
        const res = await apiFetch(`/api/messages/${m.id}/open-view-once`, { method: 'POST' }, state.token);
        openLightbox({ url: res.mediaUrl, caption: 'View once photo — closed after viewing', name: 'View Once' });
      } catch (err) { showToast(err.message, 'error'); }
    };
  });
  container.querySelectorAll('[data-vote-msg]').forEach(btn => {
    btn.onclick = () => apiFetch(`/api/messages/${btn.dataset.voteMsg}/vote`, { method: 'POST', body: { optionIndex: Number(btn.dataset.voteIdx) } }, state.token);
  });
  container.querySelectorAll('[data-rsvp-msg]').forEach(btn => {
    btn.onclick = () => apiFetch(`/api/messages/${btn.dataset.rsvpMsg}/rsvp`, { method: 'POST', body: { status: btn.dataset.rsvpVal } }, state.token);
  });
  container.querySelectorAll('[data-msg-contact]').forEach(btn => {
    btn.onclick = async () => {
      if (!btn.dataset.msgContact) return;
      const res = await apiFetch('/api/chats/direct', { method: 'POST', body: { userId: btn.dataset.msgContact } }, state.token);
      await loadAll();
      openChat(res.chat.id);
    };
  });
  container.querySelectorAll('[data-play-voice]').forEach(btn => {
    btn.onclick = () => toggleVoicePlayback(btn.dataset.playVoice);
  });
  container.querySelectorAll('[data-speed-voice]').forEach(btn => {
    btn.onclick = () => {
      const speeds = [1, 1.5, 2];
      const cur = state.playingVoice?.msgId === btn.dataset.speedVoice ? state.playingVoice.speed : 1;
      const next = speeds[(speeds.indexOf(cur) + 1) % speeds.length];
      if (state.playingVoice?.msgId === btn.dataset.speedVoice) {
        state.playingVoice.speed = next;
        if (state.playingVoice.audioEl) state.playingVoice.audioEl.playbackRate = next;
      }
      btn.textContent = `${next}x`;
    };
  });
}

function toggleVoicePlayback(msgId) {
  const m = state.messages.find(x => x.id === msgId);
  if (!m) return;
  if (state.playingVoice?.msgId === msgId) {
    clearInterval(state.playingVoice.timer);
    state.playingVoice.audioEl?.pause();
    state.playingVoice = null;
    return renderMessages();
  }
  if (state.playingVoice) {
    clearInterval(state.playingVoice.timer);
    state.playingVoice.audioEl?.pause();
  }
  const dur = Math.max(2, Number(m.mediaDuration) || 12);
  let audioEl = null;
  if (m.mediaUrl) {
    audioEl = new Audio(m.mediaUrl);
    audioEl.play().catch(() => {});
  }
  state.playingVoice = { msgId, pct: 0, speed: 1, audioEl, timer: null };
  state.playingVoice.timer = setInterval(() => {
    if (!state.playingVoice) return;
    state.playingVoice.pct += (100 / (dur * 10)) * state.playingVoice.speed;
    if (state.playingVoice.pct >= 100) {
      clearInterval(state.playingVoice.timer);
      state.playingVoice.audioEl?.pause();
      state.playingVoice = null;
    }
    renderMessages();
  }, 100);
  renderMessages();
}

function scrollToMessage(msgId) {
  const el = document.querySelector(`[data-msg-id="${msgId}"]`);
  if (!el) return showToast('Message not in current window', 'info');
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  el.classList.remove('highlight');
  void el.offsetWidth;
  el.classList.add('highlight');
}

// ---------------- COMPOSER & VOICE RECORDER ----------------
function renderReplyBar() {
  const bar = document.getElementById('reply-preview-bar');
  if (!state.replyTo && !state.editingMessage) {
    bar.classList.add('hidden');
    return;
  }
  const target = state.editingMessage || state.replyTo;
  bar.classList.remove('hidden');
  bar.innerHTML = `
    <div class="reply-preview-inner">
      <strong>${state.editingMessage ? 'Editing message' : escapeHtml(target.sender?.displayName || 'Message')}</strong>
      <span>${escapeHtml(target.body || `[${target.type}]`)}</span>
    </div>
    <button id="rb-cancel" class="icon-btn" aria-label="Cancel">${icon('x')}</button>
  `;
  bar.querySelector('#rb-cancel').onclick = () => {
    state.replyTo = null;
    state.editingMessage = null;
    const inp = document.getElementById('composer-input');
    if (inp) inp.value = '';
    renderReplyBar();
  };
}

function renderComposer() {
  const box = document.getElementById('chat-composer');
  const chat = getChatById(state.activeChatId);
  if (!box || !chat) return;

  if (chat.type === 'channel' && chat.myRole !== 'owner') {
    box.innerHTML = `
      <div class="composer-readonly">
        <span>${chat.isMember ? 'Only channel admins can post updates.' : 'Follow this channel to get updates in your feed.'}</span>
        <button id="comp-follow-btn" class="btn ${chat.isMember ? 'btn-secondary' : 'btn-primary'} btn-sm">${chat.isMember ? 'Unfollow' : 'Follow Channel'}</button>
      </div>
    `;
    box.querySelector('#comp-follow-btn').onclick = async () => {
      await apiFetch(`/api/channels/${chat.id}/follow`, { method: 'POST' }, state.token);
      await loadChatsOnly();
      renderComposer();
    };
    return;
  }

  if (chat.onlyAdminsSend && !['owner', 'admin'].includes(chat.myRole)) {
    box.innerHTML = `<div class="composer-readonly">${icon('lock')} Only admins can send messages in this group.</div>`;
    return;
  }

  if (chat.isBlocked) {
    box.innerHTML = `<div class="composer-readonly"><span>You blocked this contact.</span><button id="comp-unblock" class="btn btn-secondary btn-sm">Unblock</button></div>`;
    box.querySelector('#comp-unblock').onclick = async () => {
      await apiFetch(`/api/contacts/${chat.peer.id}/block`, { method: 'POST', body: { blocked: false } }, state.token);
      await loadAll();
      renderComposer();
    };
    return;
  }

  if (state.recording) {
    box.innerHTML = `
      <button class="icon-btn" id="rec-cancel" title="Cancel" style="color:var(--text-danger)">${icon('trash')}</button>
      <div class="recording-bar">
        <span class="rec-dot"></span>
        <strong style="font-size:14px">${formatDuration(state.recording.seconds)}</strong>
        <span style="font-size:12.5px;color:var(--text-muted)">${state.recording.simulated ? 'Recording voice note (simulated)...' : 'Recording audio...'}</span>
      </div>
      <button class="composer-send-btn" id="rec-send" title="Send voice note">${icon('send')}</button>
    `;
    box.querySelector('#rec-cancel').onclick = stopRecordingCancel;
    box.querySelector('#rec-send').onclick = stopRecordingAndSend;
    return;
  }

  const initialVal = state.editingMessage ? state.editingMessage.body : (chat.draft || '');
  box.innerHTML = `
    <div class="composer-input-wrap">
      <button class="icon-btn" id="comp-emoji-btn" style="width:34px;height:34px" title="Emoji &amp; Stickers">${icon('smile')}</button>
      <button class="icon-btn" id="comp-attach-btn" style="width:34px;height:34px" title="Attach">${icon('paperclip')}</button>
      <button class="icon-btn" id="comp-fmt-btn" style="width:34px;height:34px" title="Formatting">${icon('type')}</button>
      <textarea id="composer-input" class="composer-input" rows="1" placeholder="Type a message...">${escapeHtml(initialVal)}</textarea>
    </div>
    <button id="composer-action-btn" class="composer-send-btn" title="Send or Record">${icon(initialVal.trim() ? 'send' : 'mic')}</button>
  `;

  const inp = box.querySelector('#composer-input');
  const actionBtn = box.querySelector('#composer-action-btn');
  let typingTimeout = null;
  let draftTimeout = null;

  const autoResize = () => {
    inp.style.height = 'auto';
    inp.style.height = `${Math.min(inp.scrollHeight, 120)}px`;
    actionBtn.innerHTML = icon(inp.value.trim() ? 'send' : 'mic');
  };
  autoResize();

  inp.oninput = () => {
    autoResize();
    state.socket?.emit('typing:start', { chatId: chat.id, mode: 'text' });
    clearTimeout(typingTimeout);
    typingTimeout = setTimeout(() => state.socket?.emit('typing:stop', { chatId: chat.id }), 1600);
    clearTimeout(draftTimeout);
    draftTimeout = setTimeout(() => {
      chat.draft = inp.value;
      apiFetch(`/api/chats/${chat.id}/preferences`, { method: 'PATCH', body: { draft: inp.value } }, state.token).catch(() => {});
    }, 500);
  };

  inp.onkeydown = (e) => {
    const enterSends = state.user.settings?.enterToSend !== false;
    if (e.key === 'Enter' && !e.shiftKey && enterSends) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const handleSubmit = async () => {
    const text = inp.value.trim();
    if (!text) return startRecording();
    clearTimeout(draftTimeout);
    clearTimeout(typingTimeout);
    inp.value = '';
    chat.draft = '';
    apiFetch(`/api/chats/${chat.id}/preferences`, { method: 'PATCH', body: { draft: '' } }, state.token).catch(() => {});
    autoResize();
    state.socket?.emit('typing:stop', { chatId: chat.id });

    if (state.editingMessage) {
      const targetId = state.editingMessage.id;
      state.editingMessage = null;
      renderReplyBar();
      await apiFetch(`/api/messages/${targetId}`, { method: 'PATCH', body: { body: text } }, state.token);
      showToast('Message edited');
    } else {
      await sendMessage(chat.id, { type: 'text', body: text, replyToId: state.replyTo?.id || null });
      state.replyTo = null;
      renderReplyBar();
    }
  };

  actionBtn.onclick = handleSubmit;
  box.querySelector('#comp-emoji-btn').onclick = () => { hidePopovers(); state.emojiOpen = !state.emojiOpen; renderEmojiDrawer(); };
  box.querySelector('#comp-fmt-btn').onclick = () => {
    state.fmtBarOpen = !state.fmtBarOpen;
    document.getElementById('formatting-bar').classList.toggle('hidden', !state.fmtBarOpen);
  };
  box.querySelector('#comp-attach-btn').onclick = (e) => { state.emojiOpen = false; document.getElementById('emoji-drawer').classList.add('hidden'); openAttachPopover(e.currentTarget, chat.id); };
}

async function sendMessage(chatId, payload) {
  try {
    const res = await apiFetch(`/api/chats/${chatId}/messages`, { method: 'POST', body: payload }, state.token);
    if (state.user.settings?.soundEnabled) playChime('send');
    if (chatId === state.activeChatId && !state.messages.some(m => m.id === res.message.id)) {
      state.messages.push(res.message);
      renderMessages(true);
    }
    loadChatsOnly();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function startRecording() {
  const rec = { mediaRecorder: null, chunks: [], seconds: 0, timer: null, simulated: false };
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mr = new MediaRecorder(stream);
    mr.ondataavailable = (e) => { if (e.data.size > 0) rec.chunks.push(e.data); };
    mr.start();
    rec.mediaRecorder = mr;
    rec.stream = stream;
  } catch {
    rec.simulated = true;
  }
  state.socket?.emit('typing:start', { chatId: state.activeChatId, mode: 'audio' });
  rec.timer = setInterval(() => {
    rec.seconds++;
    const lbl = document.querySelector('.recording-bar strong');
    if (lbl) lbl.textContent = formatDuration(rec.seconds);
  }, 1000);
  state.recording = rec;
  renderComposer();
}

function stopRecordingCancel() {
  if (!state.recording) return;
  clearInterval(state.recording.timer);
  state.recording.stream?.getTracks().forEach(t => t.stop());
  state.socket?.emit('typing:stop', { chatId: state.activeChatId });
  state.recording = null;
  renderComposer();
}

async function stopRecordingAndSend() {
  const rec = state.recording;
  if (!rec) return;
  const duration = Math.max(1, rec.seconds);
  clearInterval(rec.timer);
  state.socket?.emit('typing:stop', { chatId: state.activeChatId });
  const chatId = state.activeChatId;
  const waveform = Array.from({ length: 28 }, () => 18 + Math.round(Math.random() * 76));

  if (rec.simulated || !rec.mediaRecorder) {
    state.recording = null;
    renderComposer();
    await sendMessage(chatId, { type: 'audio', body: 'Voice note', mediaDuration: duration, metadata: { simulated: true, waveform } });
    return;
  }
  rec.mediaRecorder.onstop = async () => {
    const blob = new Blob(rec.chunks, { type: 'audio/webm' });
    rec.stream?.getTracks().forEach(t => t.stop());
    const fd = new FormData();
    fd.append('file', blob, `voice-${Date.now()}.webm`);
    try {
      const up = await apiFetch('/api/upload', { method: 'POST', body: fd }, state.token);
      await sendMessage(chatId, { type: 'audio', body: 'Voice note', mediaUrl: up.url, mediaName: up.name, mediaSize: up.size, mediaMime: up.mime, mediaDuration: duration, metadata: { waveform } });
    } catch (err) { showToast(err.message, 'error'); }
  };
  rec.mediaRecorder.stop();
  state.recording = null;
  renderComposer();
}

function renderEmojiDrawer() {
  const drawer = document.getElementById('emoji-drawer');
  drawer.classList.toggle('hidden', !state.emojiOpen);
  if (!state.emojiOpen) return;
  drawer.innerHTML = `
    <div class="emoji-tabs">
      <button class="emoji-tab ${state.emojiTab === 'emoji' ? 'active' : ''}" data-et="emoji">Emojis</button>
      <button class="emoji-tab ${state.emojiTab === 'stickers' ? 'active' : ''}" data-et="stickers">Stickers</button>
      <button class="icon-btn" id="ed-close" aria-label="Close emoji drawer" style="margin-left:auto;width:30px;height:30px">${icon('x')}</button>
    </div>
    ${state.emojiTab === 'emoji'
      ? `<div class="emoji-grid scroll-area">${EMOJI_LIST.map(em => `<button class="emoji-cell" data-ins-emoji="${em}">${em}</button>`).join('')}</div>`
      : `<div class="sticker-grid scroll-area">${STICKERS.map(st => `<button class="sticker-item" data-send-sticker="${st.id}" title="${escapeHtml(st.label)}">${st.svg}</button>`).join('')}</div>`}
  `;
  drawer.querySelector('#ed-close').onclick = () => { state.emojiOpen = false; drawer.classList.add('hidden'); };
  drawer.querySelectorAll('[data-et]').forEach(btn => btn.onclick = () => { state.emojiTab = btn.dataset.et; renderEmojiDrawer(); });
  drawer.querySelectorAll('[data-ins-emoji]').forEach(btn => {
    btn.onclick = () => {
      const inp = document.getElementById('composer-input');
      if (inp) {
        inp.value += btn.dataset.insEmoji;
        inp.dispatchEvent(new Event('input'));
        inp.focus();
      }
    };
  });
  drawer.querySelectorAll('[data-send-sticker]').forEach(btn => {
    btn.onclick = async () => {
      await sendMessage(state.activeChatId, { type: 'sticker', body: 'Sticker', metadata: { stickerId: btn.dataset.sendSticker } });
      state.emojiOpen = false;
      drawer.classList.add('hidden');
    };
  });
}

// ---------------- CONTEXT MENUS & POPOVERS ----------------
function hidePopovers() {
  document.getElementById('context-menu')?.classList.add('hidden');
  document.getElementById('popover-root')?.classList.add('hidden');
}

function positionFloating(el, x, y) {
  el.classList.remove('hidden');
  const rect = el.getBoundingClientRect();
  const left = Math.min(Math.max(8, x), window.innerWidth - rect.width - 10);
  const top = Math.min(Math.max(8, y), window.innerHeight - rect.height - 10);
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
}

function openSidebarMenu(anchor) {
  const menu = document.getElementById('context-menu');
  const r = anchor.getBoundingClientRect();
  menu.innerHTML = `
    <button class="menu-item" data-sm="group">${icon('users')} New group</button>
    <button class="menu-item" data-sm="community">${icon('users')} New community</button>
    <button class="menu-item" data-sm="channel">${icon('radio')} New channel</button>
    <button class="menu-item" data-sm="starred">${icon('star')} Starred messages</button>
    <button class="menu-item" data-sm="settings">${icon('settings')} Settings</button>
    <div class="menu-sep"></div>
    <button class="menu-item danger" data-sm="logout">${icon('logOut')} Log out</button>
  `;
  positionFloating(menu, r.right - 200, r.bottom + 6);
  menu.querySelectorAll('[data-sm]').forEach(btn => {
    btn.onclick = () => {
      hidePopovers();
      const k = btn.dataset.sm;
      if (k === 'group') openCreateGroupModal(ctx);
      else if (k === 'community') openCreateCommunityModal(ctx);
      else if (k === 'channel') openCreateChannelModal(ctx);
      else if (k === 'starred') setActiveTab('starred');
      else if (k === 'settings') setActiveTab('settings');
      else if (k === 'logout') logout();
    };
  });
}

function openAttachPopover(anchor, chatId) {
  const pop = document.getElementById('popover-root');
  const r = anchor.getBoundingClientRect();
  pop.innerHTML = `
    <div class="attach-grid">
      <button class="attach-item" data-att="media"><div class="attach-circle" style="background:#008069">${icon('image')}</div>Photos</button>
      <button class="attach-item" data-att="doc"><div class="attach-circle" style="background:#0284c7">${icon('file')}</div>Document</button>
      <button class="attach-item" data-att="poll"><div class="attach-circle" style="background:#d97706">${icon('barChart')}</div>Poll</button>
      <button class="attach-item" data-att="event"><div class="attach-circle" style="background:#e11d48">${icon('calendar')}</div>Event</button>
      <button class="attach-item" data-att="location"><div class="attach-circle" style="background:#15803d">${icon('mapPin')}</div>Location</button>
      <button class="attach-item" data-att="contact"><div class="attach-circle" style="background:#475569">${icon('user')}</div>Contact</button>
      <button class="attach-item" data-att="doodle"><div class="attach-circle" style="background:#b45309">${icon('penTool')}</div>Sketch</button>
    </div>
  `;
  pop.classList.remove('hidden');
  const popH = pop.offsetHeight || 280;
  positionFloating(pop, r.left, Math.max(12, r.top - popH - 12));
  pop.querySelectorAll('[data-att]').forEach(btn => {
    btn.onclick = () => {
      hidePopovers();
      const k = btn.dataset.att;
      if (k === 'media') {
        const inp = document.getElementById('file-input-media');
        inp.onchange = () => { if (inp.files.length) openMediaPreviewModal(ctx, chatId, Array.from(inp.files)); inp.value = ''; };
        inp.click();
      } else if (k === 'doc') {
        const inp = document.getElementById('file-input-doc');
        inp.onchange = () => { if (inp.files.length) openMediaPreviewModal(ctx, chatId, Array.from(inp.files)); inp.value = ''; };
        inp.click();
      } else if (k === 'poll') openPollModal(ctx, chatId);
      else if (k === 'event') openEventModal(ctx, chatId);
      else if (k === 'location') openLocationModal(ctx, chatId);
      else if (k === 'contact') openContactShareModal(ctx, chatId);
      else if (k === 'doodle') openDoodleModal(ctx, chatId);
    };
  });
}

function openChatContextMenu(x, y, chatId) {
  const c = getChatById(chatId);
  if (!c) return;
  const menu = document.getElementById('context-menu');
  menu.innerHTML = `
    <button class="menu-item" data-cm="info">${icon('info')} ${c.type === 'group' ? 'Group' : 'Contact'} info</button>
    <button class="menu-item" data-cm="pin">${icon('pin')} ${c.pinnedAt ? 'Unpin chat' : 'Pin chat'}</button>
    <button class="menu-item" data-cm="mute">${icon('volumeX')} ${c.mutedUntil > Date.now() ? 'Unmute notifications' : 'Mute (8 hours)'}</button>
    <button class="menu-item" data-cm="fav">${icon('star')} ${c.isFavorite ? 'Remove favorite' : 'Add to favorites'}</button>
    <button class="menu-item" data-cm="archive">${icon('archive')} ${c.archived ? 'Unarchive chat' : 'Archive chat'}</button>
    <button class="menu-item" data-cm="lock">${icon('lock')} ${c.locked ? 'Unlock chat' : 'Lock chat'}</button>
    <button class="menu-item" data-cm="unread">${icon('messageSquare')} ${c.unreadCount > 0 ? 'Mark as read' : 'Mark as unread'}</button>
    <button class="menu-item" data-cm="export">${icon('download')} Export chat (.txt)</button>
    <div class="menu-sep"></div>
    <button class="menu-item danger" data-cm="clear">${icon('trash')} Clear messages</button>
    <button class="menu-item danger" data-cm="delete">${icon('trash')} ${c.type === 'group' ? 'Exit & delete' : 'Delete chat'}</button>
  `;
  positionFloating(menu, x, y);
  menu.querySelectorAll('[data-cm]').forEach(btn => {
    btn.onclick = async () => {
      hidePopovers();
      const k = btn.dataset.cm;
      if (k === 'info') { if (state.activeChatId !== chatId) await openChat(chatId); openRightDrawer('info'); }
      else if (k === 'pin') { await apiFetch(`/api/chats/${chatId}/preferences`, { method: 'PATCH', body: { pinned: !c.pinnedAt } }, state.token); await loadChatsOnly(); }
      else if (k === 'mute') { await apiFetch(`/api/chats/${chatId}/preferences`, { method: 'PATCH', body: { mutedUntil: c.mutedUntil > Date.now() ? 0 : Date.now() + 8 * 3600000 } }, state.token); await loadChatsOnly(); }
      else if (k === 'fav') { await apiFetch(`/api/chats/${chatId}/preferences`, { method: 'PATCH', body: { isFavorite: !c.isFavorite } }, state.token); await loadChatsOnly(); }
      else if (k === 'archive') { await apiFetch(`/api/chats/${chatId}/preferences`, { method: 'PATCH', body: { archived: !c.archived } }, state.token); await loadChatsOnly(); showToast(c.archived ? 'Chat unarchived' : 'Chat archived'); }
      else if (k === 'lock') {
        if (!c.locked && !state.user.hasChatLockPin) {
          openPinPromptModal(ctx, { title: 'Set Chat Lock PIN', mode: 'setup', onSuccess: async () => { await apiFetch(`/api/chats/${chatId}/preferences`, { method: 'PATCH', body: { locked: true } }, state.token); await loadChatsOnly(); } });
        } else {
          await apiFetch(`/api/chats/${chatId}/preferences`, { method: 'PATCH', body: { locked: !c.locked } }, state.token);
          await loadChatsOnly();
          showToast(c.locked ? 'Chat unlocked' : 'Chat moved to Locked Chats');
        }
      }
      else if (k === 'unread') {
        if (c.unreadCount > 0) await apiFetch(`/api/chats/${chatId}/read`, { method: 'POST' }, state.token);
        else await apiFetch(`/api/chats/${chatId}/preferences`, { method: 'PATCH', body: { markedUnread: true } }, state.token);
        await loadChatsOnly();
      }
      else if (k === 'export') {
        window.open(`/api/chats/${chatId}/export?format=txt&token=${encodeURIComponent(state.token)}`, '_blank');
      }
      else if (k === 'clear') {
        await apiFetch(`/api/chats/${chatId}/clear`, { method: 'POST' }, state.token);
        if (state.activeChatId === chatId) { state.messages = []; renderMessages(); }
        await loadChatsOnly();
        showToast('Messages cleared');
      }
      else if (k === 'delete') {
        await apiFetch(`/api/chats/${chatId}`, { method: 'DELETE' }, state.token);
        if (state.activeChatId === chatId) {
          state.activeChatId = null;
          document.getElementById('chat-view').classList.add('hidden');
          document.getElementById('empty-state').classList.remove('hidden');
        }
        await loadChatsOnly();
        showToast('Chat removed');
      }
    };
  });
}

function openMessageContextMenu(x, y, msgId) {
  const m = state.messages.find(z => z.id === msgId);
  if (!m) return;
  const mine = m.senderId === state.user.id;
  const menu = document.getElementById('context-menu');
  menu.innerHTML = `
    <div style="display:flex;justify-content:space-around;padding:4px 6px 8px;border-bottom:1px solid var(--divider)">
      ${QUICK_REACTIONS.map(em => `<button class="msg-action-mini" style="font-size:18px" data-qm-react="${em}">${em}</button>`).join('')}
    </div>
    ${!m.deletedForEveryone ? `
      <button class="menu-item" data-mm="reply">${icon('reply')} Reply</button>
      <button class="menu-item" data-mm="copy">${icon('copy')} Copy text</button>
      <button class="menu-item" data-mm="forward">${icon('forward')} Forward</button>
      <button class="menu-item" data-mm="star">${icon('star')} ${m.starred ? 'Unstar' : 'Star'}</button>
      <button class="menu-item" data-mm="pin">${icon('pin')} ${m.isPinned ? 'Unpin' : 'Pin message'}</button>
      ${mine && m.type === 'text' ? `<button class="menu-item" data-mm="edit">${icon('edit')} Edit</button>` : ''}
      ${mine ? `<button class="menu-item" data-mm="info">${icon('info')} Message info</button>` : ''}
      <div class="menu-sep"></div>
      <button class="menu-item danger" data-mm="del-me">${icon('trash')} Delete for me</button>
      ${mine ? `<button class="menu-item danger" data-mm="del-all">${icon('trash')} Delete for everyone</button>` : ''}
    ` : `<button class="menu-item danger" data-mm="del-me">${icon('trash')} Delete for me</button>`}
  `;
  positionFloating(menu, x, y);
  menu.querySelectorAll('[data-qm-react]').forEach(btn => {
    btn.onclick = () => { hidePopovers(); apiFetch(`/api/messages/${m.id}/react`, { method: 'POST', body: { emoji: btn.dataset.qmReact } }, state.token); };
  });
  menu.querySelectorAll('[data-mm]').forEach(btn => {
    btn.onclick = async () => {
      hidePopovers();
      const k = btn.dataset.mm;
      if (k === 'reply') { state.replyTo = m; state.editingMessage = null; renderReplyBar(); document.getElementById('composer-input')?.focus(); }
      else if (k === 'copy') { navigator.clipboard?.writeText(m.body || ''); showToast('Copied to clipboard'); }
      else if (k === 'forward') openForwardModal(ctx, m.id);
      else if (k === 'star') {
        const res = await apiFetch(`/api/messages/${m.id}/star`, { method: 'POST' }, state.token);
        m.starred = res.starred;
        renderMessages();
        showToast(res.starred ? 'Message starred' : 'Removed from starred');
      }
      else if (k === 'pin') await apiFetch(`/api/messages/${m.id}/pin`, { method: 'POST' }, state.token);
      else if (k === 'edit') {
        state.editingMessage = m;
        state.replyTo = null;
        renderReplyBar();
        const inp = document.getElementById('composer-input');
        if (inp) { inp.value = m.body; inp.focus(); inp.dispatchEvent(new Event('input')); }
      }
      else if (k === 'info') openMessageInfoModal(ctx, m.id);
      else if (k === 'del-me') {
        await apiFetch(`/api/messages/${m.id}?scope=me`, { method: 'DELETE' }, state.token);
        state.messages = state.messages.filter(z => z.id !== m.id);
        renderMessages();
        loadChatsOnly();
      }
      else if (k === 'del-all') await apiFetch(`/api/messages/${m.id}?scope=everyone`, { method: 'DELETE' }, state.token);
    };
  });
}

// ---------------- RIGHT CONTEXT DRAWER (Info, Media, Search) ----------------
async function openRightDrawer(mode) {
  const drawer = document.getElementById('right-drawer');
  const chat = getChatById(state.activeChatId);
  if (!drawer || !chat) return;
  if (state.drawerMode === mode) {
    state.drawerMode = null;
    drawer.classList.add('hidden');
    return;
  }
  state.drawerMode = mode;
  drawer.classList.remove('hidden');

  if (mode === 'search') {
    drawer.innerHTML = `
      <div class="drawer-header"><button class="icon-btn" id="dr-close" aria-label="Close search panel">${icon('x')}</button><span>Search Messages</span></div>
      <div style="padding:12px 14px;border-bottom:1px solid var(--divider)">
        <div class="search-box">${icon('search')}<input id="dr-search-inp" placeholder="Search in this chat..." autofocus /></div>
      </div>
      <div id="dr-search-results" class="drawer-body scroll-area"></div>
    `;
    drawer.querySelector('#dr-close').onclick = () => { state.drawerMode = null; drawer.classList.add('hidden'); };
    const inp = drawer.querySelector('#dr-search-inp');
    const render = () => {
      const q = inp.value.trim().toLowerCase();
      const resBox = drawer.querySelector('#dr-search-results');
      if (!q) { resBox.innerHTML = `<p style="color:var(--text-muted);font-size:13px;text-align:center">Type to search messages in ${escapeHtml(chat.name)}</p>`; return; }
      const hits = state.messages.filter(m => !m.deletedForEveryone && (m.body || '').toLowerCase().includes(q));
      resBox.innerHTML = hits.map(m => `
        <button class="list-card" data-dr-jump="${m.id}" style="padding:10px 6px;border-bottom:1px solid var(--divider)">
          <div class="list-card-body"><div class="list-card-title" style="font-size:12.5px;justify-content:space-between"><span>${escapeHtml(m.sender?.displayName || '')}</span><span class="chat-item-time">${formatChatListTime(m.createdAt)}</span></div><div class="list-card-sub" style="white-space:normal">${escapeHtml(m.body)}</div></div>
        </button>
      `).join('') || `<p style="text-align:center;color:var(--text-muted)">No matches found.</p>`;
      resBox.querySelectorAll('[data-dr-jump]').forEach(btn => btn.onclick = () => scrollToMessage(btn.dataset.drJump));
    };
    inp.oninput = render;
    render();
    return;
  }

  const mediaRes = await apiFetch(`/api/chats/${chat.id}/media`, {}, state.token).catch(() => ({ media: [], docs: [], links: [] }));
  const isAdmin = chat.myRole === 'owner' || chat.myRole === 'admin';

  drawer.innerHTML = `
    <div class="drawer-header"><button class="icon-btn" id="dr-close" aria-label="Close details panel">${icon('x')}</button><span>${chat.type === 'group' ? 'Group Info' : chat.type === 'channel' ? 'Channel Info' : 'Contact Info'}</span></div>
    <div class="drawer-body scroll-area">
      <div style="display:flex;flex-direction:column;align-items:center;text-align:center;gap:8px;padding-bottom:16px;border-bottom:1px solid var(--divider)">
        ${avatarHtml(chat, 'xl')}
        <h3 style="margin:4px 0 0;font-family:var(--font-display)">${escapeHtml(chat.name)}</h3>
        <span style="font-size:13px;color:var(--text-secondary)">${escapeHtml(chat.type === 'direct' ? (chat.peer?.phone || '@' + chat.peer?.username) : `${chat.memberCount} members`)}</span>
        <p style="margin:4px 0 0;font-size:13px;color:var(--text-muted)">${escapeHtml(chat.type === 'direct' ? (chat.peer?.about || '') : chat.description)}</p>
        ${(chat.type === 'group' && isAdmin) ? `<button class="btn btn-secondary btn-sm" id="dr-edit-group">${icon('edit')} Edit group</button>` : ''}
      </div>

      <div class="drawer-section">
        <div class="drawer-section-title">Disappearing Messages</div>
        <select id="dr-disappear-sel" style="width:100%;padding:9px 12px;border-radius:10px;background:var(--bg-input);border:1px solid var(--border-subtle)">
          ${[[0,'Off'],[60,'1 minute (demo)'],[86400,'24 hours'],[604800,'7 days'],[7776000,'90 days']].map(([v,lbl]) => `<option value="${v}" ${chat.disappearingSeconds === v ? 'selected' : ''}>${lbl}</option>`).join('')}
        </select>
      </div>

      <div class="drawer-section">
        <div class="drawer-section-title">Media, Links &amp; Docs (${mediaRes.media.length + mediaRes.docs.length + mediaRes.links.length})</div>
        ${mediaRes.media.length > 0 ? `<div class="media-thumb-grid">${mediaRes.media.slice(0, 6).map(m => `<img src="${escapeHtml(m.mediaUrl)}" data-dr-img="${escapeHtml(m.mediaUrl)}" />`).join('')}</div>` : `<span style="font-size:12.5px;color:var(--text-muted)">No shared photos yet.</span>`}
        ${mediaRes.docs.map(d => `<a href="${escapeHtml(d.mediaUrl)}" download class="list-card" style="padding:8px 0;font-size:12.5px">${icon('file')} ${escapeHtml(d.mediaName)}</a>`).join('')}
      </div>

      ${(chat.type === 'group' && chat.inviteCode) ? `
        <div class="drawer-section">
          <div class="drawer-section-title">Invite Link</div>
          <div style="display:flex;gap:8px;align-items:center">
            <code style="flex:1;padding:7px 10px;border-radius:8px;background:var(--bg-input);font-size:11.5px;overflow:hidden;text-overflow:ellipsis">${location.origin}/?join=${chat.inviteCode}</code>
            <button class="icon-btn" id="dr-copy-invite" title="Copy link">${icon('copy')}</button>
          </div>
          ${isAdmin ? `
            <div class="setting-row" style="margin-top:8px">
              <div><strong style="font-size:13px">Only admins send</strong></div>
              <button class="toggle ${chat.onlyAdminsSend ? 'on' : ''}" id="dr-admin-send" role="switch" aria-checked="${chat.onlyAdminsSend}" aria-label="Only admins send"></button>
            </div>
          ` : ''}
        </div>
      ` : ''}

      ${chat.type === 'group' ? `
        <div class="drawer-section">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
            <div class="drawer-section-title" style="margin:0">${chat.memberCount} Participants</div>
            ${isAdmin ? `<button class="btn btn-secondary btn-sm" id="dr-add-member">${icon('plus')} Add</button>` : ''}
          </div>
          ${chat.members.map(m => `
            <div class="list-card" style="padding:6px 0">
              ${avatarHtml(m, 'sm', { online: m.online })}
              <div class="list-card-body">
                <div class="list-card-title" style="font-size:13.5px">${escapeHtml(m.id === state.user.id ? 'You' : m.displayName)} ${['owner','admin'].includes(m.chatRole) ? `<span style="font-size:10px;padding:2px 6px;border-radius:99px;background:var(--accent-soft);color:var(--accent)">Admin</span>` : ''}</div>
                <div class="list-card-sub">${escapeHtml(m.about || '')}</div>
              </div>
              ${(isAdmin && m.id !== state.user.id) ? `<button class="icon-btn" data-remove-member="${m.id}" title="Remove" style="color:var(--text-danger)">${icon('x')}</button>` : ''}
            </div>
          `).join('')}
        </div>
      ` : ''}

      <div style="display:flex;flex-direction:column;gap:8px;padding-top:14px">
        ${chat.type === 'direct' ? `<button class="btn btn-danger btn-block btn-sm" id="dr-block-btn">${icon('shield')} ${chat.isBlocked ? 'Unblock contact' : 'Block contact'}</button>` : ''}
        ${chat.type === 'group' ? `<button class="btn btn-danger btn-block btn-sm" id="dr-leave-btn">${icon('logOut')} Leave group</button>` : ''}
        <a class="btn btn-secondary btn-block btn-sm" href="/api/chats/${chat.id}/export?format=json&token=${encodeURIComponent(state.token)}" download>${icon('download')} Export chat (JSON)</a>
      </div>
    </div>
  `;

  drawer.querySelector('#dr-close').onclick = () => { state.drawerMode = null; drawer.classList.add('hidden'); };
  drawer.querySelectorAll('[data-dr-img]').forEach(img => img.onclick = () => openLightbox({ url: img.dataset.drImg }));
  drawer.querySelector('#dr-disappear-sel').onchange = async (e) => {
    await apiFetch(`/api/chats/${chat.id}`, { method: 'PATCH', body: { disappearingSeconds: Number(e.target.value) } }, state.token);
    await loadAll();
    openRightDrawer('info');
  };
  drawer.querySelector('#dr-copy-invite')?.addEventListener('click', () => {
    navigator.clipboard?.writeText(`${location.origin}/?join=${chat.inviteCode}`);
    showToast('Invite link copied!', 'success');
  });
  drawer.querySelector('#dr-admin-send')?.addEventListener('click', async () => {
    await apiFetch(`/api/chats/${chat.id}`, { method: 'PATCH', body: { onlyAdminsSend: !chat.onlyAdminsSend } }, state.token);
    await loadAll();
    state.drawerMode = null;
    openRightDrawer('info');
  });
  drawer.querySelector('#dr-edit-group')?.addEventListener('click', () => openModal({
    title: 'Edit Group Info',
    bodyHtml: `<div class="field"><label>Name</label><input id="eg-name" value="${escapeHtml(chat.rawName || chat.name)}" /></div><div class="field"><label>Description</label><textarea id="eg-desc" rows="2">${escapeHtml(chat.description)}</textarea></div>`,
    footerHtml: `<button class="btn btn-primary" id="eg-save">Save</button>`,
    onMount: (root) => {
      root.querySelector('#eg-save').onclick = async () => {
        await apiFetch(`/api/chats/${chat.id}`, { method: 'PATCH', body: { name: root.querySelector('#eg-name').value.trim(), description: root.querySelector('#eg-desc').value.trim() } }, state.token);
        closeModal();
        await loadAll();
        state.drawerMode = null;
        openRightDrawer('info');
      };
    }
  }));
  drawer.querySelector('#dr-add-member')?.addEventListener('click', () => {
    const existingIds = new Set(chat.members.map(m => m.id));
    const candidates = state.users.filter(u => !existingIds.has(u.id));
    openModal({
      title: 'Add Participants',
      bodyHtml: candidates.map(u => `<label class="list-card"><input type="checkbox" class="am-cb" value="${u.id}" style="width:auto" />${avatarHtml(u, 'sm')}<span>${escapeHtml(u.displayName)}</span></label>`).join('') || `<p style="color:var(--text-muted)">All contacts are already in this group.</p>`,
      footerHtml: candidates.length ? `<button class="btn btn-primary" id="am-add">Add Selected</button>` : '',
      onMount: (root) => root.querySelector('#am-add')?.addEventListener('click', async () => {
        const userIds = Array.from(root.querySelectorAll('.am-cb:checked')).map(i => i.value);
        await apiFetch(`/api/chats/${chat.id}/members`, { method: 'POST', body: { userIds } }, state.token);
        closeModal();
        await loadAll();
        state.drawerMode = null;
        openRightDrawer('info');
      })
    });
  });
  drawer.querySelectorAll('[data-remove-member]').forEach(btn => {
    btn.onclick = async () => {
      await apiFetch(`/api/chats/${chat.id}/members/${btn.dataset.removeMember}`, { method: 'DELETE' }, state.token);
      await loadAll();
      state.drawerMode = null;
      openRightDrawer('info');
    };
  });
  drawer.querySelector('#dr-block-btn')?.addEventListener('click', async () => {
    await apiFetch(`/api/contacts/${chat.peer.id}/block`, { method: 'POST', body: { blocked: !chat.isBlocked } }, state.token);
    await loadAll();
    state.drawerMode = null;
    openRightDrawer('info');
    renderComposer();
  });
  drawer.querySelector('#dr-leave-btn')?.addEventListener('click', async () => {
    await apiFetch(`/api/chats/${chat.id}/members/${state.user.id}`, { method: 'DELETE' }, state.token);
    state.activeChatId = null;
    document.getElementById('chat-view').classList.add('hidden');
    document.getElementById('empty-state').classList.remove('hidden');
    drawer.classList.add('hidden');
    await loadAll();
  });
}

// ---------------- EXTRA SETTINGS MODALS ----------------
async function openLinkedDevicesModal() {
  const res = await apiFetch('/api/sessions', {}, state.token);
  openModal({
    title: 'Linked Devices',
    bodyHtml: res.sessions.map(s => `
      <div class="list-card" style="border-bottom:1px solid var(--divider)">
        <div class="folder-row-icon">${icon('monitor')}</div>
        <div class="list-card-body">
          <div class="list-card-title">${escapeHtml(s.deviceLabel)} ${s.isCurrent ? `<span style="font-size:10px;padding:2px 6px;border-radius:99px;background:var(--accent-soft);color:var(--accent)">This device</span>` : ''}</div>
          <div class="list-card-sub">Active ${formatRelativeTime(s.lastActiveAt)}</div>
        </div>
        ${!s.isCurrent ? `<button class="btn btn-danger btn-sm" data-rev-sess="${s.id}">Remove</button>` : ''}
      </div>
    `).join(''),
    onMount: (root) => root.querySelectorAll('[data-rev-sess]').forEach(btn => {
      btn.onclick = async () => {
        await apiFetch(`/api/sessions/${btn.dataset.revSess}`, { method: 'DELETE' }, state.token);
        openLinkedDevicesModal();
      };
    })
  });
}

async function openBlockedContactsModal() {
  const res = await apiFetch('/api/contacts/blocked', {}, state.token);
  openModal({
    title: 'Blocked Contacts',
    bodyHtml: res.users.map(u => `
      <div class="list-card">
        ${avatarHtml(u, 'sm')}
        <div class="list-card-body"><div class="list-card-title">${escapeHtml(u.displayName)}</div></div>
        <button class="btn btn-secondary btn-sm" data-unblk="${u.id}">Unblock</button>
      </div>
    `).join('') || `<p style="text-align:center;color:var(--text-muted)">No blocked contacts.</p>`,
    onMount: (root) => root.querySelectorAll('[data-unblk]').forEach(btn => {
      btn.onclick = async () => {
        await apiFetch(`/api/contacts/${btn.dataset.unblk}/block`, { method: 'POST', body: { blocked: false } }, state.token);
        await loadAll();
        openBlockedContactsModal();
      };
    })
  });
}

async function openStorageModal() {
  const st = await apiFetch('/api/storage', {}, state.token);
  openModal({
    title: 'Storage & Backup',
    bodyHtml: `
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
        <div style="padding:14px;border-radius:12px;background:var(--bg-input)"><strong>${st.chats}</strong><div style="font-size:12px;color:var(--text-muted)">Active Chats</div></div>
        <div style="padding:14px;border-radius:12px;background:var(--bg-input)"><strong>${st.messages}</strong><div style="font-size:12px;color:var(--text-muted)">Messages Stored</div></div>
        <div style="padding:14px;border-radius:12px;background:var(--bg-input)"><strong>${formatBytes(st.mediaBytes)}</strong><div style="font-size:12px;color:var(--text-muted)">Media Size</div></div>
        <div style="padding:14px;border-radius:12px;background:var(--bg-input)"><strong>${st.starred}</strong><div style="font-size:12px;color:var(--text-muted)">Starred Items</div></div>
      </div>
      <a class="btn btn-primary btn-block" href="/api/backup?token=${encodeURIComponent(state.token)}" download>${icon('download')} Download Full JSON Backup</a>
    `
  });
}

async function createAndShowCallLink() {
  const res = await apiFetch('/api/calls/link', { method: 'POST', body: { type: 'video' } }, state.token);
  openModal({
    title: 'Shareable Call Link',
    bodyHtml: `
      <p style="margin:0;font-size:13.5px;color:var(--text-secondary)">Anyone with this Vibe Chat link can join your encrypted call.</p>
      <div style="display:flex;gap:8px"><input value="${escapeHtml(res.url)}" readonly style="flex:1;padding:10px;border-radius:10px;background:var(--bg-input);border:1px solid var(--border-subtle)" /><button id="copy-call-url" class="btn btn-primary btn-sm">Copy</button></div>
    `,
    onMount: (root) => root.querySelector('#copy-call-url').onclick = () => {
      navigator.clipboard?.writeText(res.url);
      showToast('Call link copied!', 'success');
    }
  });
}

// ---------------- GLOBAL LISTENERS & INIT ----------------
function bindStaticEvents() {
  hydrateIcons(document);

  // Auth Tabs & Forms
  const tabLogin = document.getElementById('auth-tab-login');
  const tabReg = document.getElementById('auth-tab-register');
  const formLogin = document.getElementById('login-form');
  const formReg = document.getElementById('register-form');
  tabLogin.onclick = () => { tabLogin.classList.add('active'); tabReg.classList.remove('active'); formLogin.classList.remove('hidden'); formReg.classList.add('hidden'); };
  tabReg.onclick = () => { tabReg.classList.add('active'); tabLogin.classList.remove('active'); formReg.classList.remove('hidden'); formLogin.classList.add('hidden'); };

  formLogin.onsubmit = (e) => {
    e.preventDefault();
    loginWithCredentials(document.getElementById('login-username').value.trim(), document.getElementById('login-password').value);
  };
  formReg.onsubmit = async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('register-error');
    errEl.classList.add('hidden');
    try {
      const res = await apiFetch('/api/auth/register', {
        method: 'POST',
        body: {
          displayName: document.getElementById('reg-name').value.trim(),
          username: document.getElementById('reg-username').value.trim(),
          phone: document.getElementById('reg-phone').value.trim(),
          password: document.getElementById('reg-password').value
        }
      });
      state.token = res.token;
      state.user = res.user;
      localStorage.setItem(TOKEN_KEY, state.token);
      await enterApp();
    } catch (err) { errEl.textContent = err.message; errEl.classList.remove('hidden'); }
  };

  // Rail Nav
  document.querySelectorAll('.rail-btn[data-tab]').forEach(btn => {
    btn.onclick = () => setActiveTab(btn.dataset.tab);
  });
  document.getElementById('rail-theme').onclick = async () => {
    const next = state.user?.settings?.theme === 'dark' ? 'light' : 'dark';
    const res = await apiFetch('/api/me/settings', { method: 'PATCH', body: { theme: next } }, state.token);
    state.user.settings = res.settings;
    applyUserSettings(res.settings);
  };
  document.getElementById('rail-profile').onclick = () => openProfileModal(ctx);
  document.getElementById('empty-new-chat').onclick = () => openNewChatModal(ctx);
  document.getElementById('empty-new-group').onclick = () => openCreateGroupModal(ctx);

  // Formatting Toolbar
  document.querySelectorAll('#formatting-bar [data-fmt]').forEach(btn => {
    btn.onclick = () => {
      const inp = document.getElementById('composer-input');
      if (!inp) return;
      const mark = btn.dataset.fmt;
      const { selectionStart: s, selectionEnd: e, value } = inp;
      const selected = value.slice(s, e) || 'text';
      inp.value = value.slice(0, s) + mark + selected + mark + value.slice(e);
      inp.focus();
      inp.dispatchEvent(new Event('input'));
    };
  });

  // Scroll-to-bottom floating button
  const mc = document.getElementById('messages-container');
  const sbBtn = document.getElementById('scroll-bottom-btn');
  mc.onscroll = () => {
    const dist = mc.scrollHeight - mc.scrollTop - mc.clientHeight;
    sbBtn.classList.toggle('hidden', dist < 180);
  };
  sbBtn.onclick = () => mc.scrollTo({ top: mc.scrollHeight, behavior: 'smooth' });

  // Drag & Drop File Upload onto chat canvas
  const wrap = document.getElementById('messages-wrap');
  const dropOv = document.getElementById('drop-overlay');
  wrap.ondragover = (e) => { e.preventDefault(); if (state.activeChatId) dropOv.classList.remove('hidden'); };
  wrap.ondragleave = (e) => { if (!wrap.contains(e.relatedTarget)) dropOv.classList.add('hidden'); };
  wrap.ondrop = (e) => {
    e.preventDefault();
    dropOv.classList.add('hidden');
    if (state.activeChatId && e.dataTransfer?.files?.length) {
      openMediaPreviewModal(ctx, state.activeChatId, Array.from(e.dataTransfer.files));
    }
  };

  // Dismiss popovers on outside click
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#context-menu, #popover-root, [data-menu-msg], #sb-more-menu, #comp-attach-btn, #ch-more-btn')) {
      hidePopovers();
    }
  });

  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      setActiveTab('chats');
      setTimeout(() => document.getElementById('sidebar-search-input')?.focus(), 40);
    } else if (e.key === 'Escape') {
      hidePopovers();
      closeModal();
      document.getElementById('lightbox-root').classList.add('hidden');
      if (state.drawerMode) {
        state.drawerMode = null;
        document.getElementById('right-drawer').classList.add('hidden');
      }
    } else if (e.altKey && ['1', '2', '3', '4', '5'].includes(e.key)) {
      const map = { '1': 'chats', '2': 'status', '3': 'channels', '4': 'communities', '5': 'calls' };
      setActiveTab(map[e.key]);
    }
  });
}

async function boot() {
  bindStaticEvents();
  if (state.token) {
    try {
      const me = await apiFetch('/api/me', {}, state.token);
      state.user = me.user;
      await enterApp();
      return;
    } catch {
      localStorage.removeItem(TOKEN_KEY);
      state.token = '';
    }
  }
  initAuthScreen();
}

boot();
