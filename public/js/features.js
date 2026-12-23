// Vibe Chat — Rich Modals, Story Viewer, Doodle Pad, Group/Channel Creators & WebRTC Call Manager
import {
  icon, escapeHtml, avatarHtml, formatTime, formatDateDivider, formatBytes,
  formatDuration, showToast, playChime, generateQrSvg, apiFetch
} from './utils.js';

export function closeModal() {
  const root = document.getElementById('modal-root');
  if (root) {
    root.classList.add('hidden');
    root.innerHTML = '';
  }
}

export function openModal({ title, bodyHtml, footerHtml = '', wide = false, onMount = null }) {
  const root = document.getElementById('modal-root');
  root.innerHTML = `
    <div class="modal-card ${wide ? 'wide' : ''}" role="document">
      <div class="modal-header">
        <h3>${escapeHtml(title)}</h3>
        <button class="icon-btn" id="modal-close-btn" aria-label="Close modal">${icon('x')}</button>
      </div>
      <div class="modal-body">${bodyHtml}</div>
      ${footerHtml ? `<div class="modal-footer">${footerHtml}</div>` : ''}
    </div>
  `;
  root.classList.remove('hidden');
  root.querySelector('#modal-close-btn').onclick = closeModal;
  root.onclick = (e) => { if (e.target === root) closeModal(); };
  if (onMount) onMount(root);
}

export function openLightbox({ url, mime = '', caption = '', name = '' }) {
  const root = document.getElementById('lightbox-root');
  const isVideo = mime.startsWith('video/') || /\.(mp4|webm|mov)$/i.test(url);
  root.innerHTML = `
    <div class="lightbox-top">
      <strong style="font-size:14.5px">${escapeHtml(name || 'Media Preview')}</strong>
      <div style="display:flex;gap:8px;align-items:center">
        <a href="${escapeHtml(url)}" download="${escapeHtml(name || 'vibe-media')}" class="icon-btn" style="color:#fff" title="Download">${icon('download')}</a>
        <button id="lightbox-close" class="icon-btn" style="color:#fff" aria-label="Close">${icon('x')}</button>
      </div>
    </div>
    ${isVideo
      ? `<video src="${escapeHtml(url)}" controls autoplay playsinline></video>`
      : `<img src="${escapeHtml(url)}" alt="${escapeHtml(caption || 'Photo')}" />`}
    ${caption ? `<div class="lightbox-caption">${escapeHtml(caption)}</div>` : ''}
  `;
  root.classList.remove('hidden');
  root.querySelector('#lightbox-close').onclick = () => { root.classList.add('hidden'); root.innerHTML = ''; };
  root.onclick = (e) => { if (e.target === root) { root.classList.add('hidden'); root.innerHTML = ''; } };
}

// ---------- Profile & QR Modal ----------
export function openProfileModal(ctx) {
  const u = ctx.user;
  const presets = [
    '/assets/avatar_aarav.jpg', '/assets/avatar_priya.jpg',
    '/assets/avatar_maya.jpg', '/assets/avatar_kabir.jpg', '/assets/avatar_rohan.jpg'
  ];
  openModal({
    title: 'Your Profile',
    bodyHtml: `
      <div style="display:flex;flex-direction:column;align-items:center;gap:12px">
        ${avatarHtml(u, 'xl')}
        <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center">
          <button type="button" id="prof-upload-btn" class="btn btn-secondary btn-sm">${icon('upload')} Upload photo</button>
          <button type="button" id="prof-qr-btn" class="btn btn-secondary btn-sm">${icon('qrCode')} My QR Code</button>
        </div>
        <div style="display:flex;gap:8px;align-items:center">
          ${presets.map(src => `<button type="button" class="preset-avatar-btn" data-src="${src}" style="width:36px;height:36px;border-radius:50%;overflow:hidden;border:2px solid ${u.avatarUrl === src ? 'var(--accent)' : 'transparent'}"><img src="${src}" style="width:100%;height:100%;object-fit:cover" /></button>`).join('')}
        </div>
      </div>
      <div class="field"><label>Display name</label><input id="prof-name" value="${escapeHtml(u.displayName)}" /></div>
      <div class="field"><label>About</label><input id="prof-about" maxlength="140" value="${escapeHtml(u.about || '')}" /></div>
      <div class="field-row">
        <div class="field"><label>Username</label><input value="@${escapeHtml(u.username)}" disabled /></div>
        <div class="field"><label>Phone</label><input id="prof-phone" value="${escapeHtml(u.phone || '')}" /></div>
      </div>
      <div id="prof-qr-panel" class="hidden" style="display:flex;flex-direction:column;align-items:center;gap:8px;padding:14px;background:var(--bg-input);border-radius:14px">
        ${generateQrSvg(`vibechat:${u.username}`)}
        <span style="font-size:12px;color:var(--text-secondary)">Scan to chat with @${escapeHtml(u.username)}</span>
      </div>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" id="prof-logout-btn">${icon('logOut')} Log out</button>
      <button type="button" class="btn btn-primary" id="prof-save-btn">Save Profile</button>
    `,
    onMount: (root) => {
      let chosenAvatar = u.avatarUrl || '';
      root.querySelectorAll('.preset-avatar-btn').forEach(btn => {
        btn.onclick = () => {
          chosenAvatar = btn.dataset.src;
          root.querySelectorAll('.preset-avatar-btn').forEach(b => b.style.borderColor = b === btn ? 'var(--accent)' : 'transparent');
        };
      });
      root.querySelector('#prof-upload-btn').onclick = () => {
        const inp = document.getElementById('file-input-avatar');
        inp.onchange = async () => {
          if (!inp.files[0]) return;
          try {
            const fd = new FormData();
            fd.append('file', inp.files[0]);
            const uploaded = await apiFetch('/api/upload', { method: 'POST', body: fd }, ctx.token);
            chosenAvatar = uploaded.url;
            showToast('Avatar uploaded — click Save Profile', 'success');
          } catch (err) { showToast(err.message, 'error'); }
          inp.value = '';
        };
        inp.click();
      };
      root.querySelector('#prof-qr-btn').onclick = () => {
        root.querySelector('#prof-qr-panel').classList.toggle('hidden');
      };
      root.querySelector('#prof-logout-btn').onclick = async () => {
        closeModal();
        await ctx.logout();
      };
      root.querySelector('#prof-save-btn').onclick = async () => {
        try {
          const data = await apiFetch('/api/me', {
            method: 'PATCH',
            body: {
              displayName: root.querySelector('#prof-name').value.trim(),
              about: root.querySelector('#prof-about').value.trim(),
              phone: root.querySelector('#prof-phone').value.trim(),
              avatarUrl: chosenAvatar
            }
          }, ctx.token);
          ctx.user = data.user;
          ctx.renderRailAvatar();
          await ctx.loadAll();
          closeModal();
          showToast('Profile updated!', 'success');
        } catch (err) { showToast(err.message, 'error'); }
      };
    }
  });
}

