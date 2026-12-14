// Partage iPhone ⇄ PC (« AirDrop » maison) : textes, liens, images, fichiers.
// Stockage : texte dans D1 (table clips), fichiers dans R2 sous « clip/<id> » (hors des documents de cours).
// Temps réel : un Durable Object (ClipHub) garde les connexions WebSocket ouvertes (en hibernation : gratuit au repos)
// et prévient tous les appareils dès qu'un élément arrive.

// Garde-fous : rester dans le gratuit
export const CLIP_LIMITS = { fileMB: 100, totalMB: 1000, keepDays: 3, keepItems: 40, textKB: 512, perDay: 400 };

const now = () => new Date().toISOString();
const textType = (mime) => /^text\/plain\b/i.test(mime || '');

// Nom envoyé dans l'en-tête x-name (encodé pour passer les accents) ou dans ?name=
export function clipName(raw) {
  if (!raw) return '';
  let n = raw;
  try { n = decodeURIComponent(raw); } catch {}
  return n.replace(/[\\/\u0000-\u001f]/g, '-').trim().slice(0, 180);
}

// Texte ou fichier ? Un texte court sans nom de fichier reste un texte (copiable d'une touche)
export function clipKind(mime, size, name) {
  return textType(mime) && !name && size <= CLIP_LIMITS.textKB * 1024 ? 'text' : 'file';
}

const publicItem = (r) => ({ id: r.id, kind: r.kind, name: r.name, mime: r.mime, size: r.size, source: r.source, created: r.created, ...(r.kind === 'text' ? { text: r.text } : {}) });

async function broadcast(env, msg) {
  if (!env.CLIP_HUB) return;
  const hub = env.CLIP_HUB.get(env.CLIP_HUB.idFromName('hub'));
  await hub.fetch('https://hub/notify', { method: 'POST', body: JSON.stringify(msg) }).catch(() => {});
}

async function list(env) {
  const { results } = await env.DB.prepare('SELECT * FROM clips ORDER BY created DESC LIMIT ?').bind(CLIP_LIMITS.keepItems).all();
  return results.map(publicItem);
}

// Ajout d'un élément (corps brut de la requête)
export async function addClip(env, req, { name: rawName, source }, underDailyLimit) {
  if (underDailyLimit && !(await underDailyLimit(env, 'clips', CLIP_LIMITS.perDay))) return { status: 429, body: { error: 'Trop de partages aujourd’hui' } };
  const mime = (req.headers.get('content-type') || 'application/octet-stream').split(';')[0].trim().toLowerCase() || 'application/octet-stream';
  const name = clipName(rawName || req.headers.get('x-name'));
  const len = Number(req.headers.get('content-length') || 0);
  if (len > CLIP_LIMITS.fileMB * 1e6) return { status: 413, body: { error: `Fichier trop gros (${CLIP_LIMITS.fileMB} Mo max)` } };
  const used = (await env.DB.prepare("SELECT COALESCE(SUM(size), 0) AS n FROM clips WHERE kind = 'file'").first()).n;
  if (used + len > CLIP_LIMITS.totalMB * 1e6) return { status: 507, body: { error: 'Partage plein : supprime d’anciens fichiers' } };
  const id = crypto.randomUUID();
  const src = /^(iphone|pc|web)$/.test(source || '') ? source : 'web';
  let row;
  // Petit corps texte sans nom : lu en mémoire et gardé dans D1
  if (textType(mime) && !name && (!len || len <= CLIP_LIMITS.textKB * 1024)) {
    const text = await req.text();
    if (!text.trim()) return { status: 400, body: { error: 'Rien à partager' } };
    if (text.length <= CLIP_LIMITS.textKB * 1024) row = { id, kind: 'text', name: '', mime: 'text/plain', size: new TextEncoder().encode(text).length, text, source: src, created: now() };
    else {
      const obj = await env.FILES.put('clip/' + id, text, { httpMetadata: { contentType: 'text/plain; charset=utf-8' } });
      row = { id, kind: 'file', name: 'Texte.txt', mime: 'text/plain', size: obj.size, text: null, source: src, created: now() };
    }
  } else {
    const body = len ? req.body : await req.arrayBuffer();
    const obj = await env.FILES.put('clip/' + id, body, { httpMetadata: { contentType: mime } });
    if (!obj.size) { await env.FILES.delete('clip/' + id); return { status: 400, body: { error: 'Fichier vide' } }; }
    if (obj.size > CLIP_LIMITS.fileMB * 1e6) { await env.FILES.delete('clip/' + id); return { status: 413, body: { error: `Fichier trop gros (${CLIP_LIMITS.fileMB} Mo max)` } }; }
    row = { id, kind: 'file', name: name || 'Fichier', mime, size: obj.size, text: null, source: src, created: now() };
  }
  await env.DB.prepare('INSERT INTO clips (id, kind, name, mime, size, text, source, created) VALUES (?,?,?,?,?,?,?,?)')
    .bind(row.id, row.kind, row.name, row.mime, row.size, row.text, row.source, row.created).run();
  const item = publicItem(row);
  await broadcast(env, { type: 'new', item: item.kind === 'text' && item.text.length > 64e3 ? { ...item, text: undefined, long: true } : item });
  return { status: 200, body: item };
}

