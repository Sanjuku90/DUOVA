// Catalogue de packs de stickers téléchargeables style WhatsApp (SVG vectoriels die-cut, zéro dépendance)
import crypto from 'node:crypto';

const PACK_DEFS = [
  {
    id: 'reactions',
    name: 'Réactions Express',
    desc: 'Les réactions incontournables du quotidien',
    accent: '#f59e0b',
    items: [
      { id: 'mdr', label: 'MDR', emoji: '😂', bg: ['#fef08a', '#f59e0b'], ink: '#78350f', tilt: -5 },
      { id: 'chokbar', label: 'CHOKBAR', emoji: '😱', bg: ['#fecaca', '#ef4444'], ink: '#7f1d1d', tilt: 4 },
      { id: 'valide', label: 'VALIDÉ', emoji: '✅', bg: ['#bbf7d0', '#16a34a'], ink: '#14532d', tilt: -3 },
      { id: 'oops', label: 'OOPS', emoji: '🙈', bg: ['#fed7aa', '#ea580c'], ink: '#7c2d12', tilt: 5 },
      { id: 'okay', label: 'OKAY', emoji: '👍', bg: ['#bae6fd', '#0284c7'], ink: '#0c4a6e', tilt: -4 },
      { id: 'hein', label: 'HEIN ?', emoji: '🤨', bg: ['#e9d5ff', '#9333ea'], ink: '#581c87', tilt: 6 },
      { id: 'non', label: 'NOPE', emoji: '🙅', bg: ['#fecdd3', '#e11d48'], ink: '#881337', tilt: -6 },
      { id: 'geant', label: 'GÉANT', emoji: '🔥', bg: ['#fde68a', '#ea580c'], ink: '#7c2d12', tilt: 3 },
      { id: 'clap', label: 'BRAVO', emoji: '👏', bg: ['#a7f3d0', '#059669'], ink: '#064e3b', tilt: -4 },
      { id: 'feur', label: 'FEUR', emoji: '😏', bg: ['#ddd6fe', '#7c3aed'], ink: '#4c1d95', tilt: 5 },
      { id: 'chut', label: 'CHUT', emoji: '🤫', bg: ['#cbd5e1', '#475569'], ink: '#0f172a', tilt: -3 },
      { id: 'sos', label: 'S.O.S', emoji: '🆘', bg: ['#fee2e2', '#dc2626'], ink: '#7f1d1d', tilt: 4 },
    ],
  },
  {
    id: 'amour',
    name: 'Amour & Complicité',
    desc: 'Tendresse, bisous et messages doux pour deux',
    accent: '#ec4899',
    items: [
      { id: 'bisou', label: 'BISOU', emoji: '😘', bg: ['#fbcfe8', '#ec4899'], ink: '#831843', tilt: -5 },
      { id: 'manques', label: 'TU ME MANQUES', emoji: '🥺', bg: ['#e9d5ff', '#a855f7'], ink: '#581c87', tilt: 3 },
      { id: 'chou', label: 'TROP CHOU', emoji: '🥰', bg: ['#fecdd3', '#f43f5e'], ink: '#881337', tilt: -4 },
      { id: 'calin', label: 'CÂLIN', emoji: '🤗', bg: ['#fed7aa', '#f97316'], ink: '#7c2d12', tilt: 5 },
      { id: 'moncoeur', label: 'MON ♥', emoji: '💖', bg: ['#fce7f3', '#db2777'], ink: '#831843', tilt: -3 },
      { id: 'merci', label: 'MERCI', emoji: '🙏', bg: ['#fef3c7', '#d97706'], ink: '#78350f', tilt: 4 },
      { id: 'bnuit', label: 'BONNE NUIT', emoji: '🌙', bg: ['#c7d2fe', '#4f46e5'], ink: '#312e81', tilt: -4 },
      { id: 'coucou', label: 'COUCOU', emoji: '👋', bg: ['#bae6fd', '#0ea5e9'], ink: '#0c4a6e', tilt: 6 },
      { id: 'atoi', label: 'À TOI', emoji: '💌', bg: ['#ffe4e6', '#e11d48'], ink: '#881337', tilt: -5 },
      { id: 'teamduo', label: 'TEAM DUO', emoji: '🫶', bg: ['#fef08a', '#eab308'], ink: '#713f12', tilt: 3 },
      { id: 'etoile', label: 'MA STAR', emoji: '✨', bg: ['#fde68a', '#f59e0b'], ink: '#78350f', tilt: -4 },
      { id: 'fou', label: 'FOU DE TOI', emoji: '😍', bg: ['#fbcfe8', '#e11d48'], ink: '#881337', tilt: 4 },
    ],
  },
  {
    id: 'soiree',
    name: 'Soirée & Vibes',
    desc: 'Sorties, bouffe, cinéma et humeur du moment',
    accent: '#0ea5e9',
    items: [
      { id: 'jarrive', label: "J'ARRIVE", emoji: '🏃', bg: ['#bae6fd', '#0284c7'], ink: '#0c4a6e', tilt: -5 },
      { id: 'go', label: 'ON Y VA !', emoji: '🚀', bg: ['#c7d2fe', '#4338ca'], ink: '#1e1b4b', tilt: 4 },
      { id: 'onsort', label: 'ON SORT', emoji: '🎉', bg: ['#fbcfe8', '#c026d3'], ink: '#701a75', tilt: -4 },
      { id: 'pizza', label: 'PIZZA ?', emoji: '🍕', bg: ['#fed7aa', '#ea580c'], ink: '#7c2d12', tilt: 5 },
      { id: 'cine', label: 'CINÉ', emoji: '🍿', bg: ['#fef08a', '#ca8a04'], ink: '#713f12', tilt: -3 },
      { id: 'cafe', label: 'CAFÉ', emoji: '☕', bg: ['#fde68a', '#92400e'], ink: '#451a03', tilt: 4 },
      { id: 'dodo', label: 'DODO', emoji: '😴', bg: ['#dbeafe', '#3b82f6'], ink: '#1e3a8a', tilt: -5 },
      { id: 'mood', label: 'MOOD', emoji: '😎', bg: ['#a5f3fc', '#0891b2'], ink: '#164e63', tilt: 5 },
      { id: 'winner', label: 'CHAMPION', emoji: '🏆', bg: ['#fef08a', '#d97706'], ink: '#78350f', tilt: -3 },
      { id: 'chill', label: 'CHILL', emoji: '🛋️', bg: ['#bbf7d0', '#059669'], ink: '#064e3b', tilt: 3 },
      { id: 'fete', label: 'SANTÉ !', emoji: '🥂', bg: ['#fde68a', '#eab308'], ink: '#713f12', tilt: -5 },
      { id: 'pause', label: 'PAUSE', emoji: '🎧', bg: ['#ddd6fe', '#6d28d9'], ink: '#2e1065', tilt: 4 },
    ],
  },
  {
    id: 'kawaii',
    name: 'Chats & Duo',
    desc: 'Petits chats expressifs façon WhatsApp',
    accent: '#8b5cf6',
    items: [
      { id: 'miaou', label: 'MIAOU', emoji: '😺', bg: ['#fef3c7', '#f59e0b'], ink: '#78350f', tilt: -4 },
      { id: 'grrr', label: 'GRRR', emoji: '😾', bg: ['#fecaca', '#dc2626'], ink: '#7f1d1d', tilt: 5 },
      { id: 'boude', label: 'JE BOUDE', emoji: '😿', bg: ['#dbeafe', '#2563eb'], ink: '#1e3a8a', tilt: -5 },
      { id: 'desole', label: 'PARDON', emoji: '🙏', bg: ['#f3e8ff', '#9333ea'], ink: '#581c87', tilt: 3 },
      { id: 'catlove', label: 'LOVE', emoji: '😻', bg: ['#fce7f3', '#ec4899'], ink: '#831843', tilt: -3 },
      { id: 'catlol', label: 'HAHAHA', emoji: '😹', bg: ['#fef08a', '#eab308'], ink: '#713f12', tilt: 6 },
      { id: 'miam', label: 'MIAM', emoji: '😋', bg: ['#fed7aa', '#f97316'], ink: '#7c2d12', tilt: -4 },
      { id: 'timide', label: 'TIMIDE', emoji: '😳', bg: ['#ffe4e6', '#fb7185'], ink: '#881337', tilt: 4 },
      { id: 'boss', label: 'BOSS', emoji: '🦁', bg: ['#fde68a', '#b45309'], ink: '#451a03', tilt: -3 },
      { id: 'surprise', label: 'OMG', emoji: '🙀', bg: ['#e0e7ff', '#6366f1'], ink: '#312e81', tilt: 5 },
      { id: 'catkiss', label: 'SMACK', emoji: '😽', bg: ['#fbcfe8', '#db2777'], ink: '#831843', tilt: -5 },
      { id: 'bye', label: 'BYE !', emoji: '🐾', bg: ['#a7f3d0', '#10b981'], ink: '#064e3b', tilt: 4 },
    ],
  },
];