// ---------- New Chat / Group / Community / Channel Modals ----------
export function openNewChatModal(ctx) {
  openModal({
    title: 'New Chat',
    bodyHtml: `
      <div class="search-box">${icon('search')}<input id="nc-search" placeholder="Search contacts..." /></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button type="button" id="nc-self-btn" class="btn btn-secondary btn-sm">${icon('user')} Message Yourself</button>
        <button type="button" id="nc-group-btn" class="btn btn-secondary btn-sm">${icon('users')} New Group</button>
        <button type="button" id="nc-comm-btn" class="btn btn-secondary btn-sm">${icon('users')} New Community</button>
        <button type="button" id="nc-chan-btn" class="btn btn-secondary btn-sm">${icon('radio')} New Channel</button>
      </div>
      <div id="nc-users-list" style="display:flex;flex-direction:column;max-height:300px;overflow-y:auto"></div>
    `,
    onMount: (root) => {
      const render = (q = '') => {
        const list = root.querySelector('#nc-users-list');
        const filtered = ctx.users.filter(u =>
          !q || u.displayName.toLowerCase().includes(q) || u.username.toLowerCase().includes(q) || (u.phone || '').includes(q)
        );
        list.innerHTML = filtered.map(u => `
          <button type="button" class="list-card" data-uid="${u.id}">
            ${avatarHtml(u, 'md', { online: u.online })}
            <div class="list-card-body">
              <div class="list-card-title">${escapeHtml(u.displayName)}</div>
              <div class="list-card-sub">${escapeHtml(u.about || '@' + u.username)}</div>
            </div>
          </button>
        `).join('') || `<p style="text-align:center;color:var(--text-muted);padding:16px">No contacts found.</p>`;
        list.querySelectorAll('[data-uid]').forEach(btn => {
          btn.onclick = async () => {
            try {
              const res = await apiFetch('/api/chats/direct', { method: 'POST', body: { userId: btn.dataset.uid } }, ctx.token);
              closeModal();
              await ctx.loadAll();
              ctx.setActiveTab('chats');
              ctx.openChat(res.chat.id);
            } catch (err) { showToast(err.message, 'error'); }
          };
        });
      };
      render();
      root.querySelector('#nc-search').oninput = (e) => render(e.target.value.trim().toLowerCase());
      root.querySelector('#nc-self-btn').onclick = async () => {
        const res = await apiFetch('/api/chats/direct', { method: 'POST', body: { userId: ctx.user.id } }, ctx.token);
        closeModal();
        await ctx.loadAll();
        ctx.openChat(res.chat.id);
      };
      root.querySelector('#nc-group-btn').onclick = () => openCreateGroupModal(ctx);
      root.querySelector('#nc-comm-btn').onclick = () => openCreateCommunityModal(ctx);
      root.querySelector('#nc-chan-btn').onclick = () => openCreateChannelModal(ctx);
    }
  });
}

export function openCreateGroupModal(ctx) {
  openModal({
    title: 'Create New Group',
    bodyHtml: `
      <div class="field"><label>Group name</label><input id="cg-name" placeholder="e.g. Goa Trip 2027" maxlength="60" /></div>
      <div class="field"><label>Description</label><textarea id="cg-desc" rows="2" placeholder="What's this group about?"></textarea></div>
      <div class="field-row">
        <div class="field"><label>Disappearing messages</label>
          <select id="cg-disappear">
            <option value="0">Off</option>
            <option value="60">1 minute (demo)</option>
            <option value="86400">24 hours</option>
            <option value="604800">7 days</option>
            <option value="7776000">90 days</option>
          </select>
        </div>
        <div class="field" style="justify-content:center">
          <label style="display:flex;align-items:center;gap:8px;cursor:pointer">
            <input id="cg-admin-only" type="checkbox" style="width:auto" /> Only admins send
          </label>
        </div>
      </div>
      <div class="field"><label>Select members</label>
        <div style="display:flex;flex-direction:column;gap:4px;max-height:200px;overflow-y:auto">
          ${ctx.users.map(u => `
            <label class="list-card" style="padding:7px 10px;border-radius:10px">
              <input type="checkbox" class="cg-member-cb" value="${u.id}" style="width:auto" />
              ${avatarHtml(u, 'sm')}
              <span style="font-size:14px;font-weight:500">${escapeHtml(u.displayName)}</span>
            </label>
          `).join('')}
        </div>
      </div>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" id="cg-cancel">Cancel</button>
      <button type="button" class="btn btn-primary" id="cg-submit">Create Group</button>
    `,
    onMount: (root) => {
      root.querySelector('#cg-cancel').onclick = closeModal;
      root.querySelector('#cg-submit').onclick = async () => {
        const name = root.querySelector('#cg-name').value.trim();
        const description = root.querySelector('#cg-desc').value.trim();
        const disappearingSeconds = Number(root.querySelector('#cg-disappear').value);
        const onlyAdminsSend = root.querySelector('#cg-admin-only').checked;
        const memberIds = Array.from(root.querySelectorAll('.cg-member-cb:checked')).map(cb => cb.value);
        if (name.length < 2) return showToast('Enter a group name (2+ chars)', 'error');
        try {
          const res = await apiFetch('/api/chats/group', {
            method: 'POST',
            body: { name, description, memberIds, disappearingSeconds, onlyAdminsSend }
          }, ctx.token);
          closeModal();
          await ctx.loadAll();
          ctx.setActiveTab('chats');
          ctx.openChat(res.chat.id);
          showToast(`Group "${name}" created!`, 'success');
        } catch (err) { showToast(err.message, 'error'); }
      };
    }
  });
}

export function openCreateCommunityModal(ctx) {
  openModal({
    title: 'New Community',
    bodyHtml: `
      <p style="margin:0;font-size:13px;color:var(--text-secondary)">Bring related groups together under one roof with an automatic Announcements channel.</p>
      <div class="field"><label>Community name</label><input id="cm-name" placeholder="e.g. Bengaluru Runners" /></div>
      <div class="field"><label>Description</label><textarea id="cm-desc" rows="2" placeholder="What connects your members?"></textarea></div>
      <div class="field"><label>Invite members</label>
        <div style="display:flex;flex-direction:column;gap:4px;max-height:170px;overflow-y:auto">
          ${ctx.users.map(u => `
            <label class="list-card" style="padding:7px 10px;border-radius:10px">
              <input type="checkbox" class="cm-member-cb" value="${u.id}" style="width:auto" />
              ${avatarHtml(u, 'sm')}
              <span style="font-size:14px">${escapeHtml(u.displayName)}</span>
            </label>
          `).join('')}
        </div>
      </div>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" id="cm-cancel">Cancel</button>
      <button type="button" class="btn btn-primary" id="cm-submit">Create Community</button>
    `,
    onMount: (root) => {
      root.querySelector('#cm-cancel').onclick = closeModal;
      root.querySelector('#cm-submit').onclick = async () => {
        const name = root.querySelector('#cm-name').value.trim();
        const description = root.querySelector('#cm-desc').value.trim();
        const memberIds = Array.from(root.querySelectorAll('.cm-member-cb:checked')).map(cb => cb.value);
        try {
          await apiFetch('/api/communities', { method: 'POST', body: { name, description, memberIds } }, ctx.token);
          closeModal();
          await ctx.loadAll();
          ctx.setActiveTab('communities');
          showToast(`Community "${name}" created!`, 'success');
        } catch (err) { showToast(err.message, 'error'); }
      };
    }
  });
}

