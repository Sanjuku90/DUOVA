// Module ES chargé à la demande — Vues secondaires (Cartes, Stats/Duo, Espace partagé, Galerie)

export function renderCardsViewHtml(ctx) {
  const { g, CTAB, AMBIANCES, esc, offlineBanner } = ctx;
  const favList = g.favorites || [];
  let body = '';
  if (CTAB === 'fav') {
    body = favList.length
      ? `<section class="glist">${favList.map((f) => `<div class="card-item"><div style="min-width:0;flex:1"><span class="wish-cat">${esc(AMBIANCES[f.ambiance]?.label || 'Carte')}</span><p style="margin-top:4px">${esc(f.text)}</p></div><div style="display:flex;gap:4px;flex:none"><button class="row-act" data-a="replayfav:${f.id}">Rejouer</button><button class="ibtn" data-a="delfav:${f.id}" aria-label="Supprimer">✕</button></div></div>`).join('')}</section>`
      : `<div class="duo-empty">Aucun favori pour l’instant.<br>Touche l’étoile sur une carte du chat pour la garder ici.</div>`;
  } else {
    const list = g.custom[CTAB] || [];
    const items = list.length
      ? `<section class="glist">${list.map((txt, i) => `<div class="card-item"><p>${esc(txt)}</p><button class="ibtn" data-a="delcard:${CTAB}|${i}" aria-label="Supprimer">✕</button></div>`).join('')}</section>`
      : `<div class="duo-empty">Aucun private joke (${CTAB === 'action' ? 'Action' : 'Vérité'}) pour l’instant.</div>`;
    body = `<div class="join-bar"><input id="cinp" maxlength="140" placeholder="${CTAB === 'action' ? 'Private joke Action (ex : Refais ta danse de…)' : 'Private joke Vérité (ex : Tu te souviens quand…)'}"><button class="jbtn" data-a="addcard">Ajouter</button></div>${items}`;
  }
  const navTop = `<header class="top"><button class="nav-back" data-a="view:chat">‹ Chat</button><span class="top-title">Private jokes &amp; Favoris</span><span style="width:54px;flex:none"></span></header>`;
  return navTop + offlineBanner() + `
 <div class="seg seg3"><button class="${CTAB === 'action' ? 'on' : ''}" data-a="ctab:action">Actions (${g.custom.action.length})</button><button class="${CTAB === 'verite' ? 'on' : ''}" data-a="ctab:verite">Vérités (${g.custom.verite.length})</button><button class="${CTAB === 'fav' ? 'on' : ''}" data-a="ctab:fav">Favoris (${favList.length})</button></div>
 ${body}`;
}