function escXml(s) {
  return String(s || '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&apos;',
  }[c]));
}

function buildStickerSvg(packId, item) {
  const gid = `g_${packId}_${item.id}`;
  const label = escXml(item.label);
  const emoji = escXml(item.emoji);
  const fs = item.label.length > 9 ? 20 : item.label.length > 6 ? 24 : 28;
  const rx = 56;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 220" width="220" height="220">
  <defs>
    <linearGradient id="${gid}" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${item.bg[0]}"/>
      <stop offset="100%" stop-color="${item.bg[1]}"/>
    </linearGradient>
    <filter id="sh_${gid}" x="-15%" y="-15%" width="130%" height="135%">
      <feDropShadow dx="0" dy="8" stdDeviation="6" flood-color="#0f172a" flood-opacity="0.24"/>
    </filter>
  </defs>
  <g transform="rotate(${item.tilt} 110 110)" filter="url(#sh_${gid})">
    <rect x="20" y="22" width="180" height="176" rx="${rx}" fill="#ffffff"/>
    <rect x="28" y="30" width="164" height="160" rx="${rx - 8}" fill="url(#${gid})"/>
    <ellipse cx="82" cy="56" rx="44" ry="18" fill="#ffffff" fill-opacity="0.32" transform="rotate(-12 82 56)"/>
    <text x="110" y="116" font-size="82" text-anchor="middle" dominant-baseline="middle" font-family="'Apple Color Emoji','Segoe UI Emoji','Noto Color Emoji',sans-serif">${emoji}</text>
    <rect x="34" y="142" width="152" height="38" rx="19" fill="#ffffff" fill-opacity="0.94"/>
    <text x="110" y="162" font-size="${fs}" font-weight="900" letter-spacing="0.6" text-anchor="middle" dominant-baseline="central" fill="${item.ink}" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif">${label}</text>
  </g>
</svg>`;
}

const PACK_CACHE = new Map();
const CATALOG = [];

for (const def of PACK_DEFS) {
  const stickers = def.items.map((item) => {
    const svg = buildStickerSvg(def.id, item);
    const dataUrl = `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
    return { id: `${def.id}_${item.id}`, label: item.label, dataUrl };
  });
  const payload = {
    id: def.id,
    name: def.name,
    desc: def.desc,
    accent: def.accent,
    count: stickers.length,
    version: crypto.createHash('sha256').update(JSON.stringify(stickers)).digest('hex').slice(0, 8),
    stickers,
  };
  const bytes = Buffer.byteLength(JSON.stringify(payload), 'utf8');
  payload.bytes = bytes;
  PACK_CACHE.set(def.id, payload);
  CATALOG.push({
    id: def.id,
    name: def.name,
    desc: def.desc,
    accent: def.accent,
    count: stickers.length,
    version: payload.version,
    bytes,
    previews: stickers.slice(0, 4).map((s) => s.dataUrl),
  });
}

export function registerStickerRoutes(app) {
  app.get('/api/stickers/packs', (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.status(200).json({ packs: CATALOG });
  });

  app.get('/api/stickers/packs/:id', (req, res) => {
    const id = String(req.params.id || '').toLowerCase().trim();
    if (!/^[a-z0-9_-]{2,24}$/.test(id)) {
      return res.status(400).json({ error: 'Pack invalide.' });
    }
    const pack = PACK_CACHE.get(id);
    if (!pack) {
      return res.status(404).json({ error: 'Pack introuvable.' });
    }
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.status(200).json(pack);
  });
}
