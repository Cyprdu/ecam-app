// Journée de cinéma (finit à 3 h), heure de Paris, changements d'heure, fins de mois et d'année
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { normalizeSeance as n, cineDay, handleCine, cineConfig } from '../src/cine.js';
import { memeFilm, netTitre, fraicheur } from '../src/cine-liens.js';
import { parDate, parJour, choisir } from '../src/cine.js';
import { lireSeance, lireFilm, cinemas, unCinema } from '../src/allocine.js';
const c = {}; vm.createContext(c);
vm.runInContext(readFileSync(new URL('../public/perso.js', import.meta.url), 'utf8') + '\nthis.f = cineDayOf;', c);
for (const [local, day] of [
  ['2026-12-12T23:59', '2026-12-12'], ['2026-12-13T00:00', '2026-12-12'], ['2026-12-13T00:01', '2026-12-12'], ['2026-12-13T02:59', '2026-12-12'], ['2026-12-13T03:00', '2026-12-13'],
  ['2026-12-01T00:01', '2026-11-30'], ['2027-01-01T00:01', '2026-12-31'], ['2028-03-01T00:30', '2028-02-29'], ['2027-03-01T02:59', '2027-02-28'],
]) { assert.equal(cineDay(local), day); assert.equal(c.f(local), day); }
// source datée en journée de cinéma : on décale la date réelle, une seule fois
for (const [debut, start, day] of [
  ['2026-12-12T00:00', '2026-12-13T00:00', '2026-12-12'], ['2026-12-12T00:01', '2026-12-13T00:01', '2026-12-12'], ['2026-12-12T02:59:00', '2026-12-13T02:59', '2026-12-12'],
  ['2026-12-12T03:00', '2026-12-12T03:00', '2026-12-12'], ['2026-12-31T00:01', '2027-01-01T00:01', '2026-12-31'], ['2026-11-30T00:01', '2026-12-01T00:01', '2026-11-30'], ['2026-12-12T21:00', '2026-12-12T21:00', '2026-12-12'],
]) { const s = n({ debut }, 'cinema', 120); assert.equal(s.start, start); assert.equal(s.day, day); }
// source datée en absolu : rien à décaler
for (const [debut, start, day] of [['2026-12-13T00:01', '2026-12-13T00:01', '2026-12-12'], ['2027-01-01T02:59', '2027-01-01T02:59', '2026-12-31'], ['2026-12-13T03:00', '2026-12-13T03:00', '2026-12-13']]) {
  const s = n({ debut }, 'absolue', 120); assert.equal(s.start, start); assert.equal(s.day, day);
}
// instant avec fuseau : absolu dans les deux modes
for (const mode of ['absolue', 'cinema']) for (const debut of ['2026-12-12T23:01:00Z', '2026-12-13T00:01:00+01:00', '2026-12-13T00:01:00+0100']) {
  const s = n({ debut }, mode, 120); assert.equal(s.start, '2026-12-13T00:01'); assert.equal(s.day, '2026-12-12'); assert.equal(s.end, '2026-12-13T02:01');
}
// fin après minuit, fin d'année
assert.equal(n({ debut: '2026-12-31T22:30' }, 'absolue', 125).end, '2027-01-01T00:35');
// changements d'heure : 28 mars 2027 (2 h → 3 h) et 31 octobre 2027 (3 h → 2 h)
assert.equal(n({ debut: '2027-03-28T01:00' }, 'absolue', 90).end, '2027-03-28T03:30');
assert.equal(n({ debut: '2027-10-31T01:00' }, 'absolue', 150).end, '2027-10-31T02:30');
assert.equal(n({ debut: '2027-10-30T23:30' }, 'absolue', 300).end, '2027-10-31T03:30');
assert.equal(n({ debut: '2027-07-12T22:00:00Z' }, 'absolue', 60).start, '2027-07-13T00:00');
// données douteuses
assert.equal(n({ debut: 'demain' }, 'absolue', 1), null);
assert.equal(n({ debut: '2026-12-12T20:00' }, 'autre', 1), null);
assert.equal(n({ debut: '2026-12-12T20:00', reservation: 'javascript:x' }, 'absolue', null).url, null);
assert.equal(n({ debut: '2026-12-12T20:00' }, 'absolue', null).end, null);
// serveur : sans clé, rien n'est appelé ; la clé n'apparaît jamais dans une erreur ; cache
const json = (d, status = 200) => ({ d, status });
const kv = new Map();
const DB = { prepare: (sql) => ({ bind: (...a) => ({ first: async () => (kv.has(a[0]) ? { value: kv.get(a[0]) } : null), all: async () => ({ results: [...kv].filter(([k]) => k >= a[0] && k < a[1]).map(([key, value]) => ({ key, value })) }), run: async () => { if (/^INSERT/.test(sql)) kv.set(a[0], a[1]); else kv.delete(a[0]); } }) }) };
const get = (env, path) => { const u = new URL('http://x' + path); return handleCine(u.pathname, 'GET', u.searchParams, null, { DB, ...env }, json, async () => true); };
assert.deepEqual(cineConfig({}), { tmdb: false, seances: true });
assert.equal((await get({}, '/cine/recherche?q=dune')).status, 503);
let calls = 0;
globalThis.fetch = async (u) => { calls++; throw new Error('échec ' + u); };
const ko = await get({ TMDB_KEY: 'SECRET' }, '/cine/recherche?q=dune');
assert.equal(ko.status, 502); calls = 2; assert.ok(!JSON.stringify(ko).includes('SECRET'));
globalThis.fetch = async () => { calls++; return new Response(JSON.stringify({ results: [{ id: 5, title: 'Dune', release_date: '2021-09-15', poster_path: '/a.jpg' }] })); };
for (let i = 0; i < 3; i++) assert.deepEqual((await get({ TMDB_KEY: 'SECRET' }, '/cine/recherche?q=Dune')).d, [{ id: 5, title: 'Dune', year: '2021', release: '2021-09-15', poster: '/a.jpg', back: null }]);
assert.equal(calls, 4); // deux pages, une seule fois
const jour = (n) => new Date(Date.parse(cineDay(new Date().toISOString().slice(0, 16))) + n * 864e5).toISOString().slice(0, 10);
const sim = await get({ CINE_MOCK: '1' }, '/cine/cinema/P0012?jour=' + jour(1));
assert.equal(sim.d.cinema.name, 'Pathé Lyon - Bellecour'); assert.ok(sim.d.films.length && sim.d.films.every((f) => f.id));
assert.ok(sim.d.films[0].seances.some((s) => s.start.endsWith('T00:01') && s.day === jour(1) && s.start.slice(0, 10) === jour(2)));
// AlloCiné : lecture des champs observés
const as = (id, startsAt, o = {}) => ({ internalId: id, startsAt, diffusionVersion: 'LOCAL', tags: ['Format.Projection.Digital'], data: { ticketing: [{ urls: ['https://relay'], type: 'DESKTOP', provider: 'relay' }, { urls: ['https://b'], type: 'DESKTOP', provider: 'default' }] }, ...o });
const am = (id, l, o = {}) => ({ movie: { internalId: id, title: 'Film ' + id, runtime: '1h 30min', genres: [{ translate: 'Drame' }], data: { productionYear: 2026 }, releases: [], credits: [{ person: { firstName: 'A', lastName: 'B' }, position: { name: 'DIRECTOR' } }], ...o }, showtimes: { original: l, multiple: l } });
assert.deepEqual([lireSeance(as(1, 'x')).version, lireSeance(as(1, 'x')).reservation, lireSeance(as(1, 'x')).formats], ['VF', 'https://b', []]);
assert.deepEqual([lireSeance(as(1, 'x', { diffusionVersion: 'ORIGINAL', tags: ['Localization.Subtitle.French', 'Format.Projection.Imax'] })).version, lireSeance(as(1, 'x', { diffusionVersion: 'ORIGINAL', experience: ['IMAX'] })).formats[0]], ['VOST', 'IMAX']);
assert.equal(lireFilm({ ...am(5, []), showtimes: { original: [], original_st: [as(1, 'x', { diffusionVersion: 'ORIGINAL', tags: ['Localization.Version.Original', 'Showtime.Accessibility.Subtitled'] })] } }).seances[0].version, 'VOST');
const lf = lireFilm(am(5, [as(1, 'x')], { runtime: '0h 00min' })); assert.deepEqual([lf.seances.length, lf.runtime, lf.director, lf.years], [1, null, 'A B', [2026]]);
const pj = parJour([lireFilm(am(5, [as(1, '2026-12-13T00:15:00'), as(2, '2026-12-12T20:00:00'), as(3, '2026-12-12T00:15:00'), as(4, '2026-12-13T04:00:00')]))], '2026-12-12')[0].seances;
assert.deepEqual(pj.map((s) => [s.start, s.day, s.label || '']), [['2026-12-12T00:15', '2026-12-11', 'Nuit du 11 au 12'], ['2026-12-12T20:00', '2026-12-12', ''], ['2026-12-13T00:15', '2026-12-12', '']]);
// cinémas : liste locale, sans requête
assert.ok(cinemas('').length > 20 && cinemas('').some((x) => x.id === 'P0012')); assert.equal(cinemas('comoedia lyon')[0].id, 'P3757'); assert.equal(unCinema('P9999Z'), null);
assert.ok(cinemas('grand rex paris').length >= 1);
// rapprochement TMDB : homonymes écartés par l'année, ressortie gardée
const L = [{ id: 1, title: 'Dune', release_date: '1984-12-14', popularity: 90 }, { id: 2, title: 'Dune', release_date: '2021-09-15', popularity: 50 }];
assert.equal(choisir({ title: 'Dune', original: 'Dune', year: '2021', years: [2021] }, L).id, 2); assert.equal(choisir({ title: 'Dune', original: '', year: '1984', years: [1984, 2026] }, L).id, 1);
assert.equal(choisir({ title: 'Dune', original: '', year: '2000', years: [2000] }, L), null);
// pages, cache, en-tête honnête
const D = jour(3), url = '/cine/cinema/P0012?jour=' + D, seen = [];
globalThis.fetch = async (u, o) => { seen.push(String(u)); assert.equal(o.headers['user-agent'], 'ecam-perso/1.0'); const n = seen.length; return new Response(JSON.stringify({ error: false, nextDate: null, results: [am(n, [as(n, D + 'T20:00:00')])], pagination: { totalPages: 2 } })); };
const got = await get({}, url); assert.equal(got.d.films.length, 2); assert.equal(got.d.live, true); assert.match(seen[1], /theater-P0012\/d-.*\/p-2\/$/);
assert.equal((await get({}, url)).d.live, false); assert.equal(seen.length, 2);
// refus : horaires connus, puis une pause sans nouvelle demande
const ck = 'cinecache:allocine:P0012:' + D; kv.set(ck, JSON.stringify({ ...JSON.parse(kv.get(ck)), exp: 1 }));
globalThis.fetch = async () => { seen.push('x'); return new Response('', { status: 429 }); };
assert.equal((await get({}, url)).d.stale, true); assert.equal((await get({}, '/cine/cinema/P0036?jour=' + D)).status, 429); assert.equal(seen.length, 3);
// prochain jour : AlloCiné donne la date suivante
kv.delete('cinedebit'); const vus = [];
globalThis.fetch = async (u) => { const d = /d-([\d-]+)\//.exec(u)[1]; vus.push(d); return new Response(JSON.stringify(d === jour(9) ? { results: [am(1, [as(1, d + 'T20:00:00')])], pagination: { totalPages: 1 } } : { error: true, nextDate: jour(9), results: [], pagination: { totalPages: 0 } })); };
assert.deepEqual((await get({}, '/cine/cinema/P0671/prochains?jour=' + D)).d.jours, [{ day: jour(9) }]); assert.deepEqual(vus, [jour(4), jour(9)]);
// débit : jamais plus de vingt par minute
kv.set('cinedebit', JSON.stringify({ t: Date.now(), n: 20 })); assert.equal((await get({}, '/cine/cinema/P0005?jour=' + D)).status, 429); assert.equal(vus.length, 2);
assert.equal((await get({}, '/cine/cinema/cnc_1?jour=' + D)).status, 404);
kv.delete('cinedebit'); globalThis.fetch = async () => new Response('<html>'); assert.equal((await get({}, '/cine/cinema/P0005?jour=' + D)).status, 502);
// les plus récents d'abord, sans affiche ni date à la fin, sans doublon
assert.deepEqual(parDate([{ id: 1, poster_path: '/a', release_date: '2002' }, { id: 2, poster_path: '/a', release_date: '2026' }, { id: 3, release_date: '2027' }, { id: 4, poster_path: '/a' }, { id: 2, poster_path: '/a', release_date: '2026' }]).map((f) => f.id), [2, 1, 4, 3]);
// cinéma favori
const post = (b) => handleCine('/cine/cinemas', 'POST', new URLSearchParams(), { json: async () => b }, { DB }, json, async () => true);
assert.equal((await post({ id: '../x', on: true, name: 'a' })).status, 400);
await post({ id: 'c1', on: true, name: 'Pathé Bellecour', lat: 'x' }); assert.equal(JSON.parse(kv.get('cinefav:c1')).lat, null);
await post({ id: 'c1', on: false }); assert.ok(!kv.has('cinefav:c1'));
assert.equal((await get({}, '/cine/cinema/P0012?jour=2020-01-01')).status, 400);
// ressorties : rapprochement par titre
const sda = { id: 120, title: "Le Seigneur des anneaux : La Communauté de l'anneau", original: 'The Lord of the Rings: The Fellowship of the Ring' }, raw = (rawTitle, o = {}) => ({ id: 'z', title: rawTitle, rawTitle, tmdbId: null, ...o });
for (const t of ['LE SEIGNEUR DES ANNEAUX : LA COMMUNAUTE DE L’ANNEAU', 'Le Seigneur des Anneaux 1 - La Communauté de l’Anneau (Version longue)', "Le Seigneur des anneaux : la communauté de l'anneau - version longue 4K", 'La Communauté de l’anneau', 'Le Seigneur des Anneaux : La Communauté de l’Anneau - 25 ans', 'The Lord of the Rings: The Fellowship of the Ring (2001)', 'Le Seigneur des anneaux I : la communauté de l’anneau']) assert.equal(memeFilm(sda, raw(t)), true, t);
for (const t of ['Le Seigneur des anneaux : Les Deux Tours', 'Le Seigneur des Anneaux', 'Le Seigneur des anneaux : Le Retour du roi (version longue)', 'La Communauté']) assert.equal(memeFilm(sda, raw(t)), false, t);
assert.equal(memeFilm(sda, raw('Marathon Le Seigneur des Anneaux')), 'Marathon Le Seigneur des Anneaux');
assert.equal(memeFilm(sda, { title: 'Le Seigneur des anneaux', rawTitle: 'Le Seigneur des Anneaux : La Communauté de l’Anneau', tmdbId: 123 }), true); // mal relié par l'API
assert.equal(memeFilm({ id: 438631, title: 'Dune', original: 'Dune' }, { title: 'Dune', rawTitle: 'DUNE', tmdbId: 841 }), false); // autre film du même titre
assert.equal(memeFilm({ id: 1, title: 'Shrek', original: 'Shrek' }, raw('Shrek 2')), false);
assert.equal(memeFilm({ id: 1, title: 'Shrek', original: 'Shrek' }, raw('Shrek (reprise)')), true);
assert.equal(memeFilm({ id: 1, title: '2001, l’Odyssée de l’espace' }, raw('2001 : L’ODYSSEE DE L’ESPACE - version restaurée')), true);
assert.equal(memeFilm({ id: 1, title: 'Alien' }, raw('Aliens')), false);
assert.equal(netTitre('Interstellar (VOST) - Reprise'), 'Interstellar');
// cache : jour de la semaine de cinéma en cours = 24 h ; après mardi = 6 h du lundi au mercredi, sinon 14 h
assert.deepEqual([fraicheur('2026-11-24', '2026-11-24T10:00'), fraicheur('2026-11-25', '2026-11-24T10:00'), fraicheur('2026-12-01', '2026-11-25T10:00'), fraicheur('2026-12-02', '2026-11-26T10:00'), fraicheur(null, '2026-11-25T10:00')].map((x) => x / 3600), [24, 6, 24, 14, 6]);
console.log('cine OK');
