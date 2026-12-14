// Événements personnels : une ligne kv par élément (perso:<id>), jamais mêlés aux cours ECAM.
// Rien ici n'est lu par les rappels, les enregistrements, les fiches ni la synchro du calendrier.
import { cineDay } from './cine.js';

const DAY = /^\d{4}-\d{2}-\d{2}$/, TIME = /^([01]\d|2[0-3]):[0-5]\d$/, FULL = /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/;
const FOURVIERE = { title: 'Messe', place: 'Notre-Dame de Fourvière', address: '8 place de Fourvière, 69005 Lyon', start: '17:30', end: '18:00' };
const NIZIER = { title: 'Messe', place: 'Église Saint-Nizier', address: 'Place Saint-Nizier, 69002 Lyon', start: '19:00', end: '19:30' };
const weekly = (id, kind, weekday, v) => ({ id, kind, weekly: true, versions: [{ from: '2026-11-23', weekday, ...v }] });
export const SEEDS = [
  weekly('messe-lundi', 'messe', 1, FOURVIERE), weekly('messe-mardi', 'messe', 2, FOURVIERE),
  weekly('messe-mercredi', 'messe', 3, NIZIER), weekly('messe-jeudi', 'messe', 4, NIZIER), weekly('messe-vendredi', 'messe', 5, FOURVIERE),
  weekly('chorale-scoute', 'perso', 2, { title: 'Chorale scoute', place: 'École Saint-André', address: 'Lyon', start: '20:00', end: '22:00' }),
  weekly('groupe-priere', 'perso', 3, { title: 'Groupe de prière', place: NIZIER.place, address: NIZIER.address, start: '20:00', end: '22:00' }),
];

const bad = (m) => { throw Object.assign(new Error(m), { status: 400 }); };
const realDay = (d) => DAY.test(d || '') && !isNaN(Date.parse(d + 'T00:00Z')) && new Date(d + 'T00:00Z').toISOString().slice(0, 10) === d;
const str = (v, n) => String(v ?? '').trim().slice(0, n);
const texts = (o, need) => {
  const out = {};
  for (const [k, n] of [['title', 100], ['place', 100], ['address', 160], ['note', 500]]) if (o[k] !== undefined) out[k] = str(o[k], n);
  if ((need || o.title !== undefined) && !out.title) bad('intitulé manquant');
  return out;
};
const times = (o) => (TIME.test(o.start || '') && TIME.test(o.end || '') && o.start !== o.end ? { start: o.start, end: o.end } : bad('horaire invalide'));

// Ne garde que les champs connus, refuse le reste
export function cleanItem(b) {
  if (!/^[\w-]{3,100}$/.test(b?.id || '')) bad('identifiant invalide');
  if (!['messe', 'perso', 'cine'].includes(b.kind)) bad('type invalide');
  const it = { id: b.id, kind: b.kind };
  if (b.weekly) {
    if (b.kind === 'cine' || !Array.isArray(b.versions) || !b.versions.length || b.versions.length > 200) bad('série invalide');
    it.weekly = true;
    it.versions = b.versions.map((v) => {
      if (!realDay(v.from) || !(Number.isInteger(v.weekday) && v.weekday >= 1 && v.weekday <= 7)) bad('série invalide');
      return { from: v.from, weekday: v.weekday, ...texts(v, true), ...times(v) };
    });
    if (b.until) { if (!realDay(b.until)) bad('date invalide'); it.until = b.until; }
    it.ex = {};
    const ex = Object.entries(b.ex || {});
    if (ex.length > 1000) bad('trop d’exceptions');
    for (const [k, x] of ex) {
      if (!realDay(k) || (x.day && !realDay(x.day))) bad('date invalide');
      it.ex[k] = x.cancel ? { cancel: true } : { ...texts(x), ...times(x), ...(x.day ? { day: x.day } : {}) };
    }
    return it;
  }
  if (!FULL.test(b.start || '') || !FULL.test(b.end || '') || !realDay(b.start.slice(0, 10)) || !realDay(b.end.slice(0, 10)) || b.end < b.start) bad('horaire invalide');
  Object.assign(it, texts(b, true), { start: b.start, end: b.end, day: b.kind === 'cine' ? cineDay(b.start) : b.start.slice(0, 10) });
  if (b.kind === 'cine') {
    const c = b.cine || {};
    it.cine = { film: Number(c.film) || null, version: str(c.version, 20), room: str(c.room, 40), runtime: Number(c.runtime) || null, url: /^https:\/\//.test(c.url || '') ? String(c.url).slice(0, 1000) : null, page: /^https:\/\//.test(c.page || '') ? String(c.page).slice(0, 1000) : null };
    if (b.ticket) it.ticket = str(b.ticket, 60);
  }
  return it;
}
// Un billet ne sert qu'à une séance, doit exister, et être valable ce jour-là
export function checkTicket(it, items, tickets) {
  if (!it.ticket || items.some((x) => x.id === it.id && x.ticket === it.ticket)) return;
  const t = tickets.find((x) => x.code === it.ticket);
  const err = !t ? 'billet inconnu' : t.used ? 'billet déjà utilisé' : t.until.slice(0, 10) < it.start.slice(0, 10) ? 'billet expiré à cette date' : items.some((x) => x.id !== it.id && x.ticket === it.ticket) ? 'billet déjà associé à une autre séance' : null;
  if (err) throw Object.assign(new Error(err), { status: 409 });
}

// Plage de clés (« perso: » à « perso; ») : lue par l'index, sans parcourir toute la table
const rows = async (DB, like) => (await DB.prepare('SELECT value FROM kv WHERE key >= ? AND key < ? ORDER BY key').bind(like, like.slice(0, -1) + ';').all()).results.map((r) => JSON.parse(r.value));
export async function vieState(env) {
  const DB = env.DB;
  if (!(await DB.prepare("SELECT 1 FROM kv WHERE key='perso_init'").first())) { // une seule fois : une série supprimée ne revient pas
    await DB.batch([...SEEDS.map((s) => DB.prepare('INSERT OR IGNORE INTO kv VALUES (?,?)').bind('perso:' + s.id, JSON.stringify(s))), DB.prepare("INSERT OR IGNORE INTO kv VALUES ('perso_init', '1')")]);
  }
  const [perso, favoris, cinemas] = await Promise.all([rows(DB, 'perso:'), rows(DB, 'favori:'), rows(DB, 'cinefav:')]);
  return { perso, favoris: favoris.sort((a, b) => b.at.localeCompare(a.at)), cinemas: cinemas.sort((a, b) => a.at.localeCompare(b.at)) };
}

export async function handlePerso(p, m, req, env, json) {
  const DB = env.DB;
  if (p === '/perso' && m === 'POST') {
    try {
      const it = cleanItem(await req.json());
      if (it.ticket) {
        const tickets = JSON.parse((await DB.prepare("SELECT value FROM kv WHERE key='tickets'").first())?.value || '[]');
        checkTicket(it, await rows(DB, 'perso:'), tickets);
      }
      await DB.prepare('INSERT OR REPLACE INTO kv VALUES (?,?)').bind('perso:' + it.id, JSON.stringify(it)).run();
      return json({ ok: true, item: it });
    } catch (e) { if (e.status) return json({ error: e.message }, e.status); throw e; }
  }
  const r = p.match(/^\/perso\/([\w-]{3,100})$/);
  if (r && m === 'DELETE') { await DB.prepare('DELETE FROM kv WHERE key=?').bind('perso:' + r[1]).run(); return json({ ok: true }); }
  return null;
}
