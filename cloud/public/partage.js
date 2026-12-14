// Partage iPhone ⇄ PC : page autonome (app Chrome sur le PC, app « Partage » dans Jarvis sur l'iPhone).
// Envoi : texte, presse-papier, fichiers (bouton, glisser-déposer, Ctrl+V). Réception en direct (WebSocket).
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
const NATIVE = window.Capacitor?.isNativePlatform?.() ? window.Capacitor.Plugins?.EcamRecorder : null;
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const SOURCE = IOS ? 'iphone' : 'pc';
const FROM = { iphone: 'ton iPhone', pc: 'ton PC', web: 'le web' };
let KEY = store.get('key');
let TOKEN = '';
let items = [];
let ws = null, wsTry = 0, pingT = 0;
let unseen = 0;

const theme = store.get('theme');
if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;

// ---------- Outils ----------
function toast(msg, ms = 2200) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false; t.classList.remove('out');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { t.classList.add('out'); setTimeout(() => (t.hidden = true), 250); }, ms);
}
const haptic = (style = 'light') => NATIVE?.haptic?.({ style }).catch(() => {});
const size = (n) => (n > 1e6 ? (n / 1e6).toFixed(1).replace('.', ',') + ' Mo' : Math.max(1, Math.round(n / 1e3)) + ' Ko');
function ago(iso) {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 6e4));
  if (m < 1) return 'à l’instant';
  if (m < 60) return `il y a ${m} min`;
  if (m < 24 * 60) return `il y a ${Math.round(m / 60)} h`;
  return new Date(iso).toLocaleDateString('fr-FR', { weekday: 'long', hour: '2-digit', minute: '2-digit' });
}
async function linkToken(purpose) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(purpose + ':' + KEY));
  return [...new Uint8Array(h)].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
}
const rawUrl = (it, dl) => `${location.origin}/clip/${TOKEN}/${it.id}${dl ? '?dl' : ''}`;
const isImage = (it) => it.kind === 'file' && /^image\/(png|jpe?g|gif|webp|heic|heif|avif|bmp)$/i.test(it.mime || '');
const isUrl = (t) => /^https?:\/\/\S+$/i.test((t || '').trim());