export function renderStatsViewHtml(ctx) {
  const {
    g, STATS_TAB, me, PRESENCE,
    sk, prev, relCfg, isGroupRoom, sortDates,
    playerProfile, renderAvatar, ini, fmtDate, esc,
    imgTag, vidTag, audioTag,
    ICO, FLAME, offlineBanner, profCardSheetHtml, lightboxHtml,
  } = ctx;
  const st = g.stats;
  const total = st.done + st.passed + st.refused;
  const rate = total ? Math.round((st.done / total) * 100) : 0;
  const customTotal = g.custom.action.length + g.custom.verite.length + (g.favorites?.length || 0);
  const s = sk(g), tier = s.tier;
  const span = Math.max(1, tier.next - tier.base);
  const pct = s.n >= 365 ? 100 : Math.max(6, Math.min(100, Math.round(((s.n - tier.base) / span) * 100)));
  const daySet = new Set(g.streak.days || []);
  const frzSet = new Set(g.streak.frozenDays || []);
  const last7 = [];
  let curD = s.t;
  for (let i = 0; i < 7; i++) { last7.unshift(curD); curD = prev(curD); }
  const daysHtml = last7.map((dk) => {
    const lbl = new Date(Date.parse(dk + 'T12:00:00Z')).toLocaleDateString('fr-FR', { weekday: 'short' }).slice(0, 2).toUpperCase();
    const isOn = daySet.has(dk) || (dk === s.t && s.ok);
    const isFrz = frzSet.has(dk);
    const isNow = dk === s.t && !isOn;
    const cls = isFrz ? 'frz' : isOn ? 'on' : isNow ? 'now' : '';
    const mark = isFrz ? ICO.shield : isOn ? FLAME : isNow ? '·' : '';
    return `<div class="sday"><span>${lbl}</span><span class="sday-dot ${cls}" style="${isOn ? 'color:' + tier.color : ''}">${mark}</span></div>`;
  }).join('');
  const rel = relCfg(g), grp = isGroupRoom(g);
  const streakStatus = s.ok
    ? 'Validée aujourd’hui'
    : s.canFreeze
      ? `Bouclier prêt · ${s.timeLeft}`
      : s.n > 0
        ? `Expire dans ${s.timeLeft}`
        : (grp ? '2 membres actifs aujourd’hui pour l’allumer' : 'Un message chacun pour l’allumer');
  const heroHtml = `<section class="lien-hero">
  <div class="entity-top">
   <div class="streak-orb${s.n ? ' live' : ''}${s.urgent ? ' urg' : ''}" style="color:${s.n ? tier.color : 'var(--muted)'}">${FLAME}</div>
   <div class="entity-meta">
    <span class="eyebrow">${esc(g.duoName || rel.label)} · ${esc(tier.label)}</span>
    <h3>${s.n ? `${s.n} j de flamme` : 'Flamme à allumer'}</h3>
    <span class="mut" style="font-size:12px">${esc(streakStatus)}</span>
   </div>
   <span class="eyebrow" style="text-align:right;flex:none;display:inline-flex;flex-direction:column;align-items:flex-end;gap:2px"><span style="display:inline-flex;align-items:center;gap:4px">${ICO.shield} ${s.freezes}/2</span><span>Max ${g.streak.best || 0} j</span></span>
  </div>
  <div class="streak-prog"><div class="streak-fill" style="width:${pct}%;background:${tier.color}"></div></div>
  <div class="streak-days">${daysHtml}</div>
  <div class="lien-stats-line"><span><b>${st.done}</b> relevés</span><span><b>${rate}%</b> réussite</span><span><b>${customTotal}</b> perso &amp; fav</span></div>
 </section>`;
  const sortedDates = sortDates(g.dates, g.tz);
  const tab = ['overview', 'moments', 'history'].includes(STATS_TAB) ? STATS_TAB : 'overview';
  let tabBody = '';
  if (tab === 'overview') {
    const nextDate = sortedDates.find((x) => x.it.pin && x.info.diff >= 0) || sortedDates.find((x) => x.info.diff >= 0) || sortedDates[0];
    const nextDateRow = nextDate
      ? `<button class="row" data-a="opendates"><span class="nm">${esc(rel.datesLabel)} · ${esc(nextDate.it.title)}<span class="pv">${esc(nextDate.info.fullDate)}</span></span><span class="date-badge${nextDate.info.cls ? ' ' + nextDate.info.cls : ''}">${esc(nextDate.info.badge)}</span></button>`
      : `<button class="row" data-a="opendates"><span class="nm">${esc(rel.datesLabel)}<span class="pv">Gérer tes dates importantes</span></span><span class="chev">›</span></button>`;
    const playersHtml = g.players.map((p) => {
      const done = !!s.by[p.id], cnt = st.byPlayer[p.id] || 0, pts = st.pts?.[p.id] || 0;
      const isOnline = p.id === me || Boolean(PRESENCE[p.id] && Date.now() - (PRESENCE[p.id].ts || 0) < 45000);
      return `<button type="button" class="row" data-a="viewprof:${esc(p.id)}">${renderAvatar(playerProfile(g, p.id), p.name, { size: 'sm', online: isOnline })}<span class="nm">${esc(p.name)}<span class="pv" style="color:${done ? 'var(--ok)' : 'var(--muted)'}">${done ? 'Actif aujourd’hui' : 'En attente aujourd’hui'}</span></span><b style="font-variant-numeric:tabular-nums;font-size:13.5px">${pts} pts · ${cnt}</b><span class="chev">›</span></button>`;
    }).join('');
    tabBody = `<section class="glist">
   ${playersHtml}
   ${nextDateRow}
  </section>`;
  } else if (tab === 'moments') {
    tabBody = g.moments.length
      ? `<section class="glist">${g.moments.map((m) => `<div class="mom-card">
   <div class="tmeta" style="width:100%"><span>${m.k === 'card' ? (m.type === 'action' ? 'Défi' : m.type === 'prefer' ? 'Dilemme' : 'Question') : m.k === 'quiz' ? 'Quiz' : m.k === 'decide' ? 'Choix' : 'Moment'} · ${esc(m.byName)}</span><span>${fmtDate(m.ts)} <button class="ibtn" style="min-width:26px;min-height:26px;padding:2px" data-a="delmoment:${m.id}" title="Retirer">✕</button></span></div>
   ${m.img ? imgTag(m.img, m.id) : ''}${m.video ? vidTag(m.video, m.id, m.dur || 0) : ''}${m.audio ? audioTag(m.id, m.dur) : ''}${m.text ? `<p>${esc(m.text)}</p>` : ''}
  </div>`).join('')}</section>`
      : `<div class="duo-empty">Aucun moment sauvegardé.<br>Touche l’étoile sur un message pour le garder ici.</div>`;
  } else {
    tabBody = g.history.length
      ? `<section class="glist">${g.history.slice(0, 20).map((h) => `<div class="row" style="align-items:flex-start"><span class="av" style="width:34px;height:34px;font-size:13px">${ini(h.name)}</span><span class="nm">${esc(h.name)} · ${h.type === 'action' ? 'Action' : h.type === 'prefer' ? 'Tu préfères' : h.type === 'quiz' ? 'Quiz' : 'Vérité'}<span class="pv" style="white-space:normal">${esc(h.text)}</span></span><span style="font-size:12px;font-weight:600;flex:none;color:${h.ok ? 'var(--ok)' : h.skip ? 'var(--muted)' : 'var(--ko)'}">${h.ok ? 'Validé' : h.skip ? 'Passé' : 'Refusé'}</span></div>`).join('')}</section>`
      : `<div class="duo-empty">Aucune manche terminée pour l’instant.</div>`;
  }
  const navTop = `<header class="top"><button class="nav-back" data-a="view:chat">‹ Chat</button><span class="top-title">${grp ? 'Notre groupe' : 'Notre duo'}</span><span style="width:54px;flex:none"></span></header>`;
  return navTop + offlineBanner() + `
 ${heroHtml}
 <div class="nav-tabs" role="tablist">
  <button role="tab" aria-selected="${tab === 'overview'}" class="nav-tab${tab === 'overview' ? ' on' : ''}" data-a="statstab:overview">Aujourd’hui</button>
  <button role="tab" aria-selected="${tab === 'moments'}" class="nav-tab${tab === 'moments' ? ' on' : ''}" data-a="statstab:moments">Moments (${g.moments.length})</button>
  <button role="tab" aria-selected="${tab === 'history'}" class="nav-tab${tab === 'history' ? ' on' : ''}" data-a="statstab:history">Historique (${g.history.length})</button>
 </div>
 ${tabBody}${profCardSheetHtml()}${lightboxHtml()}`;
}