export function openCreateChannelModal(ctx) {
  openModal({
    title: 'Create Broadcast Channel',
    bodyHtml: `
      <p style="margin:0;font-size:13px;color:var(--text-secondary)">Share updates, photos, and polls with followers in a clean one-to-many feed.</p>
      <div class="field"><label>Channel name</label><input id="ch-name" placeholder="e.g. Daily Frontend Tips" /></div>
      <div class="field"><label>Description</label><textarea id="ch-desc" rows="2" placeholder="Describe what you'll post"></textarea></div>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" id="ch-cancel">Cancel</button>
      <button type="button" class="btn btn-primary" id="ch-submit">Create Channel</button>
    `,
    onMount: (root) => {
      root.querySelector('#ch-cancel').onclick = closeModal;
      root.querySelector('#ch-submit').onclick = async () => {
        try {
          const res = await apiFetch('/api/channels', {
            method: 'POST',
            body: { name: root.querySelector('#ch-name').value.trim(), description: root.querySelector('#ch-desc').value.trim() }
          }, ctx.token);
          closeModal();
          await ctx.loadAll();
          ctx.setActiveTab('channels');
          ctx.openChat(res.channel.id);
          showToast('Channel created!', 'success');
        } catch (err) { showToast(err.message, 'error'); }
      };
    }
  });
}

// ---------- Rich Message Composers (Poll, Event, Location, Contact, Doodle, Media Caption) ----------
export function openPollModal(ctx, chatId) {
  openModal({
    title: 'Create Poll',
    bodyHtml: `
      <div class="field"><label>Question</label><input id="poll-q" placeholder="Ask a question..." /></div>
      <div id="poll-options-wrap" style="display:flex;flex-direction:column;gap:8px">
        <input class="poll-opt-input field" style="padding:10px 12px;border-radius:10px;border:1.5px solid var(--border-subtle);background:var(--bg-input)" placeholder="Option 1" />
        <input class="poll-opt-input field" style="padding:10px 12px;border-radius:10px;border:1.5px solid var(--border-subtle);background:var(--bg-input)" placeholder="Option 2" />
      </div>
      <button type="button" id="poll-add-opt" class="btn btn-secondary btn-sm" style="align-self:flex-start">${icon('plus')} Add option</button>
      <label style="display:flex;align-items:center;gap:8px;font-size:13.5px;cursor:pointer">
        <input id="poll-multi" type="checkbox" style="width:auto" /> Allow multiple answers
      </label>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" id="poll-cancel">Cancel</button>
      <button type="button" class="btn btn-primary" id="poll-send">Send Poll</button>
    `,
    onMount: (root) => {
      root.querySelector('#poll-cancel').onclick = closeModal;
      root.querySelector('#poll-add-opt').onclick = () => {
        const wrap = root.querySelector('#poll-options-wrap');
        const count = wrap.querySelectorAll('.poll-opt-input').length;
        if (count >= 6) return showToast('Maximum 6 options', 'info');
        const inp = document.createElement('input');
        inp.className = 'poll-opt-input';
        inp.style.cssText = 'padding:10px 12px;border-radius:10px;border:1.5px solid var(--border-subtle);background:var(--bg-input)';
        inp.placeholder = `Option ${count + 1}`;
        wrap.appendChild(inp);
      };
      root.querySelector('#poll-send').onclick = async () => {
        const question = root.querySelector('#poll-q').value.trim();
        const options = Array.from(root.querySelectorAll('.poll-opt-input')).map(i => i.value.trim()).filter(Boolean);
        if (!question) return showToast('Enter a poll question', 'error');
        if (options.length < 2) return showToast('Add at least 2 options', 'error');
        await ctx.sendMessage(chatId, {
          type: 'poll',
          body: question,
          metadata: { question, options, allowMultiple: root.querySelector('#poll-multi').checked }
        });
        closeModal();
      };
    }
  });
}

export function openEventModal(ctx, chatId) {
  const defaultDt = new Date(Date.now() + 86400000).toISOString().slice(0, 16);
  openModal({
    title: 'Create Event',
    bodyHtml: `
      <div class="field"><label>Event name</label><input id="ev-title" placeholder="e.g. Weekend Coffee Catch-up" /></div>
      <div class="field"><label>Date &amp; time</label><input id="ev-dt" type="datetime-local" value="${defaultDt}" /></div>
      <div class="field"><label>Location (optional)</label><input id="ev-loc" placeholder="e.g. Studio Lounge or Vibe Video Link" /></div>
      <div class="field"><label>Description</label><textarea id="ev-desc" rows="2" placeholder="Details or agenda..."></textarea></div>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" id="ev-cancel">Cancel</button>
      <button type="button" class="btn btn-primary" id="ev-send">Send Event</button>
    `,
    onMount: (root) => {
      root.querySelector('#ev-cancel').onclick = closeModal;
      root.querySelector('#ev-send').onclick = async () => {
        const title = root.querySelector('#ev-title').value.trim();
        if (!title) return showToast('Enter an event title', 'error');
        await ctx.sendMessage(chatId, {
          type: 'event',
          body: title,
          metadata: {
            title,
            dateTime: root.querySelector('#ev-dt').value,
            location: root.querySelector('#ev-loc').value.trim(),
            description: root.querySelector('#ev-desc').value.trim()
          }
        });
        closeModal();
      };
    }
  });
}

export function openLocationModal(ctx, chatId) {
  openModal({
    title: 'Share Location',
    bodyHtml: `
      <button type="button" id="loc-gps-btn" class="btn btn-secondary btn-block">${icon('mapPin')} Use my current GPS location</button>
      <div class="field"><label>Place name</label><input id="loc-label" value="Cubbon Park — Bengaluru" /></div>
      <div class="field"><label>Address</label><input id="loc-addr" value="Kasturba Road, Sampangi Rama Nagar" /></div>
      <div class="field-row">
        <div class="field"><label>Latitude</label><input id="loc-lat" type="number" step="0.0001" value="12.9763" /></div>
        <div class="field"><label>Longitude</label><input id="loc-lng" type="number" step="0.0001" value="77.5929" /></div>
      </div>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" id="loc-cancel">Cancel</button>
      <button type="button" class="btn btn-primary" id="loc-send">Send Location</button>
    `,
    onMount: (root) => {
      root.querySelector('#loc-cancel').onclick = closeModal;
      root.querySelector('#loc-gps-btn').onclick = () => {
        if (!navigator.geolocation) return showToast('Geolocation not supported', 'error');
        navigator.geolocation.getCurrentPosition(
          pos => {
            root.querySelector('#loc-lat').value = pos.coords.latitude.toFixed(4);
            root.querySelector('#loc-lng').value = pos.coords.longitude.toFixed(4);
            root.querySelector('#loc-label').value = 'Current Location';
            root.querySelector('#loc-addr').value = 'Shared via Vibe Chat GPS';
            showToast('Location detected!', 'success');
          },
          () => showToast('Location permission denied — edit manually below', 'info')
        );
      };
      root.querySelector('#loc-send').onclick = async () => {
        const label = root.querySelector('#loc-label').value.trim() || 'Shared Location';
        await ctx.sendMessage(chatId, {
          type: 'location',
          body: label,
          metadata: {
            label,
            address: root.querySelector('#loc-addr').value.trim(),
            lat: Number(root.querySelector('#loc-lat').value) || 12.9763,
            lng: Number(root.querySelector('#loc-lng').value) || 77.5929
          }
        });
        closeModal();
      };
    }
  });
}

