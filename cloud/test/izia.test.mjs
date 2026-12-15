// Offres iziA : note de proximité, lecture, favoris, alertes (API et D1 simulés)
import { scoreOffer, readOffer, syncIzia, handleIzia, IZIA } from '../src/izia.js';
import { seal } from '../src/ecam.js';
const ok = (c, m) => { if (!c) throw new Error(m); };
const S = (title, cp, city, text = '', more = {}) => scoreOffer({ title, cp, city, text, company: '', ...more }).score;

const ot = S('Alternance cybersécurité industrielle (H/F)', '69003', 'Lyon', 'Réseaux OT, SCADA. Bac+3');
const net = S('Alternant technicien systèmes et réseaux', '69100', 'Villeurbanne', 'Bac+2/3');
const auto = S('Alternance automaticien', '01000', 'Bourg-en-Bresse', 'Programmation automates');
ok(ot >= IZIA.fav && auto >= IZIA.fav, `très proches ${ot} ${auto}`);
ok(net >= IZIA.levels.normal, 'réseaux Lyon ' + net);
ok(S('Alternant ingénieur cybersécurité', '29200', 'Brest', 'Diplôme d’ingénieur, Bac+5') < IZIA.levels.normal, 'Brest Bac+5');
ok(S('Alternant ingénieur cybersécurité', '29200', 'Brest', 'Bac+5') >= IZIA.floor, 'Brest reste classé');
for (const t of ['Alternance maçon', 'Assistant commercial', 'Développeur de réseau de vente', 'Agent de sécurité incendie site industriel', 'Assistant RH']) ok(S(t, '69001', 'Lyon', 'Vous travaillez en réseau.') < IZIA.levels.large, t);
ok(S('Stage cybersécurité', '69001', 'Lyon', '', { stage: true }) < S('Alternance cybersécurité', '69001', 'Lyon'), 'stage après alternance');

const raw = (id, offer, cp, city, link) => ({ id, offer, description: '<p>Bac+3</p>', company: { commercialName: 'Actemium' }, address: { cp, cityLabel: city }, dateCreate: '2026-12-15', linksToBeneficiary: link ? [link] : [] });
ok(readOffer(raw(1, 'X', '69003', 'Lyon', { isFavorite: true })).fav && readOffer(raw(1, 'X', '69003', 'Lyon')).city === 'Lyon', 'lecture');

// Faux D1 et fausse API
const kv = new Map();
const DB = { prepare: (sql) => { const run = (a) => ({ first: async () => (kv.has(a[0]) ? { value: kv.get(a[0]) } : null), run: async () => { if (sql.startsWith('INSERT')) kv.set(a[0], a[1]); else for (const k of sql.match(/'[a-z_]+'/g) || []) kv.delete(k.slice(1, -1)); return {}; } }); return { bind: (...a) => run(a), ...run([]) }; } };
const env = { DB, CRED_KEY: btoa(String.fromCharCode(...new Uint8Array(32))) };
let offers = [raw(1, 'Alternance cybersécurité industrielle', '69003', 'Lyon', { id: 9, ts: 'a' }), raw(2, 'Alternance maçon', '69003', 'Lyon')];
let logins = 0, refuse = false, valid = 'T1'; const favs = [], notes = [];
globalThis.fetch = async (url, o) => {
  const b = JSON.parse(o.body), R = (s, d) => new Response(JSON.stringify(d), { status: s });
  if (url.endsWith('/Auth/login')) { logins++; return refuse ? R(401, {}) : R(200, { token: valid, refresh_token: 'R' }); }
  if (url.endsWith('/Auth/refreshToken')) return R(401, {});
  if (o.headers.authorization !== 'Bearer ' + valid) return R(401, {});
  if (url.endsWith('/UpdateFavorite')) { favs.push(b); return R(200, {}); }
  return R(200, { companyApplicationSuggestion: b.offset ? [] : offers, rowCount: offers.length });
};
const notify = async (n) => { notes.push(n); return [{ to: 'web.push.apple.com', status: 201 }]; };
ok((await syncIzia(env, notify)) === null && logins === 0, 'sans compte : rien');
kv.set('izia_creds', JSON.stringify(await seal(env, { email: 'a@b.c', password: 'secret' })));
ok(!kv.get('izia_creds').includes('secret'), 'chiffré');
let st = await syncIzia(env, notify);
ok(!st.error, st.error); ok(st.offers.length === 1 && st.offers[0].fav, 'une offre proche, favorite');
ok(favs.length === 1 && favs[0].id === 9 && favs[0].isFavorite === true && favs[0].companyApplicationSuggestion.id === 1, 'favori envoyé');
ok(notes.length === 1 && st.queue[0].pushed, 'une alerte');
st = await syncIzia(env, notify); ok(notes.length === 1 && favs.length === 1 && logins === 1, 'rien de neuf : ni alerte, ni reconnexion');
offers = [raw(3, 'Alternance technicien réseaux et sécurité', '69007', 'Lyon'), ...offers]; valid = 'T2';
st = await syncIzia(env, notify); ok(notes.length === 2 && notes[1].url === '/#offres/3' && logins === 2, 'nouvelle offre, session renouvelée');
refuse = true; valid = 'T3';
st = await syncIzia(env, notify); ok(st.blocked && notes.length === 3 && logins === 3, 'refusé : prévenu une fois');
await syncIzia(env, notify); ok(logins === 3 && notes.length === 3, 'puis plus aucun essai');
const out = await handleIzia('/izia', 'GET', null, env, (x) => x, notify);
ok(!JSON.stringify(out).includes('a@b.c') && out.connected, 'identifiants jamais renvoyés');
console.log('izia OK');