export function renderDatesBodyHtml(ctx) {
  const { g, sortDates, DATE_CATS, DATE_CAT, DATE_FORM, DATE_REPEAT, DATE_PIN, esc, ICO } = ctx;
  const sortedDates = sortDates(g.dates, g.tz);
  const cats = Object.entries(DATE_CATS).map(([k, lbl]) => `<button class="tchip${DATE_CAT === k ? ' on' : ''}" data-a="datecat:${k}">${lbl}</button>`).join('');
  const showForm = DATE_FORM || !sortedDates.length;
  const form = showForm
    ? `<section class="date-form">
  <div class="theme-grid">${cats}</div>
  <input id="dtitle" class="inp" maxlength="60" placeholder="Ex : Sortie, Anniversaire, Concert…">
  <div class="date-grid"><input id="dval" class="date-inp" type="date" aria-label="Date"><button class="btn sm" style="width:auto;padding:0 18px;min-height:42px" data-a="adddate">Ajouter</button></div>
  <div class="date-togs">
   <button class="tchip${DATE_REPEAT ? ' on' : ''}" data-a="toggledaterepeat">Chaque année</button>
   <button class="tchip${DATE_PIN ? ' on' : ''}" data-a="toggledatepinform">Épingler en haut du chat</button>
  </div>
  ${sortedDates.length ? '<button class="link" style="justify-self:start;padding:0" data-a="toggledateform">Annuler</button>' : ''}
 </section>`
    : `<div class="space-add-bar"><span class="eyebrow">${sortedDates.length} date${sortedDates.length > 1 ? 's' : ''}</span><button class="row-act" data-a="toggledateform">+ Nouvelle date</button></div>`;
  const rows = sortedDates.length
    ? `<section class="glist">${sortedDates.map(({ it, info }) => `<div class="date-row">
  <div class="date-main">
   <div class="date-title">${esc(it.title)}</div>
   <div class="date-sub"><span class="wish-cat">${esc(DATE_CATS[it.cat] || 'Date')}</span><span>· ${esc(info.fullDate)}</span></div>
  </div>
  <span class="date-badge${info.cls ? ' ' + info.cls : ''}">${esc(info.badge)}</span>
  <button class="ibtn pin-btn${it.pin ? ' on' : ''}" data-a="toggledatepin:${it.id}" title="${it.pin ? 'Désépingler du chat' : 'Épingler en haut du chat'}" aria-label="${it.pin ? 'Désépingler' : 'Épingler'}">${ICO.pin}</button>
  <button class="ibtn" data-a="deldate:${it.id}" aria-label="Supprimer">✕</button>
 </div>`).join('')}</section>`
    : `<div class="duo-empty">Aucune date enregistrée.<br>Ajoute tes prochains rendez-vous ou dates clés.</div>`;
  return form + rows;
}

