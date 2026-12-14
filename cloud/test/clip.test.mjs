// Partage iPhone ⇄ PC : noms, texte ou fichier, ajout avec un faux D1/R2
import { clipName, clipKind, addClip, CLIP_LIMITS } from '../src/clip.js';
const eq = (x, y) => { if (x !== y) throw new Error(`${JSON.stringify(x)} !== ${JSON.stringify(y)}`); };

eq(clipName('Photo%20d%C3%A9c.jpg'), 'Photo déc.jpg');
eq(clipName('a/b\\c.txt'), 'a-b-c.txt');
eq(clipName(''), '');
eq(clipName('100%'), '100%'); // pas un encodage valide : gardé tel quel
eq(clipKind('text/plain', 20, ''), 'text');
eq(clipKind('text/plain; charset=utf-8', 20, ''), 'text');
eq(clipKind('text/plain', 20, 'notes.txt'), 'file');
eq(clipKind('image/png', 20, ''), 'file');
eq(clipKind('text/plain', CLIP_LIMITS.textKB * 1024 + 1, ''), 'file');

// Faux D1 / R2 / hub : juste ce qu'utilise addClip
function fakeEnv() {
  const rows = [], objs = {}, sent = [];
  const DB = { prepare: (sql) => ({ bind: (...a) => ({
    first: async () => ({ n: 0 }),
    run: async () => { if (sql.startsWith('INSERT INTO clips')) rows.push(a); return {}; },
  }), first: async () => ({ n: 0 }) }) };
  const FILES = { put: async (k, body) => { const b = typeof body === 'string' ? new TextEncoder().encode(body) : new Uint8Array(body instanceof ArrayBuffer ? body : await new Response(body).arrayBuffer()); objs[k] = b; return { size: b.length }; }, delete: async (k) => delete objs[k] };
  const CLIP_HUB = { idFromName: () => 'hub', get: () => ({ fetch: async (_, o) => sent.push(JSON.parse(o.body)) }) };
  return { env: { DB, FILES, CLIP_HUB }, rows, objs, sent };
}
const req = (body, headers = {}) => new Request('https://x/api/clip', { method: 'POST', body, headers });

// Texte : gardé dans D1, envoyé tel quel aux appareils connectés
let f = fakeEnv();
let r = await addClip(f.env, req('Bonjour 👋', { 'content-type': 'text/plain;charset=utf-8' }), { source: 'pc' });
eq(r.status, 200); eq(r.body.kind, 'text'); eq(r.body.text, 'Bonjour 👋'); eq(r.body.source, 'pc');
eq(f.rows.length, 1); eq(Object.keys(f.objs).length, 0); eq(f.sent[0].type, 'new'); eq(f.sent[0].item.text, 'Bonjour 👋');

// Fichier : dans R2 sous clip/<id>, nom décodé
f = fakeEnv();
r = await addClip(f.env, req(new Uint8Array([1, 2, 3]), { 'content-type': 'image/png', 'x-name': 'Capture%20%C3%A9cran.png' }), { source: 'iphone' });
eq(r.status, 200); eq(r.body.kind, 'file'); eq(r.body.name, 'Capture écran.png'); eq(r.body.size, 3);
eq(Object.keys(f.objs)[0], 'clip/' + r.body.id); eq(r.body.text, undefined);

// Vide ou trop gros : refusé
f = fakeEnv();
eq((await addClip(f.env, req('   ', { 'content-type': 'text/plain' }), {})).status, 400);
eq((await addClip(f.env, req('x', { 'content-type': 'application/zip', 'content-length': String(CLIP_LIMITS.fileMB * 1e6 + 1) }), {})).status, 413);
// Source inconnue → « web »
eq((await addClip(fakeEnv().env, req('a', { 'content-type': 'text/plain' }), { source: 'pirate' })).body.source, 'web');

console.log('clip OK');
