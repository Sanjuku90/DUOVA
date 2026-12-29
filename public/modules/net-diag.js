// Module ES chargé à la demande — Diagnostic connexion SSE, latence RTT et reprise Wi-Fi ↔ 4G/5G
export async function measureRttMs() {
  const t0 = performance.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const res = await fetch('/api/version?p=' + Date.now(), {
      cache: 'no-store',
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return -1;
    return Math.max(1, Math.round(performance.now() - t0));
  } catch {
    clearTimeout(timer);
    return -1;
  }
}

export function getNetworkInfo() {
  const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  return {
    online: navigator.onLine !== false,
    type: conn?.type || '',
    effectiveType: conn?.effectiveType || '',
    downlink: typeof conn?.downlink === 'number' ? conn.downlink : null,
    rttHint: typeof conn?.rtt === 'number' ? conn.rtt : null,
    saveData: Boolean(conn?.saveData),
  };
}

export function formatQuality(rttMs, sseOpen, online) {
  if (!online) return { cls: 'bad', label: 'Hors ligne' };
  if (!sseOpen) return { cls: 'warn', label: 'Reconnexion…' };
  if (rttMs < 0) return { cls: 'warn', label: 'Mesure impossible' };
  if (rttMs <= 120) return { cls: 'good', label: 'Excellente' };
  if (rttMs <= 350) return { cls: 'warn', label: 'Correcte' };
  return { cls: 'bad', label: 'Lente' };
}

export async function openNetDiagSheet(getDiag, onForceReconnect) {
  let ov = document.getElementById('duova-netdiag-ov');
  if (!ov) {
    ov = document.createElement('div');
    ov.id = 'duova-netdiag-ov';
    document.body.appendChild(ov);
  }
  const esc = (s) =>
    String(s ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));

  const render = (rttMs) => {
    const diag = getDiag() || {};
    const net = getNetworkInfo();
    const q = formatQuality(rttMs, Boolean(diag.sseOpen), net.online);
    const lastPingSec = diag.lastPingAt ? Math.max(0, Math.round((Date.now() - diag.lastPingAt) / 1000)) : null;
    const netLabel = net.type
      ? `${net.type.toUpperCase()}${net.effectiveType ? ` (${net.effectiveType.toUpperCase()})` : ''}`
      : (net.effectiveType ? net.effectiveType.toUpperCase() : (net.online ? 'Actif' : 'Déconnecté'));

    ov.innerHTML = `
      <div class="fx-backdrop" id="nd-bd">
        <div class="fx-sheet">
          <div class="fx-hd">
            <b>Diagnostic connexion</b>
            <button class="ibtn" id="nd-close" aria-label="Fermer">✕</button>
          </div>
          <div class="fx-body">
            <span class="nd-badge ${q.cls}">${esc(q.label)}</span>
            <div class="nd-grid">
              <div class="nd-card"><span>Flux temps réel</span><b>${diag.sseOpen ? 'Connecté' : 'En attente'}</b></div>
              <div class="nd-card"><span>Latence RTT</span><b>${rttMs === null ? '…' : rttMs < 0 ? 'Échec' : rttMs + ' ms'}</b></div>
              <div class="nd-card"><span>Réseau détecté</span><b>${esc(netLabel)}</b></div>
              <div class="nd-card"><span>Reconnexions</span><b>${Number(diag.reconnects) || 0}</b></div>
              <div class="nd-card"><span>Dernier battement</span><b>${lastPingSec === null ? '—' : 'il y a ' + lastPingSec + ' s'}</b></div>
              <div class="nd-card"><span>Bascules réseau</span><b>${Number(diag.handoffs) || 0}</b></div>
            </div>
            <p class="mut">La connexion se relance automatiquement dès qu’un changement Wi-Fi ↔ 4G/5G ou un retour de veille est détecté.</p>
            <div class="fx-actions">
              <button class="btn" id="nd-ping">Mesurer</button>
              <button class="btn primary" id="nd-recon">Forcer la reconnexion</button>
            </div>
          </div>
        </div>
      </div>`;

    ov.querySelector('#nd-close')?.addEventListener('click', () => ov.remove());
    ov.querySelector('#nd-bd')?.addEventListener('click', (e) => {
      if (e.target.id === 'nd-bd') ov.remove();
    });
    ov.querySelector('#nd-ping')?.addEventListener('click', async () => {
      render(null);
      render(await measureRttMs());
    });
    ov.querySelector('#nd-recon')?.addEventListener('click', async () => {
      onForceReconnect?.();
      render(null);
      await new Promise((r) => setTimeout(r, 350));
      render(await measureRttMs());
    });
  };

  render(null);
  const rtt = await measureRttMs();
  if (document.body.contains(ov)) render(rtt);
}