export async function readClip(env, id, download) {
  const r = await env.DB.prepare('SELECT * FROM clips WHERE id=?').bind(id).first();
  if (!r) return new Response(JSON.stringify({ error: 'introuvable' }), { status: 404, headers: { 'content-type': 'application/json' } });
  const disp = `${download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(r.name || 'Texte.txt')}`;
  if (r.kind === 'text') return new Response(r.text, { headers: { 'content-type': 'text/plain; charset=utf-8', 'content-disposition': disp, 'cache-control': 'private, max-age=86400' } });
  const obj = await env.FILES.get('clip/' + id);
  if (!obj) return new Response(JSON.stringify({ error: 'introuvable' }), { status: 404, headers: { 'content-type': 'application/json' } });
  return new Response(obj.body, { headers: { 'content-type': r.mime || 'application/octet-stream', 'content-length': String(obj.size), 'content-disposition': disp, 'cache-control': 'private, max-age=86400' } });
}

async function removeClips(env, rows) {
  for (const r of rows) if (r.kind === 'file') await env.FILES.delete('clip/' + r.id);
  for (const r of rows) await env.DB.prepare('DELETE FROM clips WHERE id=?').bind(r.id).run();
}

// Ménage (tâche planifiée) : plus vieux que 3 jours, ou au-delà des 40 derniers
export async function purgeClips(env) {
  const limit = new Date(Date.now() - CLIP_LIMITS.keepDays * 864e5).toISOString();
  const { results } = await env.DB.prepare('SELECT id, kind FROM clips WHERE created < ? OR id NOT IN (SELECT id FROM clips ORDER BY created DESC LIMIT ?)').bind(limit, CLIP_LIMITS.keepItems).all();
  if (results.length) { await removeClips(env, results); await broadcast(env, { type: 'gone', ids: results.map((r) => r.id) }); }
}

// Routes /api/clip… (clé de l'app déjà vérifiée)
export async function handleClip(p, m, req, env, url, json, underDailyLimit) {
  if (p === '/clip' && m === 'GET') return json({ items: await list(env) });
  if (p === '/clip' && m === 'POST') {
    const r = await addClip(env, req, { name: url.searchParams.get('name'), source: url.searchParams.get('source') || req.headers.get('x-source') }, underDailyLimit);
    return json(r.body, r.status);
  }
  if (p === '/clip' && m === 'DELETE') {
    const { results } = await env.DB.prepare('SELECT id, kind FROM clips').all();
    await removeClips(env, results);
    await broadcast(env, { type: 'gone', ids: results.map((r) => r.id) });
    return json({ ok: true });
  }
  const one = /^\/clip\/([\w-]{36})$/.exec(p);
  if (one && m === 'GET') return readClip(env, one[1], url.searchParams.has('dl'));
  if (one && m === 'DELETE') {
    const r = await env.DB.prepare('SELECT id, kind FROM clips WHERE id=?').bind(one[1]).first();
    if (r) { await removeClips(env, [r]); await broadcast(env, { type: 'gone', ids: [r.id] }); }
    return json({ ok: true });
  }
  return null;
}

// Lien secret /clip/<jeton>… : extension « Partager › Jarvis », raccourci iPhone, aperçus (img, QuickLook), connexion en direct
export async function handleClipLink(rest, req, env, url, json, underDailyLimit) {
  if (rest === '' && req.method === 'POST') {
    const r = await addClip(env, req, { name: url.searchParams.get('name'), source: url.searchParams.get('source') || req.headers.get('x-source') || 'iphone' }, underDailyLimit);
    return json(r.body, r.status);
  }
  if (rest === '/live' && req.headers.get('upgrade')?.toLowerCase() === 'websocket') {
    if (!env.CLIP_HUB) return json({ error: 'temps réel indisponible' }, 501);
    return env.CLIP_HUB.get(env.CLIP_HUB.idFromName('hub')).fetch(req);
  }
  const one = /^\/([\w-]{36})$/.exec(rest);
  if (one && req.method === 'GET') return readClip(env, one[1], url.searchParams.has('dl'));
  return json({ error: 'introuvable' }, 404);
}

// Durable Object : relaie les nouveautés à tous les appareils connectés.
// API d'hibernation : les connexions restent ouvertes sans garder l'objet en mémoire (pas de durée facturée au repos).
export class ClipHub {
  constructor(ctx) {
    this.ctx = ctx;
    try { ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong')); } catch {} // « ping » toutes les 30 s sans réveiller l'objet
  }

  async fetch(req) {
    if (req.headers.get('upgrade')?.toLowerCase() === 'websocket') {
      const [client, server] = Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(server);
      return new Response(null, { status: 101, webSocket: client });
    }
    const msg = await req.text();
    for (const ws of this.ctx.getWebSockets()) { try { ws.send(msg); } catch {} }
    return new Response('ok');
  }

  webSocketMessage() {}
  webSocketClose(ws, code) { try { ws.close(code, 'fin'); } catch {} }
  webSocketError(ws) { try { ws.close(1011, 'erreur'); } catch {} }
}
