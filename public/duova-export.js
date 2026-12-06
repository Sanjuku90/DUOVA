// Export local (PNG récap et Livre du Lien en PDF) sans serveur — DUOVA
'use strict';

function downloadBlob(blob, filename) {
  if (typeof window.DUOVA_NATIVE_DOWNLOAD === 'function') {
    window.DUOVA_NATIVE_DOWNLOAD(blob, filename);
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

async function shareRecapPng(msgId) {
  const g = G;
  const m = g?.msgs?.find((x) => x.id === msgId && x.k === 'recap');
  if (!m) return;
  const cv = document.createElement('canvas');
  cv.width = 900;
  cv.height = 1160;
  const ctx = cv.getContext('2d');
  const rel = relCfg(g);
  const grd = ctx.createLinearGradient(0, 0, 0, 1160);
  grd.addColorStop(0, '#16161b');
  grd.addColorStop(1, '#0b0b0e');
  ctx.fillStyle = grd;
  ctx.fillRect(0, 0, 900, 1160);
  ctx.strokeStyle = rel.accent || '#d8b878';
  ctx.lineWidth = 4;
  ctx.strokeRect(36, 36, 828, 1088);
  ctx.fillStyle = rel.accent || '#d8b878';
  ctx.font = '700 28px "Plus Jakarta Sans",sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('DUOVA · ' + rel.label.toUpperCase(), 450, 118);
  ctx.fillStyle = '#ffffff';
  ctx.font = '600 54px Fraunces,Georgia,serif';
  const grp = typeof isGroupRoom === 'function' ? isGroupRoom(g) : (g.players || []).length > 2;
  ctx.fillText(g.duoName || (grp ? 'Notre Groupe' : 'Notre Duo'), 450, 192);
  ctx.fillStyle = 'rgba(255,255,255,0.68)';
  ctx.font = '500 26px "Plus Jakarta Sans",sans-serif';
  ctx.fillText(m.t || 'Partie terminée', 450, 256);
  const sc = (m.scores || []).slice(0, 10);
  let trophiesTop = 600;
  if (sc.length <= 2) {
    sc.forEach((s, idx) => {
      const bx = sc.length === 1 ? 300 : idx === 0 ? 110 : 490;
      const bw = 300;
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      ctx.fillRect(bx, 320, bw, 190);
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 2;
      ctx.strokeRect(bx, 320, bw, 190);
      ctx.fillStyle = rel.accent || '#d8b878';
      ctx.font = '700 66px "Plus Jakarta Sans",sans-serif';
      ctx.fillText(String(s.score || 0) + ' pts', bx + bw / 2, 425);
      ctx.fillStyle = '#ffffff';
      ctx.font = '600 26px "Plus Jakarta Sans",sans-serif';
      ctx.fillText(String(s.name || '').slice(0, 16), bx + bw / 2, 475);
    });
  } else {
    const cols = sc.length <= 4 ? 2 : 3;
    const gap = 18;
    const bw = cols === 2 ? 330 : 214;
    const totalW = cols * bw + (cols - 1) * gap;
    const startX = (900 - totalW) / 2;
    const bh = sc.length <= 6 ? 116 : 86;
    const rowGap = 14;
    const rows = Math.ceil(sc.length / cols);
    sc.forEach((s, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const bx = startX + col * (bw + gap);
      const by = 296 + row * (bh + rowGap);
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      ctx.fillRect(bx, by, bw, bh);
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 2;
      ctx.strokeRect(bx, by, bw, bh);
      ctx.fillStyle = rel.accent || '#d8b878';
      ctx.font = bh >= 100 ? '700 40px "Plus Jakarta Sans",sans-serif' : '700 30px "Plus Jakarta Sans",sans-serif';
      ctx.fillText(String(s.score || 0) + ' pts', bx + bw / 2, by + (bh >= 100 ? 54 : 40));
      ctx.fillStyle = '#ffffff';
      ctx.font = bh >= 100 ? '600 22px "Plus Jakarta Sans",sans-serif' : '600 18px "Plus Jakarta Sans",sans-serif';
      ctx.fillText(String(s.name || '').slice(0, 14), bx + bw / 2, by + bh - 20);
    });
    trophiesTop = Math.min(735, 296 + rows * (bh + rowGap) + 34);
  }
  const trophies = m.trophies || [];
  if (trophies.length) {
    ctx.fillStyle = rel.accent || '#d8b878';
    ctx.font = '700 22px "Plus Jakarta Sans",sans-serif';
    ctx.fillText('TROPHÉES DE LA PARTIE', 450, trophiesTop);
    const maxTrophies = trophiesTop > 650 ? Math.min(trophies.length, 2) : trophies.length;
    trophies.slice(0, maxTrophies).forEach((tr, i) => {
      const y = trophiesTop + 36 + i * 96;
      ctx.fillStyle = 'rgba(255,255,255,0.05)';
      ctx.fillRect(110, y, 680, 78);
      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      ctx.font = '500 20px "Plus Jakarta Sans",sans-serif';
      ctx.fillText(tr.title, 450, y + 28);
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 26px "Plus Jakarta Sans",sans-serif';
      ctx.fillText(tr.winner, 450, y + 60);
    });
  }
  const skInfo = sk(g);
  const lvl = lienProgress(g);
  ctx.fillStyle = 'rgba(255,255,255,0.6)';
  ctx.font = '500 22px "Plus Jakarta Sans",sans-serif';
  ctx.fillText(`Niveau : ${lvl.label} · Flamme : ${skInfo.n} j · ${m.rounds || 0} manches`, 450, 1045);
  cv.toBlob(async (blob) => {
    if (!blob) return toast('Export image impossible.');
    const file = new File([blob], 'duova-recap.png', { type: 'image/png' });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: 'DUOVA · Récap' });
        return;
      } catch (e) {
        if (e?.name === 'AbortError') return;
      }
    }
    downloadBlob(blob, 'duova-recap.png');
    toast('Image récap téléchargée');
  }, 'image/png');
}