export function renderGoalsBodyHtml(ctx) {
  const {
    g, GOAL_CURS, GOAL_CATS, GOAL_TAB, GOAL_CAT, GOAL_CUR, GOAL_FORM,
    goalCurrent, fmtAmt, fmtDate, potWord, isGroupRoom, esc,
  } = ctx;
  const list = (g.goals || []).map((it) => {
    const code = GOAL_CURS[it.cur] ? it.cur : 'EUR';
    const cur = goalCurrent(it), tgt = Math.max(1, Number(it.target) || 1), done = cur >= tgt;
    return { it, code, cur, tgt, done };
  });
  const active = list.filter((x) => !x.done), doneList = list.filter((x) => x.done);
  const shown = GOAL_TAB === 'done' ? doneList : active;
  const cats = Object.entries(GOAL_CATS).map(([k, lbl]) => `<button class="tchip${GOAL_CAT === k ? ' on' : ''}" data-a="goalcat:${k}">${lbl}</button>`).join('');
  const curs = Object.entries(GOAL_CURS).map(([k, cfg]) => `<button class="tchip${GOAL_CUR === k ? ' on' : ''}" data-a="goalcur:${k}">${cfg.label}</button>`).join('');
  const formCfg = GOAL_CURS[GOAL_CUR] || GOAL_CURS.EUR;
  const showForm = GOAL_FORM || (!list.length && GOAL_TAB === 'active');
  const formHtml = showForm
    ? `<section class="goal-form">
  <div class="theme-grid">${cats}</div>
  <div class="sheet-row"><span class="sheet-lbl">Devise</span><div class="theme-grid">${curs}</div></div>
  <div class="date-grid"><input id="gtitle" class="inp" maxlength="60" placeholder="Ex : Week-end, Concert, Voyage…"><input id="gtarget" class="inp" style="width:124px" type="number" inputmode="${formCfg.dec === 0 ? 'numeric' : 'decimal'}" min="1" max="${formCfg.max}" step="${formCfg.dec === 0 ? 1 : 0.5}" placeholder="Objectif (${esc(formCfg.sym)})"></div>
  <div class="${list.length ? 'grid2' : ''}">${list.length ? '<button class="btn line sm" data-a="togglegoalform">Annuler</button>' : ''}<button class="btn sm" data-a="addgoal">Créer la ${potWord(g)}</button></div>
 </section>`
    : '';
  const byCur = {};
  active.forEach((x) => {
    if (!byCur[x.code]) byCur[x.code] = { cur: 0, tgt: 0 };
    byCur[x.code].cur += x.cur;
    byCur[x.code].tgt += x.tgt;
  });
  const curKeys = Object.keys(byCur);
  const sumBody = curKeys.length === 1
    ? `<b>${fmtAmt(byCur[curKeys[0]].cur, curKeys[0])}</b><span class="eyebrow"> / ${fmtAmt(byCur[curKeys[0]].tgt, curKeys[0])}</span>`
    : `<b>${curKeys.map((k) => fmtAmt(byCur[k].cur, k)).join(' · ')}</b>`;
  const grp = isGroupRoom(g);
  const sumHtml = active.length
    ? `<section class="goal-sum"><div style="min-width:0"><div class="eyebrow">${grp ? 'Épargné ensemble' : 'Épargné à deux'}</div>${sumBody}</div>${!showForm ? '<button class="row-act" data-a="togglegoalform">+ Projet</button>' : ''}</section>`
    : (!showForm && GOAL_TAB === 'active' ? `<button class="btn sm" data-a="togglegoalform">+ Nouveau projet</button>` : '');
  const cards = shown.length
    ? shown.map(({ it, code, cur, tgt, done }) => {
      const cfg = GOAL_CURS[code] || GOAL_CURS.EUR;
      const pct = Math.min(100, Math.round((cur / tgt) * 100));
      const rem = Math.max(0, cfg.dec === 0 ? Math.round(tgt - cur) : Math.round((tgt - cur) * 100) / 100);
      const contribs = Array.isArray(it.contributions) ? it.contributions : [];
      const byP = {};
      contribs.forEach((c) => { const k = c.pid || c.name; byP[k] = (byP[k] || 0) + (Number(c.amount) || 0); });
      const splitParts = g.players.map((pl) => `${esc(pl.name)} : ${fmtAmt(byP[pl.id] || 0, code)}`);
      const chipsHtml = cfg.chips.map((v) => `<button class="goal-chip" data-a="addfund:${it.id}|${v}">+${fmtAmt(v, code)}</button>`).join('');
      const recentHtml = contribs.length
        ? `<div class="goal-hist">${contribs.slice(0, 4).map((c) => `<div class="goal-hrow"><span>${esc(c.name || '')} · ${fmtDate(c.ts)}</span><span style="display:inline-flex;align-items:center;gap:6px"><b>+${fmtAmt(c.amount, code)}</b><button class="ibtn" style="min-width:24px;min-height:24px;padding:2px" data-a="delfund:${it.id}|${c.id}" aria-label="Annuler cet ajout">✕</button></span></div>`).join('')}</div>`
        : '';
      return `<section class="goal-card">
   <div class="goal-head">
    <div style="min-width:0;display:grid;gap:2px"><span class="wish-cat">${esc(GOAL_CATS[it.cat] || 'Projet')} · ${esc(code)}</span><div class="goal-title">${esc(it.title)}</div></div>
    <button class="ibtn" data-a="delgoal:${it.id}" aria-label="Supprimer">✕</button>
   </div>
   <div class="goal-figs">
    <div><span class="goal-cur">${fmtAmt(cur, code)}</span> <span class="goal-tgt">/ ${fmtAmt(tgt, code)}</span></div>
    <span class="goal-pct${done ? ' done' : ''}">${done ? 'Objectif atteint' : pct + '%'}</span>
   </div>
   <div class="goal-prog"><div class="goal-fill${done ? ' done' : ''}" style="width:${pct}%"></div></div>
   <div class="goal-split"><span>${done ? (cur > tgt ? `Bonus de +${fmtAmt(cur - tgt, code)} !` : 'Prêt à en profiter ensemble !') : `Il reste ${fmtAmt(rem, code)}`}</span><span>${splitParts.join(' · ')}</span></div>
   <div class="goal-chips">${chipsHtml}</div>
   <div class="join-bar"><input id="gamt-${it.id}" type="number" inputmode="${cfg.dec === 0 ? 'numeric' : 'decimal'}" min="1" max="${cfg.max}" step="${cfg.dec === 0 ? 1 : 0.5}" placeholder="Autre montant (${esc(cfg.sym)})"><button class="jbtn" data-a="addfundcustom:${it.id}">Ajouter</button></div>
   ${recentHtml}
  </section>`;
    }).join('')
    : `<div class="duo-empty">${GOAL_TAB === 'done' ? 'Aucun projet complété pour l’instant.' : `Crée une ${potWord(g)} commune pour suivre vos projets ${grp ? 'ensemble' : 'à deux'}.`}</div>`;
  return `<div class="seg"><button class="${GOAL_TAB === 'active' ? 'on' : ''}" data-a="goaltab:active">En cours (${active.length})</button><button class="${GOAL_TAB === 'done' ? 'on' : ''}" data-a="goaltab:done">Atteints (${doneList.length})</button></div>${sumHtml}${formHtml}${cards}`;
}

