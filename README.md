# Vibe Chat

**Vibe Chat** is a full-featured, real-time WhatsApp-inspired messaging web application built with **Node.js (v22+)**, **Express 5**, **Socket.IO**, **WebRTC**, **SQLite (`node:sqlite`)**, and modular **Vanilla HTML / CSS / JavaScript**.

---

## Features

### Real-Time Messaging & Media
- **1-to-1 DMs, Groups, Communities, Broadcast Channels & "Message Yourself" Notes**
- Live **Socket.IO** message delivery, **typing & audio-recording indicators**, online/last-seen presence, and **read receipts** (sent ✓ / delivered ✓✓ / read blue ✓✓)
- **Rich Message Types**:
  - Text with WhatsApp-style formatting (`*bold*`, `_italic_`, `~strikethrough~`, `` `code` ``) and auto link previews
  - Photos & videos with **drag-and-drop upload**, caption preview, full-screen lightbox viewer, and **View Once** mode
  - Documents & file sharing (up to 25 MB) with download support
  - **Voice notes** (`MediaRecorder` recording with live timer, graceful fallback when no microphone is available, custom waveform player with `1x` / `1.5x` / `2x` speed)
  - **Interactive Polls** (single or multi-choice, live vote bars & percentages)
  - **Event Cards** (date/time, location, RSVP buttons: Going / Maybe / Can't)
  - **Location Sharing** (GPS detection or manual coordinates + Google Maps link)
  - **Contact Cards** (one-click "Message")
  - **Custom Vector Stickers** & searchable emoji picker
  - **Built-in Sketch / Doodle Pad** to draw and send custom image notes
- **Message Actions**: Emoji reactions, Reply/Quote (click to jump & highlight), Forward to multiple chats, Edit with `(edited)` label, Delete for me / Delete for everyone, Star/Unstar, Pin message banner, Copy text, and **Message Info** (delivered/read timestamps)
- **Disappearing Messages**: Off / 1 min (demo) / 24 hours / 7 days / 90 days
- **Persisted Drafts** & **Full-Text Global + In-Chat Search**

### Organization, Stories, Communities & Channels
- **Chat Filters**: All, Unread, Favorites, Groups
- **Chat Management**: Pin, Mute, Archive folder, **Chat Lock (4-digit PIN vault)**, Mark unread/read, Clear, Delete, Export (`.txt` / `.json`)
- **24-Hour Status / Stories**: Text statuses (custom palettes) & photo/video statuses, privacy picker, full-screen story viewer with segmented progress bars, views/likes tracking, and direct DM reply
- **Communities**: Announcement channels + linked subgroups
- **Channels**: Discover, follow/unfollow, owner broadcasts, emoji reactions

### Calling & Settings
- **Voice & Video Calls**: Full **WebRTC** signaling over Socket.IO (`offer`, `answer`, `ice-candidate`), screen sharing, mute/camera toggles, minimizable floating PIP widget, **shareable Call Links**, and call history log (simulated call mode when calling offline demo contacts)
- **Customization**: Light & Dark modes, 4 accent palettes (Emerald, Ocean, Amber, Coral), 6 chat wallpapers, font sizing, enter-to-send toggle, synthesized Web Audio notification chimes
- **Security & Data**: Scrypt password/PIN hashing, SHA-256 hashed revocable sessions (**Linked Devices**), blocked contacts manager, profile editor with QR code card, storage breakdown, and full JSON backup export

---

## Quick Start

Requires **Node.js >= 22.5** (uses built-in `node:sqlite`).

```bash
npm install
npm start
```

Open `http://localhost:3000` in your browser.

### Demo Accounts
All seeded demo accounts use password `vibe1234` (or use the one-click switcher on the login screen):
- `aarav` — Aarav Mehta (default demo user)
- `priya` — Priya Nair
- `maya` — Maya Kapoor
- `kabir` — Kabir Sharma
- `rohan` — Rohan Verma

To reset and re-seed the database:
```bash
npm run seed
```

---

## Keyboard Shortcuts
- `Ctrl + K` — Quick search chats & messages
- `Alt + 1..5` — Switch between Chats, Status, Channels, Communities, Calls
- `Enter` / `Shift + Enter` — Send message / New line
- `Escape` — Close modal, popover, lightbox, or drawer

---

## Project Structure

```
server/
  db.js        # SQLite schema, scrypt/session security helpers, expiry pruning
  seed.js      # Rich initial demo seed data
  bots.js      # Contextual auto-replies for offline demo contacts
  queries.js   # Message/chat/status/call hydration queries
  index.js     # Express 5 REST API, Multer uploads, Socket.IO & WebRTC signaling
public/
  index.html   # App shell & semantic containers
  manifest.json
  css/
    tokens.css # Design system tokens, Light/Dark themes, accents & wallpapers
    styles.css # Complete Vanilla CSS component & responsive styles
  js/
    utils.js   # Icons, formatters, Web Audio chimes, QR generator, API helper
    stickers.js
    features.js # Modals, story viewer, doodle pad, WebRTC call manager
    app.js     # Main application controller & Socket.IO client
  assets/      # Generated portraits & media assets
```