// Événements personnels (messes, chorale, cinéma…) : calculs purs, testés par test/perso.test.mjs.
// Heures toujours en heure de Paris, sans décalage : « 17:30 chaque lundi » reste 17:30 au changement d'heure.
const MESSES = [
  { place: 'Notre-Dame de Fourvière', address: '8 place de Fourvière, 69005 Lyon', start: '17:30', end: '18:00', label: 'Fourvière' },
  { place: 'Église Saint-Nizier', address: 'Place Saint-Nizier, 69002 Lyon', start: '19:00', end: '19:30', label: 'Saint-Nizier' },
];
const pDay = (ds, n) => new Date(Date.parse(ds.slice(0, 10) + 'T00:00Z') + n * 864e5).toISOString().slice(0, 10);
const pDow = (ds) => ((new Date(ds + 'T00:00Z').getUTCDay() + 6) % 7) + 1; // 1 = lundi
// Journée de cinéma : elle finit à 3 h du matin
const cineDayOf = (local) => (local.slice(11, 13) < '03' ? pDay(local, -1) : local.slice(0, 10));
const persoVersion = (it, day) => [...it.versions].sort((a, b) => a.from.localeCompare(b.from)).filter((v) => v.from <= day).pop();
const PERSO_FIELDS = ['title', 'place', 'address', 'note', 'start', 'end'];
const pPick = (o) => Object.fromEntries(PERSO_FIELDS.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));

function persoBuild(it, key, day, v, cancelled) {
  const endDay = v.end <= v.start ? pDay(day, 1) : day;
  return { ...pPick(v), uid: it.id + '@' + key, id: it.id, key, day, kind: it.kind, weekly: true, start: day + 'T' + v.start, end: endDay + 'T' + v.end, ...(cancelled ? { cancelled } : {}) };
}
// Occurrences d'un élément rangées sous ce jour
function persoOn(it, day) {
  if (!it.weekly) return it.day === day ? [{ ...pPick(it), uid: it.id + '@' + day, id: it.id, key: day, day, kind: it.kind, weekly: false, cine: it.cine, ticket: it.ticket }] : [];
  const out = [], v = persoVersion(it, day), x = it.ex?.[day];
  if (v && v.weekday === pDow(day) && !(it.until && day > it.until)) {
    if (!x?.day || x.day === day) out.push(persoBuild(it, day, day, { ...v, ...pPick(x || {}) }, x?.cancel));
  }
  for (const [k, m] of Object.entries(it.ex || {})) {
    if (m.day !== day || k === day) continue;
    const b = persoVersion(it, k);
    if (b && b.weekday === pDow(k) && !(it.until && k > it.until)) out.push(persoBuild(it, k, day, { ...b, ...pPick(m) }));
  }
  return out;
}
const persoDay = (items, day) => (items || []).flatMap((it) => persoOn(it, day)).sort((a, b) => a.start.localeCompare(b.start));
const persoClash = (o, others) => others.filter((x) => x.uid !== o.uid && !x.cancelled && x.start < o.end && (x.end || x.start) > o.start);

// Modifie une seule date ; `vals` : heures HH:MM, textes, et `day` si la date change
function persoEditOne(it, key, vals) {
  return { ...it, ex: { ...it.ex, [key]: { ...pPick(vals), ...(vals.day && vals.day !== key ? { day: vals.day } : {}) } } };
}
const persoCancel = (it, key) => ({ ...it, ex: { ...it.ex, [key]: { cancel: true } } });
function persoRestore(it, key) { const ex = { ...it.ex }; delete ex[key]; return { ...it, ex }; }
// Modifie toutes les semaines à partir de cette date ; le passé ne bouge pas
function persoEditAll(it, key, vals) {
  const day = vals.day || key, from = day < key ? day : key, old = persoVersion(it, key), weekday = pDow(day);
  const ex = Object.fromEntries(Object.entries(it.ex || {}).filter(([k]) => k !== key && (k < from || weekday === old.weekday)));
  return { ...it, ex, versions: [...it.versions.filter((v) => v.from < from), { ...pPick(old), ...pPick(vals), from, weekday }] };
}
// Arrête la série à partir de cette date ; null = plus rien à garder
function persoStop(it, key) {
  const first = it.versions.map((v) => v.from).sort()[0], until = pDay(key, -1);
  const ex = Object.fromEntries(Object.entries(it.ex || {}).filter(([k]) => k < key));
  return until < first ? null : { ...it, until, ex };
}
// Billets utilisables pour une séance : valables ce jour-là, pas déjà réservés à une autre, le plus proche de l'expiration d'abord
function ticketsFor(tickets, items, id, day) {
  const taken = new Set((items || []).filter((x) => x.ticket && x.id !== id).map((x) => x.ticket));
  return (tickets || []).filter((t) => t.until.slice(0, 10) >= day && !taken.has(t.code)).sort((a, b) => a.until.localeCompare(b.until));
}
