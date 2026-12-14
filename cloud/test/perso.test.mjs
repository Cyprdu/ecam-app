// Agenda personnel : récurrence, exceptions, chevauchements, billets
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { SEEDS, cleanItem, checkTicket } from '../src/perso.js';
const c = {}; vm.createContext(c);
vm.runInContext(readFileSync(new URL('../public/perso.js', import.meta.url), 'utf8') + '\nObject.assign(this, { persoDay, persoEditOne, persoEditAll, persoCancel, persoRestore, persoStop, persoClash, ticketsFor, MESSES });', c);
const plain = (x) => JSON.parse(JSON.stringify(x));
const show = (items, d) => plain(c.persoDay(items, d)).filter((o) => !o.cancelled).map((o) => `${o.start.slice(11)}-${o.end.slice(11)} ${o.title} ${o.place}`);
const F = '17:30-18:00 Messe Notre-Dame de Fourvière', N = '19:00-19:30 Messe Église Saint-Nizier';
// semaine type
assert.deepEqual(show(SEEDS, '2026-11-23'), [F]);
assert.deepEqual(show(SEEDS, '2026-11-24'), [F, '20:00-22:00 Chorale scoute École Saint-André']);
assert.deepEqual(show(SEEDS, '2026-11-25'), [N, '20:00-22:00 Groupe de prière Église Saint-Nizier']);
assert.deepEqual(show(SEEDS, '2026-11-26'), [N]);
assert.deepEqual(show(SEEDS, '2026-11-27'), [F]);
assert.deepEqual(show(SEEDS, '2026-11-28'), []);
assert.deepEqual(show(SEEDS, '2026-11-16'), []); // rien avant le début
assert.deepEqual(show(SEEDS, '2027-03-29'), [F]); // lendemain du changement d'heure : même horaire
for (const s of SEEDS) assert.deepEqual(cleanItem(s), { ...s, ex: {} });
// les lieux proposés dans l'app sont ceux du serveur
for (const x of c.MESSES) assert.ok(SEEDS.some((s) => s.kind === 'messe' && s.versions[0].place === x.place && s.versions[0].start === x.start && s.versions[0].end === x.end && s.versions[0].address === x.address));
// une seule date, puis toutes les semaines
const lundi = SEEDS[0], niz = c.MESSES[1];
const one = cleanItem(plain(c.persoEditOne(lundi, '2026-11-30', { title: 'Messe', ...niz })));
assert.deepEqual([show([one], '2026-11-23'), show([one], '2026-11-30'), show([one], '2026-12-07')], [[F], [N], [F]]);
const all = cleanItem(plain(c.persoEditAll(one, '2026-11-30', { ...niz })));
assert.deepEqual([show([all], '2026-11-23'), show([all], '2026-11-30'), show([all], '2026-12-07')], [[F], [N], [N]]);
const back = plain(c.persoEditAll(all, '2026-12-07', c.MESSES[0]));
assert.deepEqual([show([back], '2026-11-30'), show([back], '2026-12-07'), show([back], '2026-12-14')], [[N], [F], [F]]);
// annulation, rétablissement, déplacement, arrêt
const off = cleanItem(plain(c.persoCancel(lundi, '2026-11-30')));
assert.deepEqual([show([off], '2026-11-30'), show([off], '2026-12-07')], [[], [F]]);
assert.equal(c.persoDay([off], '2026-11-30')[0].cancelled, true);
assert.deepEqual(show([plain(c.persoRestore(off, '2026-11-30'))], '2026-11-30'), [F]);
const moved = cleanItem(plain(c.persoEditOne(lundi, '2026-11-30', { title: 'Messe', start: '10:00', end: '11:00', day: '2026-12-01' })));
assert.deepEqual([show([moved], '2026-11-30'), show([moved], '2026-12-01').length], [[], 1]);
assert.equal(c.persoDay([moved], '2026-12-01')[0].key, '2026-11-30');
const wd = plain(c.persoEditAll(lundi, '2026-11-30', { day: '2026-12-02' })); // passe au mercredi
assert.deepEqual([show([wd], '2026-11-23'), show([wd], '2026-11-30'), show([wd], '2026-12-02'), show([wd], '2026-12-09')], [[F], [], [F], [F]]);
const stop = cleanItem(plain(c.persoStop(lundi, '2026-12-07')));
assert.deepEqual([show([stop], '2026-11-30'), show([stop], '2026-12-07')], [[F], []]);
assert.equal(c.persoStop(lundi, '2026-11-23'), null);
// nuit et chevauchements
const nuit = cleanItem({ id: 'nuit', kind: 'perso', weekly: true, versions: [{ from: '2026-12-31', weekday: 4, title: 'Veillée', start: '23:00', end: '01:00' }] });
const o = c.persoDay([nuit], '2026-12-31')[0];
assert.equal(o.end, '2027-01-01T01:00');
assert.equal(c.persoClash(o, [{ uid: 'a', start: '2027-01-01T00:30', end: '2027-01-01T02:00' }]).length, 1);
assert.equal(c.persoClash({ uid: 'x', start: '2026-11-24T17:30', end: '2026-11-24T18:00' }, [{ uid: 'c', start: '2026-11-24T16:00', end: '2026-11-24T17:30' }]).length, 0);
// refus
for (const x of [{}, { id: 'a b' }, { ...lundi, kind: 'zzz' }, { id: 'abc', kind: 'perso', title: 'x', start: '2026-02-30T10:00', end: '2026-02-30T11:00' }, { id: 'abc', kind: 'perso', title: 'x', start: '2026-12-02T12:00', end: '2026-12-02T11:00' }, { ...lundi, versions: [{ from: '2026-11-23', weekday: 8, title: 'x', start: '10:00', end: '11:00' }] }]) assert.throws(() => cleanItem(x));
// séance : jour de cinéma imposé par le serveur, lien dangereux retiré
const s = cleanItem({ id: 'cine-1', kind: 'cine', title: 'F', start: '2026-12-13T00:01', end: '2026-12-13T02:01', day: '2026-12-13', cine: { url: 'javascript:alert(1)' }, ticket: 'A' });
assert.equal(s.day, '2026-12-12'); assert.equal(s.cine.url, null);
assert.equal(c.persoDay([s], '2026-12-12').length, 1); assert.equal(c.persoDay([s], '2026-12-13').length, 0);
// billets
const T = [{ code: 'B', until: '2027-05-01' }, { code: 'A', until: '2026-12-31' }, { code: 'X', until: '2026-12-01' }];
assert.deepEqual(plain(c.ticketsFor(T, [], 'z', '2026-12-13')).map((t) => t.code), ['A', 'B']);
assert.deepEqual(plain(c.ticketsFor(T, [s], 'z', '2026-12-13')).map((t) => t.code), ['B']);
assert.deepEqual(plain(c.ticketsFor(T, [s], 'cine-1', '2026-12-13')).map((t) => t.code), ['A', 'B']);
checkTicket(s, [], T);
assert.throws(() => checkTicket({ ...s, id: 'cine-2' }, [s], T), /autre séance/);
assert.throws(() => checkTicket({ ...s, ticket: 'X' }, [], T), /expiré/);
assert.throws(() => checkTicket({ ...s, ticket: 'Z' }, [], T), /inconnu/);
assert.throws(() => checkTicket(s, [], [{ ...T[1], used: 'x' }]), /utilisé/);
checkTicket(s, [s], [{ ...T[1], used: 'x' }]); // déjà associé : l'événement reste modifiable
console.log('perso OK');