export function openContactShareModal(ctx, chatId) {
  openModal({
    title: 'Share Contact Card',
    bodyHtml: `
      <div style="display:flex;flex-direction:column;gap:4px;max-height:300px;overflow-y:auto">
        ${ctx.users.map(u => `
          <button type="button" class="list-card" data-cid="${u.id}">
            ${avatarHtml(u, 'sm')}
            <div class="list-card-body">
              <div class="list-card-title">${escapeHtml(u.displayName)}</div>
              <div class="list-card-sub">${escapeHtml(u.phone || '@' + u.username)}</div>
            </div>
          </button>
        `).join('')}
      </div>
    `,
    onMount: (root) => {
      root.querySelectorAll('[data-cid]').forEach(btn => {
        btn.onclick = async () => {
          const u = ctx.users.find(x => x.id === btn.dataset.cid);
          if (!u) return;
          await ctx.sendMessage(chatId, {
            type: 'contact',
            body: u.displayName,
            metadata: { userId: u.id, displayName: u.displayName, phone: u.phone, about: u.about, avatarUrl: u.avatarUrl }
          });
          closeModal();
        };
      });
    }
  });
}

export function openDoodleModal(ctx, chatId) {
  openModal({
    title: 'Draw a Sketch Note',
    wide: true,
    bodyHtml: `
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
        ${['#111b21', '#008069', '#e11d48', '#0284c7', '#d97706', '#ffffff'].map((c, i) => `
          <button type="button" class="doodle-color" data-color="${c}" style="width:28px;height:28px;border-radius:50%;background:${c};border:2px solid ${i === 0 ? 'var(--accent)' : 'var(--border-strong)'}"></button>
        `).join('')}
        <input id="doodle-size" type="range" min="2" max="16" value="4" style="width:90px" />
        <button type="button" id="doodle-clear" class="btn btn-secondary btn-sm">Clear</button>
      </div>
      <canvas id="doodle-canvas" class="doodle-canvas" width="540" height="300"></canvas>
      <input id="doodle-caption" placeholder="Add a caption (optional)" style="padding:10px 12px;border-radius:10px;border:1.5px solid var(--border-subtle);background:var(--bg-input)" />
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" id="doodle-cancel">Cancel</button>
      <button type="button" class="btn btn-primary" id="doodle-send">Send Drawing</button>
    `,
    onMount: (root) => {
      const canvas = root.querySelector('#doodle-canvas');
      const g = canvas.getContext('2d');
      g.fillStyle = '#ffffff';
      g.fillRect(0, 0, canvas.width, canvas.height);
      g.lineCap = 'round';
      g.lineJoin = 'round';
      let color = '#111b21', drawing = false, lastX = 0, lastY = 0;
      const getPos = (e) => {
        const rect = canvas.getBoundingClientRect();
        const pt = e.touches ? e.touches[0] : e;
        return {
          x: (pt.clientX - rect.left) * (canvas.width / rect.width),
          y: (pt.clientY - rect.top) * (canvas.height / rect.height)
        };
      };
      const start = (e) => { drawing = true; const p = getPos(e); lastX = p.x; lastY = p.y; };
      const move = (e) => {
        if (!drawing) return;
        e.preventDefault();
        const p = getPos(e);
        g.strokeStyle = color;
        g.lineWidth = Number(root.querySelector('#doodle-size').value);
        g.beginPath();
        g.moveTo(lastX, lastY);
        g.lineTo(p.x, p.y);
        g.stroke();
        lastX = p.x; lastY = p.y;
      };
      const stop = () => { drawing = false; };
      canvas.addEventListener('mousedown', start);
      canvas.addEventListener('mousemove', move);
      window.addEventListener('mouseup', stop);
      canvas.addEventListener('touchstart', start, { passive: false });
      canvas.addEventListener('touchmove', move, { passive: false });
      canvas.addEventListener('touchend', stop);

      root.querySelectorAll('.doodle-color').forEach(btn => {
        btn.onclick = () => {
          color = btn.dataset.color;
          root.querySelectorAll('.doodle-color').forEach(b => b.style.borderColor = b === btn ? 'var(--accent)' : 'var(--border-strong)');
        };
      });
      root.querySelector('#doodle-clear').onclick = () => { g.fillStyle = '#fff'; g.fillRect(0, 0, canvas.width, canvas.height); };
      root.querySelector('#doodle-cancel').onclick = closeModal;
      root.querySelector('#doodle-send').onclick = () => {
        canvas.toBlob(async (blob) => {
          if (!blob) return;
          const fd = new FormData();
          fd.append('file', blob, `sketch-${Date.now()}.png`);
          try {
            const up = await apiFetch('/api/upload', { method: 'POST', body: fd }, ctx.token);
            await ctx.sendMessage(chatId, {
              type: 'image',
              body: root.querySelector('#doodle-caption').value.trim(),
              mediaUrl: up.url,
              mediaName: up.name,
              mediaSize: up.size,
              mediaMime: up.mime
            });
            closeModal();
          } catch (err) { showToast(err.message, 'error'); }
        }, 'image/png');
      };
    }
  });
}

export function openMediaPreviewModal(ctx, chatId, files) {
  const file = files[0];
  if (!file) return;
  const isImage = file.type.startsWith('image/');
  const isVideo = file.type.startsWith('video/');
  const previewUrl = (isImage || isVideo) ? URL.createObjectURL(file) : '';
  openModal({
    title: isImage ? 'Send Photo' : isVideo ? 'Send Video' : 'Send Document',
    bodyHtml: `
      ${isImage ? `<img src="${previewUrl}" style="max-height:280px;border-radius:12px;margin:0 auto;object-fit:contain" />` : ''}
      ${isVideo ? `<video src="${previewUrl}" controls style="max-height:260px;border-radius:12px;width:100%"></video>` : ''}
      ${(!isImage && !isVideo) ? `<div class="msg-doc-card"><div class="doc-icon-box">${escapeHtml((file.name.split('.').pop() || 'FILE').slice(0,4))}</div><div class="doc-info"><div class="doc-name">${escapeHtml(file.name)}</div><div class="doc-size">${formatBytes(file.size)}</div></div></div>` : ''}
      <input id="mp-caption" placeholder="Add a caption..." style="padding:11px 14px;border-radius:10px;border:1.5px solid var(--border-subtle);background:var(--bg-input)" />
      ${(isImage || isVideo) ? `<label style="display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer"><input id="mp-view-once" type="checkbox" style="width:auto" /> Send as <strong>View once</strong> (hides after opening)</label>` : ''}
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" id="mp-cancel">Cancel</button>
      <button type="button" class="btn btn-primary" id="mp-send">Send</button>
    `,
    onMount: (root) => {
      root.querySelector('#mp-cancel').onclick = () => { if (previewUrl) URL.revokeObjectURL(previewUrl); closeModal(); };
      root.querySelector('#mp-send').onclick = async () => {
        const caption = root.querySelector('#mp-caption').value.trim();
        const viewOnce = Boolean(root.querySelector('#mp-view-once')?.checked);
        try {
          for (const f of files) {
            const fd = new FormData();
            fd.append('file', f);
            const up = await apiFetch('/api/upload', { method: 'POST', body: fd }, ctx.token);
            const kind = f.type.startsWith('image/') ? 'image' : f.type.startsWith('video/') ? 'video' : f.type.startsWith('audio/') ? 'audio' : 'file';
            await ctx.sendMessage(chatId, {
              type: kind,
              body: f === file ? caption : '',
              mediaUrl: up.url,
              mediaName: up.name,
              mediaSize: up.size,
              mediaMime: up.mime,
              viewOnce: viewOnce && (kind === 'image' || kind === 'video')
            });
          }
          if (previewUrl) URL.revokeObjectURL(previewUrl);
          closeModal();
        } catch (err) { showToast(err.message, 'error'); }
      };
    }
  });
}

