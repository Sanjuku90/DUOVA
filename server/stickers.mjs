// Catalogue des 6 packs de stickers téléchargés et intégrés nativement dans public/sticker-packs/.
// Les fichiers sont servis statiquement (très rapide, support complet des stickers animés WebP).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { PUBLIC_DIR } from './config.mjs';

const PACKS_DIR = path.join(PUBLIC_DIR, 'sticker-packs');

export const REQUESTED_PACKS = [
  {
    id: 'meme-pack-1',
    name: 'Meme Pack 1',
    desc: 'Mèmes classiques & réactions',
    sourceUrl: 'https://getstickerpack.com/stickers/meme-pack-1',
  },
  {
    id: 'peppe',
    name: 'Peppe',
    desc: 'Pack Peppe expressif',
    sourceUrl: 'https://getstickerpack.com/stickers/peppe',
  },
  {
    id: 'stickthing-2',
    name: 'Stickthing 2',
    desc: 'Stickthing minimalistes',
    sourceUrl: 'https://getstickerpack.com/stickers/stickthing-2',
  },
  {
    id: 'meme-pack-3',
    name: 'Meme Pack 3',
    desc: 'Mèmes populaires',
    sourceUrl: 'https://getstickerpack.com/stickers/meme-pack-3',
  },
  {
    id: 'kitties-2',
    name: 'Kitties 2',
    desc: 'Chats mignons animés',
    sourceUrl: 'https://getstickerpack.com/stickers/kitties-2',
  },
  {
    id: 'funny-stickers-for-whatsapp-2025',
    name: 'Funny Stickers 2025',
    desc: 'Stickers drôles & animés',
    sourceUrl: 'https://getstickerpack.com/stickers/funny-stickers-for-whatsapp-2025',
  },
];

const VALID_EXTS = new Set(['.webp', '.png', '.gif', '.jpg', '.jpeg']);

function loadPackFromDisk(def) {
  const dir = path.join(PACKS_DIR, def.id);
  try {
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return null;
    const files = fs
      .readdirSync(dir)
      .filter((f) => VALID_EXTS.has(path.extname(f).toLowerCase()))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      .slice(0, 60);
    if (!files.length) return null;
    let totalBytes = 0;
    let animatedCount = 0;
    const stickers = files.map((file, idx) => {
      const ext = path.extname(file).toLowerCase();
      const fp = path.join(dir, file);
      const stat = fs.statSync(fp);
      totalBytes += stat.size;
      let animated = false;
      if (ext === '.webp') {
        try {
          const head = Buffer.alloc(Math.min(128, stat.size));
          const fd = fs.openSync(fp, 'r');
          fs.readSync(fd, head, 0, head.length, 0);
          fs.closeSync(fd);
          animated = head.includes(Buffer.from('ANIM'));
        } catch {}
      }
      if (animated) animatedCount++;
      const url = `/sticker-packs/${def.id}/${file}`;
      return {
        id: `${def.id}_${idx + 1}`,
        label: `${def.name} #${idx + 1}`,
        dataUrl: url,
        url,
        animated,
      };
    });
    return {
      id: def.id,
      name: def.name,
      desc: def.desc,
      sourceUrl: def.sourceUrl,
      ready: true,
      count: stickers.length,
      animatedCount,
      bytes: totalBytes,
      version: crypto.createHash('sha256').update(stickers.map((s) => s.url).join('|')).digest('hex').slice(0, 8),
      stickers,
    };
  } catch {
    return null;
  }
}

const PACK_CACHE = new Map();
const CATALOG = [];

for (const def of REQUESTED_PACKS) {
  const disk = loadPackFromDisk(def);
  if (disk) {
    PACK_CACHE.set(def.id, disk);
    CATALOG.push({
      id: disk.id,
      name: disk.name,
      desc: disk.desc,
      sourceUrl: disk.sourceUrl,
      ready: true,
      count: disk.count,
      animatedCount: disk.animatedCount,
      version: disk.version,
      bytes: disk.bytes,
      previews: disk.stickers.slice(0, 4).map((s) => s.url),
    });
  } else {
    CATALOG.push({
      id: def.id,
      name: def.name,
      desc: def.desc,
      sourceUrl: def.sourceUrl,
      ready: false,
      count: 0,
      animatedCount: 0,
      version: '0',
      bytes: 0,
      previews: [],
    });
  }
}

export function registerStickerRoutes(app) {
  app.get('/api/stickers/packs', (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.status(200).json({ packs: CATALOG });
  });

  app.get('/api/stickers/packs/:id', (req, res) => {
    const id = String(req.params.id || '').toLowerCase().trim();
    if (!/^[a-z0-9_-]{2,48}$/.test(id)) {
      return res.status(400).json({ error: 'Pack invalide.' });
    }
    const pack = PACK_CACHE.get(id);
    if (!pack) {
      return res.status(404).json({ error: 'Pack introuvable.' });
    }
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.status(200).json(pack);
  });
}
