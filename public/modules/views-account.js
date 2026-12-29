// Module ES chargé à la demande — Modales de sauvegarde chiffrée et suppression de compte

export function renderBackupSheetHtml(ctx) {
  const { BACKUP_SHEET, BACKUP_BUSY, BACKUP_FILE_OBJ, BACKUP_FILE_NAME, QR_CLOSE_SVG, esc } = ctx;
  if (!BACKUP_SHEET) return '';
  const isExp = BACKUP_SHEET === 'export';
  const svgKeyLg = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="15" r="4"/><path d="M10.85 12.15L19 4M16 7l3 3M14 9l2 2"/></svg>';
  if (isExp) {
    return `<div class="sheet-bg" data-sheet="backup" data-a="closebackup"><div class="sheet-card bk-sheet" data-stop="1">
   <span class="sheet-handle" aria-hidden="true"></span>
   <button type="button" class="qr-close" data-a="closebackup" aria-label="Fermer"${BACKUP_BUSY ? ' disabled' : ''}>${QR_CLOSE_SVG}</button>
   <div class="bk-ico">${svgKeyLg}</div>
   <div class="bk-hdr">
    <h2>Sauvegarde chiffrée</h2>
    <p>Protège ton profil, tes clés et tes salons dans un fichier <b>.duova</b> hors-ligne.</p>
   </div>
   <div class="bk-fields">
    <input id="bk-pass" class="inp" type="password" placeholder="Mot de passe (6 car. min.)" autocomplete="new-password"${BACKUP_BUSY ? ' disabled' : ''}>
    <input id="bk-pass2" class="inp" type="password" placeholder="Confirmer le mot de passe" autocomplete="new-password"${BACKUP_BUSY ? ' disabled' : ''}>
   </div>
   <p class="bk-note">Sans ce mot de passe, le fichier est impossible à ouvrir.</p>
   <div class="bk-acts">
    <button type="button" class="btn line qr-btn" data-a="closebackup"${BACKUP_BUSY ? ' disabled' : ''}>Annuler</button>
    <button type="button" class="btn qr-btn" data-a="doexportbackup"${BACKUP_BUSY ? ' disabled' : ''}>${BACKUP_BUSY ? 'Chiffrement…' : 'Télécharger'}</button>
   </div>
  </div></div>`;
  }
  return `<div class="sheet-bg" data-sheet="backup" data-a="closebackup"><div class="sheet-card bk-sheet" data-stop="1">
  <span class="sheet-handle" aria-hidden="true"></span>
  <button type="button" class="qr-close" data-a="closebackup" aria-label="Fermer"${BACKUP_BUSY ? ' disabled' : ''}>${QR_CLOSE_SVG}</button>
  <div class="bk-ico">${svgKeyLg}</div>
  <div class="bk-hdr">
   <h2>Restaurer une sauvegarde</h2>
   <p>Sélectionne ton fichier <b>.duova</b> et entre son mot de passe.</p>
  </div>
  <input id="fbackup" type="file" accept=".duova,application/json,.json" hidden>
  <div class="bk-fields">
   <button type="button" class="bk-file-btn${BACKUP_FILE_OBJ ? ' has-file' : ''}" data-a="pickbackupfile"${BACKUP_BUSY ? ' disabled' : ''}>${BACKUP_FILE_OBJ ? esc(BACKUP_FILE_NAME) : 'Choisir un fichier .duova'}</button>
   <input id="bk-pass" class="inp" type="password" placeholder="Mot de passe de la sauvegarde" autocomplete="current-password"${BACKUP_BUSY ? ' disabled' : ''}>
  </div>
  <div class="bk-acts">
   <button type="button" class="btn line qr-btn" data-a="closebackup"${BACKUP_BUSY ? ' disabled' : ''}>Annuler</button>
   <button type="button" class="btn qr-btn" data-a="doimportbackup"${(!BACKUP_FILE_OBJ || BACKUP_BUSY) ? ' disabled' : ''}>${BACKUP_BUSY ? 'Déchiffrement…' : 'Restaurer'}</button>
  </div>
 </div></div>`;
}

export function renderDeleteAccountSheetHtml(ctx) {
  const { DEL_ACCT_OPEN, DEL_ACCT_DRAFT, DEL_ACCT_BUSY, duoCount, QR_CLOSE_SVG, ICO, esc } = ctx;
  if (!DEL_ACCT_OPEN) return '';
  const readyToDel = DEL_ACCT_DRAFT.trim().toUpperCase() === 'SUPPRIMER';
  return `<div class="sheet-bg" data-sheet="delacct" data-a="closedeleteacct"><div class="sheet-card delacct-sheet" data-stop="1">
  <span class="sheet-handle" aria-hidden="true"></span>
  <button type="button" class="qr-close" data-a="closedeleteacct" aria-label="Fermer"${DEL_ACCT_BUSY ? ' disabled' : ''}>${QR_CLOSE_SVG}</button>
  <div class="delacct-ico" aria-hidden="true">${ICO.trash}</div>
  <div class="delacct-hdr">
   <span class="delacct-eyebrow">ACTION IRRÉVERSIBLE</span>
   <h2>Supprimer mon compte</h2>
   <p>Cette action détruit immédiatement et définitivement toutes tes données sur cet appareil et sur le serveur.</p>
  </div>
  <ul class="delacct-list">
   <li><span>Profil, pseudo, photo et bannière</span></li>
   <li><span>Clés de chiffrement locales, PIN et biométrie</span></li>
   <li><span>${duoCount ? `${duoCount} salon${duoCount > 1 ? 's' : ''} : duos détruits, groupes quittés` : 'Tous tes salons et historiques locaux'}</span></li>
   <li><span>Abonnements notifications push et code de transfert</span></li>
  </ul>
  <div class="delacct-field">
   <label for="del-acct-inp">Tape <b>SUPPRIMER</b> pour confirmer</label>
   <input id="del-acct-inp" class="inp" maxlength="16" placeholder="SUPPRIMER" value="${esc(DEL_ACCT_DRAFT)}" autocomplete="off" autocorrect="off" autocapitalize="characters" spellcheck="false"${DEL_ACCT_BUSY ? ' disabled' : ''}>
  </div>
  <div class="delacct-acts">
   <button type="button" class="btn line qr-btn" data-a="closedeleteacct"${DEL_ACCT_BUSY ? ' disabled' : ''}>Annuler</button>
   <button type="button" id="del-acct-confirm" class="btn danger qr-btn" data-a="confirmdeleteacct"${(!readyToDel || DEL_ACCT_BUSY) ? ' disabled' : ''}>${DEL_ACCT_BUSY ? 'Suppression…' : 'Tout supprimer'}</button>
  </div>
 </div></div>`;
}