// ---------- Forward & Message Info & Pin Lock ----------
export function openForwardModal(ctx, messageId) {
  openModal({
    title: 'Forward Message To...',
    bodyHtml: `
      <div style="display:flex;flex-direction:column;gap:4px;max-height:300px;overflow-y:auto">
        ${ctx.chats.map(c => `
          <label class="list-card" style="padding:8px 10px;border-radius:10px">
            <input type="checkbox" class="fwd-cb" value="${c.id}" style="width:auto" />
            ${avatarHtml(c, 'sm')}
            <span style="font-size:14px;font-weight:500">${escapeHtml(c.name)}</span>
          </label>
        `).join('')}
      </div>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" id="fwd-cancel">Cancel</button>
      <button type="button" class="btn btn-primary" id="fwd-send">Forward</button>
    `,
    onMount: (root) => {
      root.querySelector('#fwd-cancel').onclick = closeModal;
      root.querySelector('#fwd-send').onclick = async () => {
        const targetChatIds = Array.from(root.querySelectorAll('.fwd-cb:checked')).map(i => i.value);
        if (!targetChatIds.length) return showToast('Select at least one chat', 'error');
        try {
          await apiFetch('/api/messages/forward', { method: 'POST', body: { messageId, targetChatIds } }, ctx.token);
          closeModal();
          showToast(`Forwarded to ${targetChatIds.length} chat(s)`, 'success');
        } catch (err) { showToast(err.message, 'error'); }
      };
    }
  });
}

export async function openMessageInfoModal(ctx, messageId) {
  try {
    const res = await apiFetch(`/api/messages/${messageId}/info`, {}, ctx.token);
    const m = res.message;
    const receipts = m.receipts || [];
    openModal({
      title: 'Message Info',
      bodyHtml: `
        <div style="padding:12px 14px;border-radius:12px;background:var(--bg-bubble-out);font-size:14px">
          ${escapeHtml(m.body || `[${m.type}]`)}
          <div style="font-size:11px;color:var(--text-muted);text-align:right;margin-top:4px">${formatTime(m.createdAt)}</div>
        </div>
        <div class="drawer-section" style="padding:8px 0">
          <div class="drawer-section-title" style="color:var(--tick-read)">Read By</div>
          ${receipts.filter(r => r.readAt).map(r => `
            <div class="list-card" style="padding:6px 0">${avatarHtml(r, 'sm')}<div class="list-card-body"><div class="list-card-title">${escapeHtml(r.displayName)}</div><div class="list-card-sub">${formatDateDivider(r.readAt)} · ${formatTime(r.readAt)}</div></div></div>
          `).join('') || `<p style="font-size:12.5px;color:var(--text-muted);margin:4px 0">Not read yet</p>`}
        </div>
        <div class="drawer-section" style="padding:8px 0;border-bottom:none">
          <div class="drawer-section-title">Delivered To</div>
          ${receipts.filter(r => r.deliveredAt && !r.readAt).map(r => `
            <div class="list-card" style="padding:6px 0">${avatarHtml(r, 'sm')}<div class="list-card-body"><div class="list-card-title">${escapeHtml(r.displayName)}</div><div class="list-card-sub">${formatDateDivider(r.deliveredAt)} · ${formatTime(r.deliveredAt)}</div></div></div>
          `).join('') || `<p style="font-size:12.5px;color:var(--text-muted);margin:4px 0">All delivered receipts read or pending</p>`}
        </div>
      `
    });
  } catch (err) { showToast(err.message, 'error'); }
}

export function openPinPromptModal(ctx, { title = 'Enter Chat Lock PIN', mode = 'verify', onSuccess }) {
  openModal({
    title,
    bodyHtml: `
      <p style="margin:0;font-size:13.5px;color:var(--text-secondary)">${mode === 'setup' ? 'Set a 4-digit PIN to protect locked chats.' : 'Enter your 4-digit PIN to unlock.'}</p>
      <div class="field"><input id="pin-input" type="password" inputmode="numeric" maxlength="4" placeholder="••••" style="text-align:center;font-size:24px;letter-spacing:10px" autofocus /></div>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" id="pin-cancel">Cancel</button>
      <button type="button" class="btn btn-primary" id="pin-ok">${mode === 'setup' ? 'Save PIN' : 'Unlock'}</button>
    `,
    onMount: (root) => {
      root.querySelector('#pin-cancel').onclick = closeModal;
      root.querySelector('#pin-ok').onclick = async () => {
        const pin = root.querySelector('#pin-input').value.trim();
        if (!/^\d{4}$/.test(pin)) return showToast('Enter a 4-digit PIN', 'error');
        try {
          if (mode === 'setup') {
            await apiFetch('/api/me/chat-lock-pin', { method: 'POST', body: { pin } }, ctx.token);
            ctx.user.hasChatLockPin = true;
            closeModal();
            showToast('Chat Lock PIN saved!', 'success');
            if (onSuccess) onSuccess();
          } else {
            const res = await apiFetch('/api/me/verify-pin', { method: 'POST', body: { pin } }, ctx.token);
            if (!res.valid) return showToast('Incorrect PIN', 'error');
            closeModal();
            if (onSuccess) onSuccess();
          }
        } catch (err) { showToast(err.message, 'error'); }
      };
    }
  });
}