async function api(path, opts = {}) {
  const res = await fetch('/api' + path, { method: opts.method || 'GET', headers: { 'x-key': KEY, ...(opts.headers || {}) }, body: opts.body });
  if (res.status === 401) { KEY = ''; store.set('key', ''); start(); throw new Error('Clé invalide'); }
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Erreur ${res.status}`);
  return res.headers.get('content-type')?.includes('json') ? res.json() : res;
}

// ---------- Icônes ----------
const ICONS = {
  copy: '<rect x="9" y="9" width="12" height="12" rx="2.5"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  down: '<path d="M12 4v12M6 11l6 6 6-6M5 20h14"/>',
  open: '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14 21 3"/>',
  share: '<path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8M16 6l-4-4-4 4M12 2v13"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  phone: '<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M11 18h2"/>',
  pc: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>',
  web: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20M2 12h20"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
};
const svg = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[n]}</svg>`;
const srcIcon = (s) => svg(s === 'iphone' ? 'phone' : s === 'pc' ? 'pc' : 'web');

// ---------- Affichage ----------
function preview(it, big) {
  if (it.kind === 'text') {
    if (it.text == null) return '<p class="txt muted">Texte long — touche « Copier »</p>';
    if (isUrl(it.text)) return `<a class="url" href="${esc(it.text.trim())}" target="_blank" rel="noopener">${svg('link')}<span>${esc(it.text.trim())}</span></a>`;
    return `<p class="txt ${big ? 'big' : ''}">${esc(it.text)}</p>`;
  }
  if (isImage(it)) return `<img class="pic" src="${rawUrl(it)}" alt="${esc(it.name)}" loading="lazy" draggable="false">`;
  return `<div class="fileline">${svg('file')}<span><b>${esc(it.name)}</b><small>${size(it.size)}</small></span></div>`;
}
function actions(it, big) {
  const b = (act, ic, label, cls = '') => `<button type="button" class="${big ? 'btn' : 'mini'} ${cls}" data-act="${act}" data-id="${it.id}" aria-label="${label}">${svg(ic)}${big ? `<span>${label}</span>` : ''}</button>`;
  const out = [];
  if (it.kind === 'text') out.push(b('copy', 'copy', 'Copier', 'primary'));
  else if (isImage(it)) out.push(b('copy', 'copy', 'Copier', 'primary'), b(IOS ? 'open' : 'download', IOS ? 'share' : 'down', IOS ? 'Enregistrer' : 'Télécharger'));
  else out.push(b(IOS ? 'open' : 'download', IOS ? 'share' : 'down', IOS ? 'Ouvrir' : 'Télécharger', 'primary'));
  if (it.kind === 'text' && isUrl(it.text)) out.push(b('visit', 'open', 'Ouvrir'));
  return out.join('');
}
function render() {
  const [first, ...rest] = items;
  $('#latest').innerHTML = first
    ? `<article class="hero card ${first.source !== SOURCE ? 'incoming' : ''}" data-id="${first.id}">
        <div class="meta">${srcIcon(first.source)}<span>${first.source === SOURCE ? 'Envoyé depuis ici' : 'Depuis ' + FROM[first.source]} · ${ago(first.created)}</span><button type="button" class="del" data-act="del" data-id="${first.id}" aria-label="Supprimer">${svg('x')}</button></div>
        <div class="content">${preview(first, true)}</div>
        <div class="acts">${actions(first, true)}</div>
      </article>`
    : `<div class="empty card">${svg('share')}<b>Rien pour l’instant</b><span>${IOS ? 'Partage une photo, un lien ou un fichier vers « Jarvis », ou écris ci-dessus : ça arrive aussitôt sur ton PC.' : 'Colle (Ctrl+V), écris ou glisse un fichier : ça arrive aussitôt sur ton iPhone.'}</span></div>`;
  $('#hist-title').hidden = !rest.length;
  $('#list').innerHTML = rest.map((it) => `<div class="row" data-id="${it.id}">
      <span class="src">${srcIcon(it.source)}</span>
      <div class="grow">${it.kind === 'text' ? `<div class="t">${esc((it.text ?? 'Texte long').slice(0, 300))}</div>` : `<div class="t">${isImage(it) ? `<img class="thumb" src="${rawUrl(it)}" alt="" loading="lazy">` : ''}${esc(it.name)}</div>`}<div class="s">${ago(it.created)}${it.kind === 'file' ? ' · ' + size(it.size) : ''}</div></div>
      <div class="row-acts">${actions(it, false)}<button type="button" class="mini ghost" data-act="del" data-id="${it.id}" aria-label="Supprimer">${svg('x')}</button></div>
    </div>`).join('');
}
setInterval(() => items.length && render(), 60e3); // « il y a … » à jour

// ---------- Copier, ouvrir, télécharger ----------
async function textOf(it) {
  if (it.text != null) return it.text;
  const r = await fetch(rawUrl(it));
  return (it.text = await r.text());
}
// Image → PNG (seul format d'image accepté par le presse-papier des navigateurs)
async function pngBlob(it) {
  const blob = await (await fetch(rawUrl(it))).blob();
  if (blob.type === 'image/png') return blob;
  const bmp = await createImageBitmap(blob);
  const c = document.createElement('canvas');
  c.width = bmp.width; c.height = bmp.height;
  c.getContext('2d').drawImage(bmp, 0, 0);
  return new Promise((ok) => c.toBlob(ok, 'image/png'));
}
function fallbackCopy(text) {
  const t = document.createElement('textarea');
  t.value = text; t.setAttribute('readonly', ''); t.style.cssText = 'position:fixed;opacity:0;top:0';
  document.body.appendChild(t); t.select(); t.setSelectionRange(0, text.length);
  const ok = document.execCommand('copy');
  t.remove();
  return ok;
}
async function copyItem(it, btn) {
  try {
    if (it.kind === 'text') {
      // Safari : l'écriture doit partir pendant le toucher, le contenu peut arriver après
      if (it.text != null) { try { await navigator.clipboard.writeText(it.text); } catch { if (!fallbackCopy(it.text)) throw new Error('copie refusée'); } }
      else await navigator.clipboard.write([new ClipboardItem({ 'text/plain': textOf(it).then((t) => new Blob([t], { type: 'text/plain' })) })]);
    } else {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob(it) })]);
    }
    haptic('success');
    if (btn) { btn.classList.add('done'); const s = btn.querySelector('span'); if (s) s.textContent = 'Copié'; btn.querySelector('svg').outerHTML = svg('check'); setTimeout(render, 1600); }
    toast(it.kind === 'text' ? 'Copié dans le presse-papier' : 'Image copiée');
  } catch (e) {
    toast('Copie impossible : ' + (e.message || e), 3500);
  }
}
function openItem(it) {
  if (NATIVE?.preview) return NATIVE.preview({ url: rawUrl(it), name: it.name || 'Texte.txt' }).catch((e) => toast(e.message || 'Ouverture impossible'));
  window.open(rawUrl(it), '_blank', 'noopener');
}
function download(it) {
  const a = document.createElement('a');
  a.href = rawUrl(it, true); a.download = it.name || 'fichier';
  document.body.appendChild(a); a.click(); a.remove();
}
async function del(id) {
  items = items.filter((x) => x.id !== id);
  render();
  try { await api('/clip/' + id, { method: 'DELETE' }); } catch (e) { toast(e.message); load(); }
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const it = items.find((x) => x.id === b.dataset.id);
  if (!it) return;
  const a = b.dataset.act;
  if (a === 'copy') copyItem(it, b);
  else if (a === 'open') openItem(it);
  else if (a === 'download') download(it);
  else if (a === 'visit') window.open(it.text.trim(), '_blank', 'noopener');
  else if (a === 'del') { haptic(); del(it.id); }
});