export function renderWishlistBodyHtml(ctx) {
  const { g, WISH_TAB, WISH_CATS, WISH_CAT, esc } = ctx;
  const todo = g.wishlist.filter((x) => !x.done), done = g.wishlist.filter((x) => x.done);
  const shown = WISH_TAB === 'done' ? done : todo;
  const cats = Object.entries(WISH_CATS).map(([k, lbl]) => `<button class="tchip${WISH_CAT === k ? ' on' : ''}" data-a="wishcat:${k}">${lbl}</button>`).join('');
  const rows = shown.length
    ? `<section class="glist">${shown.map((it) => `<div class="wish-row"><button class="wish-chk${it.done ? ' on' : ''}" data-a="togglewish:${it.id}" aria-label="${it.done ? 'Remettre à faire' : 'Cocher'}">${it.done ? '✓' : ''}</button><div class="wish-txt${it.done ? ' done' : ''}"><div>${esc(it.text)}</div><div class="wish-meta"><span class="wish-cat">${esc(WISH_CATS[it.cat] || 'Envie')}</span><span>· ${esc(it.byName || '')}</span></div></div><button class="ibtn" data-a="delwish:${it.id}" aria-label="Supprimer">✕</button></div>`).join('')}</section>`
    : `<div class="duo-empty">${WISH_TAB === 'done' ? 'Aucune envie réalisée pour l’instant.' : 'Ajoute tes idées de sorties, films ou défis à vivre à deux.'}</div>`;
  return `<div class="seg"><button class="${WISH_TAB === 'todo' ? 'on' : ''}" data-a="wishtab:todo">À faire (${todo.length})</button><button class="${WISH_TAB === 'done' ? 'on' : ''}" data-a="wishtab:done">Réalisées (${done.length})</button></div><div class="theme-grid">${cats}</div><div class="join-bar"><input id="winp" maxlength="140" placeholder="Ex : Resto surprise, ciné en plein air…"><button class="jbtn" data-a="addwish">Ajouter</button></div>${rows}`;
}