// ---------- Status / Story Creator & Full-Screen Viewer ----------
export function openCreateStatusModal(ctx) {
  const colors = ['#0d5f4e', '#0369a1', '#9a3412', '#1e293b', '#be123c', '#3f6212'];
  openModal({
    title: 'Post a Status Update',
    bodyHtml: `
      <div class="auth-tabs" style="margin-bottom:4px">
        <button type="button" id="st-mode-text" class="auth-tab active">Text Status</button>
        <button type="button" id="st-mode-media" class="auth-tab">Photo / Video</button>
      </div>
      <div id="st-text-pane" style="display:flex;flex-direction:column;gap:12px">
        <textarea id="st-text" rows="4" placeholder="Type a status update..." style="background:${colors[0]};color:#fff;font-size:19px;font-weight:700;text-align:center;border-radius:14px;padding:24px;border:none;outline:none"></textarea>
        <div class="swatch-row">
          ${colors.map((c, i) => `<button type="button" class="accent-swatch st-bg-swatch ${i === 0 ? 'active' : ''}" data-bg="${c}" style="background:${c}"></button>`).join('')}
        </div>
      </div>
      <div id="st-media-pane" class="hidden" style="display:flex;flex-direction:column;gap:10px">
        <button type="button" id="st-pick-file" class="btn btn-secondary">${icon('image')} Choose photo or video</button>
        <div id="st-media-preview"></div>
        <input id="st-caption" placeholder="Add a caption..." style="padding:10px 12px;border-radius:10px;border:1.5px solid var(--border-subtle);background:var(--bg-input)" />
      </div>
      <div class="field"><label>Who can see this?</label>
        <select id="st-privacy">
          <option value="contacts">My contacts</option>
          <option value="only">Only share with...</option>
        </select>
      </div>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" id="st-cancel">Cancel</button>
      <button type="button" class="btn btn-primary" id="st-post">Share Status</button>
    `,
    onMount: (root) => {
      let mode = 'text', bgColor = colors[0], mediaUrl = '';
      root.querySelector('#st-mode-text').onclick = () => {
        mode = 'text';
        root.querySelector('#st-mode-text').classList.add('active');
        root.querySelector('#st-mode-media').classList.remove('active');
        root.querySelector('#st-text-pane').classList.remove('hidden');
        root.querySelector('#st-media-pane').classList.add('hidden');
      };
      root.querySelector('#st-mode-media').onclick = () => {
        mode = 'media';
        root.querySelector('#st-mode-media').classList.add('active');
        root.querySelector('#st-mode-text').classList.remove('active');
        root.querySelector('#st-media-pane').classList.remove('hidden');
        root.querySelector('#st-text-pane').classList.add('hidden');
      };
      root.querySelectorAll('.st-bg-swatch').forEach(sw => {
        sw.onclick = () => {
          bgColor = sw.dataset.bg;
          root.querySelector('#st-text').style.background = bgColor;
          root.querySelectorAll('.st-bg-swatch').forEach(b => b.classList.toggle('active', b === sw));
        };
      });
      root.querySelector('#st-pick-file').onclick = () => {
        const inp = document.getElementById('file-input-status');
        inp.onchange = async () => {
          if (!inp.files[0]) return;
          const fd = new FormData();
          fd.append('file', inp.files[0]);
          try {
            const up = await apiFetch('/api/upload', { method: 'POST', body: fd }, ctx.token);
            mediaUrl = up.url;
            root.querySelector('#st-media-preview').innerHTML = up.mime.startsWith('video/')
              ? `<video src="${up.url}" controls style="max-height:180px;border-radius:10px;width:100%"></video>`
              : `<img src="${up.url}" style="max-height:180px;border-radius:10px;margin:0 auto" />`;
          } catch (err) { showToast(err.message, 'error'); }
          inp.value = '';
        };
        inp.click();
      };
      root.querySelector('#st-cancel').onclick = closeModal;
      root.querySelector('#st-post').onclick = async () => {
        try {
          const payload = mode === 'text'
            ? { type: 'text', text: root.querySelector('#st-text').value.trim(), bgColor, privacy: root.querySelector('#st-privacy').value }
            : { type: /\.(mp4|webm|mov)$/i.test(mediaUrl) ? 'video' : 'image', mediaUrl, caption: root.querySelector('#st-caption').value.trim(), privacy: root.querySelector('#st-privacy').value };
          await apiFetch('/api/statuses', { method: 'POST', body: payload }, ctx.token);
          closeModal();
          await ctx.loadStatuses();
          showToast('Status posted for 24 hours!', 'success');
        } catch (err) { showToast(err.message, 'error'); }
      };
    }
  });
}

let storyTimer = null;
export function openStoryViewer(ctx, bucket) {
  const viewer = document.getElementById('story-viewer');
  let index = 0;
  let paused = false;

  const stop = () => {
    if (storyTimer) clearInterval(storyTimer);
    storyTimer = null;
    viewer.classList.add('hidden');
    viewer.innerHTML = '';
    ctx.loadStatuses();
  };

  const showSlide = async () => {
    if (storyTimer) clearInterval(storyTimer);
    const st = bucket.statuses[index];
    if (!st) return stop();
    if (!bucket.isMe) apiFetch(`/api/statuses/${st.id}/view`, { method: 'POST' }, ctx.token).catch(() => {});

    viewer.innerHTML = `
      <div class="story-stage">
        <div class="story-progress">
          ${bucket.statuses.map((_, i) => `<div class="story-prog-seg"><div class="story-prog-fill" id="st-prog-${i}" style="width:${i < index ? '100%' : '0%'}"></div></div>`).join('')}
        </div>
        <div class="story-header">
          ${avatarHtml(bucket.user, 'sm')}
          <div style="flex:1;min-width:0">
            <strong style="font-size:14px;display:block">${escapeHtml(bucket.isMe ? 'My Status' : bucket.user.displayName)}</strong>
            <span style="font-size:11.5px;opacity:0.8">${formatTime(st.createdAt)}</span>
          </div>
          ${bucket.isMe ? `<button id="st-del-btn" class="icon-btn" style="color:#fff" title="Delete">${icon('trash')}</button>` : ''}
          <button id="st-close-btn" class="icon-btn" style="color:#fff" aria-label="Close">${icon('x')}</button>
        </div>
        <div class="story-content">
          <div class="story-nav-hit story-nav-prev"></div>
          <div class="story-nav-hit story-nav-next"></div>
          ${st.type === 'text'
            ? `<div class="story-text-canvas" style="background:${escapeHtml(st.bgColor || '#0d5f4e')}">${escapeHtml(st.text)}</div>`
            : st.type === 'video'
              ? `<video src="${escapeHtml(st.mediaUrl)}" autoplay playsinline muted></video>`
              : `<img src="${escapeHtml(st.mediaUrl)}" alt="Status" />`}
          ${st.caption ? `<div class="story-caption">${escapeHtml(st.caption)}</div>` : ''}
        </div>
        <div class="story-footer">
          ${bucket.isMe
            ? `<div style="flex:1;text-align:center;color:#fff;font-size:13px;background:rgba(0,0,0,0.45);padding:8px 14px;border-radius:99px">${icon('eye')} ${st.viewers?.length || 0} views · ${st.likesCount || 0} likes</div>`
            : `<input id="st-reply-inp" class="story-reply-input" placeholder="Reply to ${escapeHtml(bucket.user.displayName)}..." />
               <button id="st-like-btn" class="icon-btn" style="color:#fff;background:rgba(0,0,0,0.45)">${st.liked ? icon('heartFill') : icon('heart')}</button>
               <button id="st-reply-send" class="icon-btn" style="color:#fff;background:var(--accent)">${icon('send')}</button>`}
        </div>
      </div>
    `;
    viewer.classList.remove('hidden');

    viewer.querySelector('#st-close-btn').onclick = stop;
    viewer.querySelector('.story-nav-prev').onclick = () => { if (index > 0) { index--; showSlide(); } };
    viewer.querySelector('.story-nav-next').onclick = () => { index++; showSlide(); };
    if (bucket.isMe && viewer.querySelector('#st-del-btn')) {
      viewer.querySelector('#st-del-btn').onclick = async () => {
        await apiFetch(`/api/statuses/${st.id}`, { method: 'DELETE' }, ctx.token);
        showToast('Status deleted');
        stop();
      };
    } else {
      const inp = viewer.querySelector('#st-reply-inp');
      inp.onfocus = () => { paused = true; };
      inp.onblur = () => { paused = false; };
      const sendReply = async () => {
        const txt = inp.value.trim();
        if (!txt) return;
        const dm = await apiFetch('/api/chats/direct', { method: 'POST', body: { userId: bucket.user.id } }, ctx.token);
        await ctx.sendMessage(dm.chat.id, { type: 'text', body: `↩️ _Status reply:_ ${txt}` });
        showToast('Reply sent!', 'success');
        stop();
        ctx.openChat(dm.chat.id);
      };
      viewer.querySelector('#st-reply-send').onclick = sendReply;
      inp.onkeydown = (e) => { if (e.key === 'Enter') sendReply(); };
      viewer.querySelector('#st-like-btn').onclick = async () => {
        const res = await apiFetch(`/api/statuses/${st.id}/like`, { method: 'POST' }, ctx.token);
        st.liked = res.liked;
        viewer.querySelector('#st-like-btn').innerHTML = st.liked ? icon('heartFill') : icon('heart');
      };
    }

    let pct = 0;
    const fill = viewer.querySelector(`#st-prog-${index}`);
    storyTimer = setInterval(() => {
      if (paused) return;
      pct += 2;
      if (fill) fill.style.width = `${Math.min(100, pct)}%`;
      if (pct >= 100) {
        index++;
        showSlide();
      }
    }, 110);
  };
  showSlide();
}