// ---------- Envoi ----------
function progress(p) {
  const bar = $('#progress');
  bar.hidden = p == null;
  if (p != null) bar.firstElementChild.style.width = Math.round(p * 100) + '%';
}
function upload(body, type, name) {
  return new Promise((ok, ko) => {
    const x = new XMLHttpRequest();
    x.open('POST', `/api/clip?source=${SOURCE}${name ? '&name=' + encodeURIComponent(name) : ''}`);
    x.setRequestHeader('x-key', KEY);
    x.setRequestHeader('content-type', type || 'application/octet-stream');
    x.upload.onprogress = (ev) => ev.lengthComputable && progress(ev.loaded / ev.total);
    x.onload = () => { let r = {}; try { r = JSON.parse(x.responseText); } catch {} x.status < 300 ? ok(r) : ko(new Error(r.error || 'Erreur ' + x.status)); };
    x.onerror = () => ko(new Error('Pas de connexion'));
    x.send(body);
  });
}
function added(it) {
  if (!it?.id || items.some((x) => x.id === it.id)) return;
  items.unshift(it);
  render();
}
async function sendText(text) {
  if (!text.trim()) return;
  try {
    progress(0.3);
    added(await upload(text, 'text/plain;charset=utf-8'));
    haptic('success');
    toast(IOS ? 'Envoyé au PC' : 'Envoyé à l’iPhone');
    return true;
  } catch (e) { toast(e.message, 3500); return false; } finally { progress(null); }
}
async function sendFiles(list) {
  const files = [...list];
  for (const [i, f] of files.entries()) {
    try {
      $('#sub').textContent = files.length > 1 ? `Envoi ${i + 1} sur ${files.length}…` : `Envoi de ${f.name || 'l’image'}…`;
      added(await upload(f, f.type, f.name || (f.type.startsWith('image/') ? 'Image collée.' + (f.type.split('/')[1] || 'png') : 'Fichier')));
    } catch (e) { toast(`${f.name || 'Fichier'} : ${e.message}`, 4000); }
  }
  progress(null);
  subtitle();
  haptic('success');
  toast(files.length > 1 ? `${files.length} fichiers envoyés` : 'Envoyé');
}
const text = $('#text');
const syncSend = () => { $('#send').disabled = !text.value.trim(); text.style.height = 'auto'; text.style.height = Math.min(220, text.scrollHeight) + 'px'; };
text.addEventListener('input', syncSend);
text.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !IOS) { e.preventDefault(); $('#send').click(); }
});
$('#send').onclick = async () => { const v = text.value; if (await sendText(v)) { text.value = ''; syncSend(); } };
$('#files').onchange = (e) => { if (e.target.files.length) sendFiles(e.target.files); e.target.value = ''; };
// Bouton « Presse-papier » : envoie ce qui est copié (texte ou image)
$('#paste').onclick = async () => {
  try {
    if (navigator.clipboard.read) {
      const list = await navigator.clipboard.read();
      for (const c of list) {
        const img = c.types.find((t) => t.startsWith('image/'));
        if (img) { const b = await c.getType(img); return sendFiles([new File([b], 'Image collée.' + (img.split('/')[1] || 'png'), { type: img })]); }
        if (c.types.includes('text/plain')) return sendText(await (await c.getType('text/plain')).text());
      }
      return toast('Le presse-papier est vide');
    }
    const t = await navigator.clipboard.readText();
    t ? sendText(t) : toast('Le presse-papier est vide');
  } catch {
    toast(IOS ? 'Touche « Coller » pour autoriser' : 'Autorise l’accès au presse-papier (icône à droite de l’adresse)', 3500);
  }
};
// Ctrl+V n'importe où (hors zone de texte) : envoyé aussitôt
document.addEventListener('paste', (e) => {
  if (e.target === text || !KEY) return;
  const files = [...(e.clipboardData?.files || [])];
  if (files.length) { e.preventDefault(); return sendFiles(files); }
  const t = e.clipboardData?.getData('text/plain');
  if (t) { e.preventDefault(); sendText(t); }
});
// Glisser-déposer des fichiers sur la fenêtre
let dragN = 0;
addEventListener('dragenter', (e) => { if (e.dataTransfer?.types?.includes('Files')) { dragN++; $('#dropping').hidden = false; } });
addEventListener('dragleave', () => { if (--dragN <= 0) { dragN = 0; $('#dropping').hidden = true; } });
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => {
  e.preventDefault(); dragN = 0; $('#dropping').hidden = true;
  if (e.dataTransfer?.files?.length) sendFiles(e.dataTransfer.files);
  else { const t = e.dataTransfer?.getData('text/plain'); if (t) sendText(t); }
});