export function renderGalleryViewHtml(ctx) {
  const { g, GAL_TAB, safeMediaSrc, esc, fmtDate, ICO, offlineBanner, lightboxHtml } = ctx;
  const allMedia = g.msgs.filter((m) => !m.once && (m.img || m.video)).slice().reverse();
  const filtered = allMedia.filter((m) => (GAL_TAB === 'img' ? !!m.img : GAL_TAB === 'video' ? !!m.video : true));
  const pCount = allMedia.filter((m) => m.img).length;
  const vCount = allMedia.filter((m) => m.video).length;
  const grid = filtered.length
    ? `<div class="gal-grid">${filtered.map((m) => {
      const who = g.players.find((p) => p.id === m.by)?.name || '';
      const vs = safeMediaSrc(m.video, 'video'), is = safeMediaSrc(m.img, 'img');
      if (!vs && !is) return '';
      const media = vs
        ? `<video muted playsinline preload="metadata" src="${esc(vs)}#t=0.1"></video><span class="gal-play">${ICO.play}</span>`
        : `<img src="${esc(is)}" alt="Photo">`;
      return `<div class="gal-card" data-a="zoomgal:${m.id}">${media}<div class="gal-meta"><span>${esc(who)}</span><span>${fmtDate(m.ts)}</span></div></div>`;
    }).join('')}</div>`
    : `<div class="duo-empty">Aucun média dans cette catégorie.</div>`;
  const navTop = `<header class="top"><button class="nav-back" data-a="view:chat">‹ Chat</button><span class="top-title">Galerie</span><span style="width:54px;flex:none"></span></header>`;
  return navTop + offlineBanner() + `
 <div class="seg seg3"><button class="${GAL_TAB === 'all' ? 'on' : ''}" data-a="galtab:all">Tout (${allMedia.length})</button><button class="${GAL_TAB === 'img' ? 'on' : ''}" data-a="galtab:img">Photos (${pCount})</button><button class="${GAL_TAB === 'video' ? 'on' : ''}" data-a="galtab:video">Vidéos (${vCount})</button></div>
 ${grid}${lightboxHtml()}`;
}

