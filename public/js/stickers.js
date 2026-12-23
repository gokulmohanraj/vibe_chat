// Vibe Chat — Curated Emoji Categories & Expressive Vector Stickers

export const QUICK_REACTIONS = ['❤️', '👍', '😂', '😮', '😢', '🙏'];

export const EMOJI_LIST = [
  '😀','😃','😄','😁','😆','😅','🤣','😂','🙂','🙃','😉','😊','😇','🥰','😍','🤩','😘','😗','😚','😋',
  '😛','😜','🤪','😝','🤑','🤗','🤭','🤫','🤔','🤐','🤨','😐','😑','😶','😏','😒','🙄','😬','😌','😔',
  '😪','🤤','😴','😷','🤒','🤕','🤢','🤮','🤧','🥵','🥶','🥴','😵','🤯','🤠','🥳','😎','🤓','🧐','😕',
  '😟','🙁','😮','😯','😲','😳','🥺','😦','😧','😨','😰','😥','😢','😭','😱','😖','😣','😞','😓','😩',
  '👋','🤚','🖐','✋','👌','🤌','🤏','✌️','🤞','🤟','🤘','🤙','👈','👉','👆','👇','👍','👎','👏','🙌',
  '🫶','👐','🤲','🤝','🙏','💪','❤️','🧡','💛','💚','💙','🖤','🤍','💔','❣️','💕','💞','💓','💗','💖',
  '🔥','✨','⭐','🌟','💫','🎉','🎊','🎈','🎁','🏆','🥇','🎯','🎨','🎬','🎧','🎵','🎶','🎸','☕','🍵',
  '🍕','🍔','🌮','🍜','🍣','🍰','🍦','🍺','🥂','🌴','🌊','🌅','⛰️','🏕️','✈️','🚗','🚀','💻','📱','📷',
  '⚡','💡','📌','📍','✅','❌','⚠️','🔒','💬','📣','📅','📝','💯','🙌','👀','🍀','🌸','🌈','☀️','🌙'
];

export const STICKERS = [
  {
    id: 'stk-vibe',
    label: 'Good Vibes',
    svg: `<svg class="sticker-svg" viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg"><circle cx="60" cy="60" r="50" fill="#00a884"/><circle cx="43" cy="48" r="6" fill="#fff"/><circle cx="77" cy="48" r="6" fill="#fff"/><path d="M36 70c8 14 40 14 48 0" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round"/><text x="60" y="108" text-anchor="middle" font-family="Plus Jakarta Sans,sans-serif" font-weight="800" font-size="14" fill="#006b57">GOOD VIBES</text></svg>`
  },
  {
    id: 'stk-coffee',
    label: 'Coffee First',
    svg: `<svg class="sticker-svg" viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg"><rect x="24" y="42" width="58" height="50" rx="14" fill="#b45309"/><path d="M82 52h10a10 10 0 0 1 0 20H82" fill="none" stroke="#b45309" stroke-width="8" stroke-linecap="round"/><path d="M40 28c0-8 8-8 8-14M56 28c0-8 8-8 8-14" fill="none" stroke="#d97706" stroke-width="4" stroke-linecap="round"/><text x="54" y="73" text-anchor="middle" font-family="Plus Jakarta Sans,sans-serif" font-weight="800" font-size="13" fill="#fff">CHAI!</text></svg>`
  },
  {
    id: 'stk-shipit',
    label: 'Ship It',
    svg: `<svg class="sticker-svg" viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg"><circle cx="60" cy="60" r="46" fill="#0284c7"/><path d="M60 22c14 14 18 30 18 46H42c0-16 4-32 18-46z" fill="#fff"/><circle cx="60" cy="52" r="7" fill="#0284c7"/><path d="M42 68l-10 12h16M78 68l10 12H72" fill="#fbbf24"/><path d="M52 72l8 22 8-22z" fill="#f97316"/></svg>`
  },
  {
    id: 'stk-love',
    label: 'Big Love',
    svg: `<svg class="sticker-svg" viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg"><path d="M60 98C60 98 16 70 16 42c0-14 11-24 24-24 9 0 16 5 20 12 4-7 11-12 20-12 13 0 24 10 24 24 0 28-44 56-44 56z" fill="#e11d48"/><circle cx="38" cy="36" r="5" fill="#fff" fill-opacity="0.45"/></svg>`
  },
  {
    id: 'stk-omw',
    label: 'On My Way',
    svg: `<svg class="sticker-svg" viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg"><rect x="10" y="34" width="100" height="52" rx="26" fill="#15803d"/><text x="60" y="68" text-anchor="middle" font-family="Plus Jakarta Sans,sans-serif" font-weight="800" font-size="24" fill="#fff">OMW!</text></svg>`
  },
  {
    id: 'stk-fire',
    label: 'Lit',
    svg: `<svg class="sticker-svg" viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg"><path d="M62 12c6 22-14 30-14 52 0 10 6 18 14 18s16-8 16-22c14 12 18 24 14 36-5 14-18 18-32 18-24 0-38-18-38-42 0-26 24-42 40-60z" fill="#f97316"/><path d="M62 54c4 10-6 18-6 28 0 8 6 14 12 14s10-6 10-14c0-10-8-20-16-28z" fill="#fde047"/></svg>`
  }
];

export function stickerSvgById(id) {
  return STICKERS.find(s => s.id === id)?.svg || STICKERS[0].svg;
}