// ---------- Réception en direct ----------
function liveState(on, label) {
  $('#live').classList.toggle('on', on);
  $('#live-t').textContent = label;
}
function notifyNew(it) {
  if (it.source === SOURCE) return;
  haptic('success');
  if (document.hidden || !document.hasFocus()) {
    unseen++;
    document.title = `(${unseen}) Partage`;
    if ('Notification' in window && Notification.permission === 'granted' && !NATIVE) {
      const n = new Notification('Reçu de ' + FROM[it.source], { body: it.kind === 'text' ? (it.text ?? 'Texte long').slice(0, 140) : it.name, icon: '/partage-192.png', tag: 'partage' });
      n.onclick = () => { focus(); n.close(); };
    }
  }
}
addEventListener('focus', () => { unseen = 0; document.title = 'Partage'; });
function connect() {
  if (!TOKEN || (ws && ws.readyState <= 1)) return;
  liveState(false, 'Connexion…');
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/clip/${TOKEN}/live`);
  ws.onopen = () => {
    wsTry = 0;
    liveState(true, 'En direct');
    clearInterval(pingT);
    pingT = setInterval(() => ws?.readyState === 1 && ws.send('ping'), 30e3);
    load(true); // ce qui est arrivé pendant la coupure
  };
  ws.onmessage = (e) => {
    if (e.data === 'pong') return;
    let m; try { m = JSON.parse(e.data); } catch { return; }
    if (m.type === 'new' && m.item && !items.some((x) => x.id === m.item.id)) {
      if (m.item.long) m.item.text = null;
      items.unshift(m.item);
      render();
      notifyNew(m.item);
    }
    if (m.type === 'gone') { items = items.filter((x) => !m.ids.includes(x.id)); render(); }
  };
  ws.onclose = () => {
    clearInterval(pingT);
    liveState(false, 'Hors ligne');
    if (document.hidden) return; // on se reconnecte au retour sur la page
    setTimeout(connect, Math.min(30e3, 1000 * 2 ** wsTry++));
  };
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !KEY) return;
  if (!ws || ws.readyState > 1) connect(); else load(true);
});
window.jarvisShown = () => { if (KEY) { if (!ws || ws.readyState > 1) connect(); else load(true); } }; // réouverture depuis l'accueil Jarvis

async function load(quiet) {
  try {
    items = (await api('/clip')).items;
    render();
  } catch (e) { if (!quiet) toast(e.message, 3500); }
}

function subtitle() {
  $('#sub').textContent = IOS ? 'Ce que tu envoies arrive aussitôt sur ton PC.' : 'Ce que tu envoies arrive aussitôt sur ton iPhone.';
}
function foot() {
  const tips = IOS
    ? [`Depuis n’importe quelle app : <b>Partager › Jarvis</b>. <button type="button" class="link" id="setup">Activer le menu Partager</button>`]
    : ['<b>Ctrl+V</b> n’importe où sur cette page envoie aussitôt ce que tu as copié.', 'Gardé 3 jours, 40 éléments au plus.'];
  if (!IOS && 'Notification' in window && Notification.permission === 'default') tips.push('<button type="button" class="link" id="notif">Me prévenir quand quelque chose arrive</button>');
  $('#foot').innerHTML = tips.join('<br>');
  $('#notif')?.addEventListener('click', () => Notification.requestPermission().then(foot));
  // L'extension « Partager › Jarvis » lit ce lien dans le presse-papier à sa première utilisation
  $('#setup')?.addEventListener('click', async () => {
    const link = `${location.origin}/clip/${TOKEN}`;
    try { await navigator.clipboard.writeText(link); } catch { fallbackCopy(link); }
    haptic('success');
    toast('Lien copié : partage maintenant quelque chose vers « Jarvis », il sera reconnu tout seul', 5000);
  });
}

async function start() {
  if (NATIVE) {
    $('#home').hidden = false;
    $('#home').onclick = () => { haptic('selection'); NATIVE.home?.().catch(() => {}); };
    NATIVE.jarvis?.({ root: true }).catch(() => {});
  }
  if (!KEY) {
    $('#login').hidden = false; $('#main').hidden = true;
    liveState(false, 'Non connecté');
    $('#key-go').onclick = () => { const k = $('#key').value.trim(); if (k) { KEY = k; store.set('key', k); start(); } };
    return;
  }
  $('#login').hidden = true; $('#main').hidden = false;
  TOKEN = await linkToken('clip');
  subtitle();
  foot();
  render();
  await load();
  connect();
}
start();