export function renderSpaceViewHtml(ctx) {
  const { g, SPACE_TAB, isGroupRoom, potWord, esc, offlineBanner } = ctx;
  const grp = isGroupRoom(g);
  const tab = ['wishlist', 'dates', 'goals'].includes(SPACE_TAB) ? SPACE_TAB : 'wishlist';
  const tabs = [
    ['wishlist', `Envies (${g.wishlist.length})`],
    ['dates', `Dates (${g.dates.length})`],
    ['goals', `${potWord(g) === 'cagnotte' ? 'Cagnotte' : 'Tirelire'} (${g.goals.length})`],
  ].map(([k, lbl]) => `<button role="tab" aria-selected="${tab === k}" class="nav-tab${tab === k ? ' on' : ''}" data-a="spacetab:${k}">${esc(lbl)}</button>`).join('');
  const body = tab === 'dates'
    ? renderDatesBodyHtml(ctx)
    : tab === 'goals'
      ? renderGoalsBodyHtml(ctx)
      : renderWishlistBodyHtml(ctx);
  const navTop = `<header class="top"><button class="nav-back" data-a="view:chat">‹ Chat</button><span class="top-title">${grp ? 'Espace partagé' : 'Espace à deux'}</span><span style="width:54px;flex:none"></span></header>`;
  return navTop + offlineBanner() + `<div class="nav-tabs" role="tablist">${tabs}</div>${body}`;
}