function buildPdfFromJpegs(pages) {
  const enc = new TextEncoder();
  const chunks = [];
  let offset = 0;
  const pushBytes = (b) => {
    chunks.push(b);
    offset += b.length;
  };
  const pushStr = (s) => pushBytes(enc.encode(s));
  pushStr('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const offsets = [0];
  const pageIds = [];
  const baseObj = 3;
  pages.forEach((_, i) => pageIds.push(baseObj + i * 3));
  const obj1 = `1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`;
  offsets[1] = offset;
  pushStr(obj1);
  const obj2 = `2 0 obj\n<< /Type /Pages /Kids [${pageIds.map((id) => id + ' 0 R').join(' ')}] /Count ${pages.length} >>\nendobj\n`;
  offsets[2] = offset;
  pushStr(obj2);
  pages.forEach((pg, i) => {
    const pId = baseObj + i * 3;
    const cId = pId + 1;
    const imId = pId + 2;
    const content = `q 595 0 0 842 0 0 cm /Im0 Do Q`;
    offsets[pId] = offset;
    pushStr(
      `${pId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im0 ${imId} 0 R >> >> /Contents ${cId} 0 R >>\nendobj\n`
    );
    offsets[cId] = offset;
    pushStr(`${cId} 0 obj\n<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n`);
    offsets[imId] = offset;
    pushStr(
      `${imId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${pg.w} /Height ${pg.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${pg.bytes.length} >>\nstream\n`
    );
    pushBytes(pg.bytes);
    pushStr('\nendstream\nendobj\n');
  });
  const xrefPos = offset;
  const totalObjs = offsets.length;
  pushStr(`xref\n0 ${totalObjs}\n0000000000 65535 f \n`);
  for (let i = 1; i < totalObjs; i++) pushStr(String(offsets[i]).padStart(10, '0') + ' 00000 n \n');
  pushStr(`trailer\n<< /Size ${totalObjs} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`);
  const totalLen = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(totalLen);
  let pos = 0;
  chunks.forEach((c) => {
    out.set(c, pos);
    pos += c.length;
  });
  return new Blob([out], { type: 'application/pdf' });
}

function drawWrappedText(ctx, text, x, y, maxW, lineH, maxLines = 4) {
  const words = String(text || '').split(/\s+/);
  let line = '';
  const lines = [];
  words.forEach((w) => {
    const test = line ? line + ' ' + w : w;
    if (ctx.measureText(test).width > maxW && line) {
      lines.push(line);
      line = w;
    } else line = test;
  });
  if (line) lines.push(line);
  lines.slice(0, maxLines).forEach((ln, i) => ctx.fillText(ln, x, y + i * lineH));
  return y + Math.min(lines.length, maxLines) * lineH;
}

function exportBookPdf() {
  const g = ensureShape(G);
  const rel = relCfg(g);
  const lvl = lienProgress(g);
  const ent = entityHealth(g);
  const skInfo = sk(g);
  const seas = seasonInfo(g);
  const W = 1240;
  const H = 1754;
  const mkPage = (drawFn) => {
    const cv = document.createElement('canvas');
    cv.width = W;
    cv.height = H;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#111115';
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = rel.accent || '#d8b878';
    ctx.lineWidth = 4;
    ctx.strokeRect(48, 48, W - 96, H - 96);
    drawFn(ctx);
    const b64 = cv.toDataURL('image/jpeg', 0.86).split(',')[1];
    return { w: W, h: H, bytes: b64Dec(b64) };
  };
  const pages = [];
  pages.push(
    mkPage((ctx) => {
      ctx.textAlign = 'center';
      ctx.fillStyle = rel.accent || '#d8b878';
      ctx.font = '700 32px "Plus Jakarta Sans",sans-serif';
      ctx.fillText('LE LIVRE DU LIEN · DUOVA', W / 2, 180);
      ctx.fillStyle = '#ffffff';
      ctx.font = '600 78px Fraunces,Georgia,serif';
      const grp = typeof isGroupRoom === 'function' ? isGroupRoom(g) : (g.players || []).length > 2;
      ctx.fillText(g.duoName || (grp ? 'Notre Groupe' : 'Notre Duo'), W / 2, 360);
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.font = '500 32px "Plus Jakarta Sans",sans-serif';
      const namesStr = g.players.length <= 2
        ? g.players.map((p) => p.name).join(' & ')
        : g.players.map((p) => p.name).join(', ');
      const nextY = drawWrappedText(ctx, namesStr, W / 2, 440, W - 260, 44, 3);
      ctx.fillStyle = rel.accent || '#d8b878';
      ctx.font = '600 28px "Plus Jakarta Sans",sans-serif';
      ctx.fillText(`${rel.label} · Niveau ${lvl.label}`, W / 2, Math.max(530, nextY + 34));
      const boxes = [
        ['Flamme actuelle', skInfo.n + ' jours'],
        ['Record', String(g.streak.best || 0) + ' jours'],
        ['Défis & Vérités', String(g.stats.done || 0)],
        [ent.label, ent.xp + ' XP'],
      ];
      boxes.forEach((b, i) => {
        const col = i % 2;
        const row = Math.floor(i / 2);
        const x = 160 + col * 480;
        const y = 720 + row * 230;
        ctx.fillStyle = 'rgba(255,255,255,0.05)';
        ctx.fillRect(x, y, 440, 180);
        ctx.strokeStyle = 'rgba(255,255,255,0.12)';
        ctx.lineWidth = 2;
        ctx.strokeRect(x, y, 440, 180);
        ctx.fillStyle = rel.accent || '#d8b878';
        ctx.font = '700 52px "Plus Jakarta Sans",sans-serif';
        ctx.fillText(b[1], x + 220, y + 96);
        ctx.fillStyle = 'rgba(255,255,255,0.68)';
        ctx.font = '500 24px "Plus Jakarta Sans",sans-serif';
        ctx.fillText(b[0], x + 220, y + 146);
      });
      ctx.fillStyle = 'rgba(255,255,255,0.5)';
      ctx.font = '500 24px "Plus Jakarta Sans",sans-serif';
      ctx.fillText(`${seas.title} · Édité localement le ${new Date().toLocaleDateString('fr-FR')}`, W / 2, 1580);
    })
  );
  pages.push(
    mkPage((ctx) => {
      ctx.textAlign = 'left';
      ctx.fillStyle = rel.accent || '#d8b878';
      ctx.font = '700 28px "Plus Jakarta Sans",sans-serif';
      ctx.fillText('NOS MEILLEURS MOMENTS & MÉMOIRES', 110, 145);
      let y = 220;
      const items = [
        ...g.moments.slice(0, 5).map((m) => ({ tag: 'Moment · ' + m.byName, txt: m.text || msgPreview(m) })),
        ...g.memories.slice(0, 5).map((m) => ({ tag: 'Mémoire · ' + m.name, txt: m.q + ' — ' + m.answer })),
      ].slice(0, 7);
      if (!items.length) {
        ctx.fillStyle = 'rgba(255,255,255,0.6)';
        ctx.font = '500 28px "Plus Jakarta Sans",sans-serif';
        ctx.fillText('Ajoute tes premiers moments étoilés et mémoires pour remplir cette page.', 110, 260);
      }
      items.forEach((it) => {
        ctx.fillStyle = 'rgba(255,255,255,0.05)';
        ctx.fillRect(100, y, W - 200, 175);
        ctx.fillStyle = rel.accent || '#d8b878';
        ctx.font = '700 20px "Plus Jakarta Sans",sans-serif';
        ctx.fillText(it.tag, 130, y + 42);
        ctx.fillStyle = '#ffffff';
        ctx.font = '400 26px "Plus Jakarta Sans",sans-serif';
        drawWrappedText(ctx, it.txt, 130, y + 86, W - 260, 36, 2);
        y += 195;
      });
    })
  );
  pages.push(
    mkPage((ctx) => {
      ctx.textAlign = 'left';
      ctx.fillStyle = rel.accent || '#d8b878';
      ctx.font = '700 28px "Plus Jakarta Sans",sans-serif';
      ctx.fillText('DATES, ENVIES & PROJETS', 110, 145);
      let y = 220;
      const lines = [
        ...g.dates.slice(0, 4).map((d) => `${d.title} (${d.date})`),
        ...g.wishlist.slice(0, 4).map((w) => `${w.done ? '[x]' : '[ ]'} ${w.text}`),
        ...g.goals
          .slice(0, 4)
          .map((gl) => `${gl.title} : ${fmtAmt(goalCurrent(gl), gl.cur || 'EUR')} / ${fmtAmt(gl.target, gl.cur || 'EUR')}`),
      ].slice(0, 10);
      if (!lines.length) {
        ctx.fillStyle = 'rgba(255,255,255,0.6)';
        ctx.font = '500 28px "Plus Jakarta Sans",sans-serif';
        ctx.fillText(`Aucune date, envie ou ${potWord(g)} enregistrée pour le moment.`, 110, 260);
      } else {
        lines.forEach((ln) => {
          ctx.fillStyle = 'rgba(255,255,255,0.05)';
          ctx.fillRect(100, y, W - 200, 100);
          ctx.fillStyle = '#ffffff';
          ctx.font = '500 26px "Plus Jakarta Sans",sans-serif';
          drawWrappedText(ctx, ln, 130, y + 58, W - 260, 34, 1);
          y += 120;
        });
      }
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(255,255,255,0.5)';
      ctx.font = '500 22px "Plus Jakarta Sans",sans-serif';
      ctx.fillText('Document généré à 100 % sur cet appareil · Aucun serveur impliqué', W / 2, 1600);
    })
  );
  const pdfBlob = buildPdfFromJpegs(pages);
  downloadBlob(pdfBlob, 'duova-livre-du-lien.pdf');
  toast('Livre du Lien exporté en PDF');
}