// ---------- WebRTC Call Overlay Manager ----------
export function createCallManager(ctx) {
  let state = null;
  let pc = null;
  let localStream = null;
  let durationTimer = null;
  let seconds = 0;
  let muted = false;
  let camOff = false;
  let minimized = false;

  const overlay = () => document.getElementById('call-overlay');

  const cleanup = () => {
    if (durationTimer) clearInterval(durationTimer);
    durationTimer = null;
    if (localStream) {
      localStream.getTracks().forEach(t => t.stop());
      localStream = null;
    }
    if (pc) {
      pc.close();
      pc = null;
    }
    state = null;
    seconds = 0;
    muted = false;
    camOff = false;
    minimized = false;
    const el = overlay();
    if (el) { el.classList.add('hidden'); el.classList.remove('minimized'); el.innerHTML = ''; }
  };

  const render = () => {
    const el = overlay();
    if (!state || !el) return;
    el.classList.remove('hidden');
    el.classList.toggle('minimized', minimized);

    if (minimized) {
      el.innerHTML = `
        <div style="display:flex;align-items:center;gap:10px;width:100%">
          ${avatarHtml(state.peer, 'sm')}
          <div style="flex:1;min-width:0">
            <strong style="font-size:13px;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(state.peer?.displayName || state.title)}</strong>
            <span style="font-size:11.5px;opacity:0.8">${state.phase === 'connected' ? formatDuration(seconds) : 'Ringing...'}</span>
          </div>
          <button id="call-max-btn" class="icon-btn" style="color:#fff">${icon('maximize')}</button>
          <button id="call-end-btn" class="call-ctrl-btn hangup" style="width:36px;height:36px">${icon('phoneOff')}</button>
        </div>
      `;
    } else {
      const isIncoming = state.phase === 'incoming';
      const statusText = state.phase === 'connected'
        ? formatDuration(seconds)
        : state.phase === 'incoming'
          ? `Incoming ${state.type} call...`
          : state.phase === 'ringing' ? 'Ringing...' : 'Connecting...';

      el.innerHTML = `
        <div style="width:100%;display:flex;justify-content:space-between;align-items:center">
          <div style="display:flex;align-items:center;gap:8px;opacity:0.85;font-size:13px">${icon('lock')} <span>End-to-end encrypted WebRTC</span></div>
          ${state.phase === 'connected' ? `<button id="call-min-btn" class="icon-btn" style="color:#fff" title="Minimize">${icon('minimize')}</button>` : ''}
        </div>
        ${state.type === 'video' && state.phase === 'connected'
          ? `<div class="call-video-stage">
               <video id="call-remote-video" autoplay playsinline></video>
               <div id="call-remote-fallback" style="position:absolute;display:flex;flex-direction:column;align-items:center;gap:12px">
                 ${avatarHtml(state.peer, 'xl')}
                 <strong style="font-size:20px">${escapeHtml(state.peer?.displayName || state.title)}</strong>
                 <span style="font-size:13px;opacity:0.75">${state.demoMode ? 'Simulated HD Call Active' : 'Connected'} · ${formatDuration(seconds)}</span>
               </div>
               <video id="call-local-video" class="call-local-pip" autoplay playsinline muted></video>
             </div>`
          : `<div style="display:flex;flex-direction:column;align-items:center;text-align:center">
               <div class="call-ring-wrap ${state.phase !== 'connected' ? 'ringing' : ''}">${avatarHtml(state.peer, 'xl')}</div>
               <h2 style="margin:6px 0 4px;font-family:var(--font-display);font-size:26px">${escapeHtml(state.peer?.displayName || state.title)}</h2>
               <p id="call-status-txt" style="margin:0;opacity:0.82;font-size:15px">${statusText}</p>
             </div>`}
        <div class="call-controls">
          ${isIncoming
            ? `<button id="call-reject-btn" class="call-ctrl-btn hangup" title="Decline">${icon('phoneOff')}</button>
               <button id="call-accept-btn" class="call-ctrl-btn accept" title="Answer">${icon(state.type === 'video' ? 'video' : 'phone')}</button>`
            : `<button id="call-mute-btn" class="call-ctrl-btn ${muted ? 'off' : ''}" title="Mute">${icon(muted ? 'micOff' : 'mic')}</button>
               ${state.type === 'video' ? `<button id="call-cam-btn" class="call-ctrl-btn ${camOff ? 'off' : ''}" title="Camera">${icon(camOff ? 'videoOff' : 'video')}</button>` : ''}
               <button id="call-screen-btn" class="call-ctrl-btn" title="Share screen">${icon('monitor')}</button>
               <button id="call-end-btn" class="call-ctrl-btn hangup" title="End call">${icon('phoneOff')}</button>`}
        </div>
      `;
    }

    if (state.type === 'video' && localStream) {
      const lv = el.querySelector('#call-local-video');
      if (lv) lv.srcObject = localStream;
    }
    el.querySelector('#call-min-btn')?.addEventListener('click', () => { minimized = true; render(); });
    el.querySelector('#call-max-btn')?.addEventListener('click', () => { minimized = false; render(); });
    el.querySelector('#call-mute-btn')?.addEventListener('click', () => {
      muted = !muted;
      localStream?.getAudioTracks().forEach(t => t.enabled = !muted);
      render();
    });
    el.querySelector('#call-cam-btn')?.addEventListener('click', () => {
      camOff = !camOff;
      localStream?.getVideoTracks().forEach(t => t.enabled = !camOff);
      render();
    });
    el.querySelector('#call-screen-btn')?.addEventListener('click', async () => {
      try {
        const scr = await navigator.mediaDevices.getDisplayMedia({ video: true });
        const track = scr.getVideoTracks()[0];
        const sender = pc?.getSenders().find(s => s.track?.kind === 'video');
        if (sender) sender.replaceTrack(track);
        const lv = el.querySelector('#call-local-video');
        if (lv) lv.srcObject = scr;
        showToast('Screen sharing started', 'success');
      } catch { showToast('Screen share unavailable', 'info'); }
    });
    el.querySelector('#call-end-btn')?.addEventListener('click', () => endCall());
    el.querySelector('#call-reject-btn')?.addEventListener('click', () => {
      ctx.socket?.emit('call:reject', { callId: state.callId, targetUserId: state.peer.id });
      cleanup();
    });
    el.querySelector('#call-accept-btn')?.addEventListener('click', () => acceptIncoming());
  };

  const startTimer = () => {
    if (durationTimer) clearInterval(durationTimer);
    seconds = 0;
    durationTimer = setInterval(() => {
      seconds++;
      const t = overlay().querySelector('#call-status-txt');
      if (t && state?.phase === 'connected') t.textContent = formatDuration(seconds);
      if (minimized) render();
    }, 1000);
  };

  const getMedia = async (type) => {
    try {
      return await navigator.mediaDevices.getUserMedia({ audio: true, video: type === 'video' });
    } catch {
      return null;
    }
  };

  const initPeer = (targetUserId, callId) => {
    pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
    if (localStream) localStream.getTracks().forEach(tr => pc.addTrack(tr, localStream));
    pc.onicecandidate = (e) => {
      if (e.candidate) ctx.socket?.emit('webrtc:ice', { callId, targetUserId, candidate: e.candidate });
    };
    pc.ontrack = (e) => {
      const rv = overlay().querySelector('#call-remote-video');
      const fb = overlay().querySelector('#call-remote-fallback');
      if (rv && e.streams[0]) {
        rv.srcObject = e.streams[0];
        if (fb) fb.style.display = 'none';
      }
    };
  };

  const startCall = async ({ chatId, peer, type = 'voice', isDemoBot = false }) => {
    const callId = crypto.randomUUID ? crypto.randomUUID() : String(Date.now());
    state = { callId, chatId, peer, type, phase: 'ringing', demoMode: isDemoBot, title: peer?.displayName || 'Group Call' };
    playChime('ring');
    render();
    localStream = await getMedia(type);
    if (isDemoBot || !peer) {
      // Realistic simulated demo call experience
      setTimeout(() => {
        if (!state || state.callId !== callId) return;
        state.phase = 'connected';
        startTimer();
        render();
      }, 1800);
    } else {
      initPeer(peer.id, callId);
      ctx.socket?.emit('call:invite', { callId, targetUserId: peer.id, chatId, type });
    }
  };

  const handleIncoming = ({ callId, fromUser, chatId, type }) => {
    if (state) {
      ctx.socket?.emit('call:reject', { callId, targetUserId: fromUser.id, reason: 'busy' });
      return;
    }
    state = { callId, chatId, peer: fromUser, type, phase: 'incoming', demoMode: false };
    playChime('ring');
    render();
  };

  const acceptIncoming = async () => {
    if (!state) return;
    localStream = await getMedia(state.type);
    initPeer(state.peer.id, state.callId);
    state.phase = 'connected';
    startTimer();
    ctx.socket?.emit('call:accept', { callId: state.callId, targetUserId: state.peer.id });
    render();
  };

  const handleAccepted = async () => {
    if (!state || !pc) return;
    state.phase = 'connected';
    startTimer();
    render();
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    ctx.socket?.emit('webrtc:offer', { callId: state.callId, targetUserId: state.peer.id, sdp: offer });
  };

  const handleOffer = async ({ sdp, fromUserId }) => {
    if (!pc) return;
    await pc.setRemoteDescription(new RTCSessionDescription(sdp));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    ctx.socket?.emit('webrtc:answer', { callId: state.callId, targetUserId: fromUserId, sdp: answer });
  };

  const handleAnswer = async ({ sdp }) => {
    if (!pc) return;
    await pc.setRemoteDescription(new RTCSessionDescription(sdp));
  };

  const handleIce = async ({ candidate }) => {
    if (!pc || !candidate) return;
    try { await pc.addIceCandidate(new RTCIceCandidate(candidate)); } catch { /* ignore */ }
  };

  const endCall = async (fromRemote = false) => {
    if (!state) return;
    const saved = { ...state, duration: seconds };
    if (!fromRemote && saved.peer?.id && !saved.demoMode) {
      ctx.socket?.emit('call:end', { callId: saved.callId, targetUserId: saved.peer.id });
    }
    try {
      await apiFetch('/api/calls', {
        method: 'POST',
        body: {
          chatId: saved.chatId,
          calleeId: saved.peer?.id || null,
          type: saved.type,
          status: saved.phase === 'connected' ? 'ended' : 'missed',
          durationSeconds: saved.duration
        }
      }, ctx.token);
      ctx.loadCalls();
    } catch { /* ignore */ }
    cleanup();
    showToast(saved.phase === 'connected' ? `Call ended (${formatDuration(saved.duration)})` : 'Call ended');
  };

  return { startCall, handleIncoming, handleAccepted, handleOffer, handleAnswer, handleIce, endCall, cleanup };
}

export function openShortcutsModal() {
  openModal({
    title: 'Keyboard Shortcuts',
    bodyHtml: `
      <div style="display:grid;grid-template-columns:1fr auto;gap:10px 20px;font-size:13.5px;align-items:center">
        <span>Quick search chats &amp; messages</span><kbd style="padding:3px 8px;border-radius:6px;background:var(--bg-pill);font-family:monospace">Ctrl + K</kbd>
        <span>Switch to Chats / Status / Calls</span><kbd style="padding:3px 8px;border-radius:6px;background:var(--bg-pill);font-family:monospace">Alt + 1..5</kbd>
        <span>Send message</span><kbd style="padding:3px 8px;border-radius:6px;background:var(--bg-pill);font-family:monospace">Enter</kbd>
        <span>New line in composer</span><kbd style="padding:3px 8px;border-radius:6px;background:var(--bg-pill);font-family:monospace">Shift + Enter</kbd>
        <span>Close modal, drawer, or chat</span><kbd style="padding:3px 8px;border-radius:6px;background:var(--bg-pill);font-family:monospace">Escape</kbd>
      </div>
    `
  });
}
