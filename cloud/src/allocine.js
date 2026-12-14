// Séances publiées par AlloCiné (source non officielle, usage personnel). Un appel : un cinéma, un jour.
// Le service se présente tel qu'il est ; s'il refuse ou ralentit, on attend : jamais de contournement.
import CINEMAS from './cinemas-fr.js';
import { plat } from './cine-liens.js';
import { mockProgramme } from './cine-mock.js';

export const ID_CINE = /^[A-Z]\w{3,5}$/;
const fail = (m, status = 502) => { throw Object.assign(new Error(m), { status }); };
const cinema = ([id, name, address, lat, lon]) => ({ id, name, address, city: (/\d{5} (.+)$/.exec(address) || [])[1] || '', lat, lon });
export const unCinema = (id) => { const c = CINEMAS.find((x) => x[0] === id); return c ? cinema(c) : null; };
const LYON = [45.764, 4.8357], rad = Math.PI / 180;
const dist = (c) => { const x = (c[4] - LYON[1]) * rad * Math.cos(LYON[0] * rad), y = (c[3] - LYON[0]) * rad; return Math.sqrt(x * x + y * y) * 6371; };
// Sans texte : Lyon et 10 km autour ; sinon toute la France, sans aucune requête
export function cinemas(q) {
  const w = plat(q).split(' ').filter(Boolean);
  return CINEMAS.filter((c) => (w.length ? w.every((x) => c[5].includes(x)) : dist(c) <= 10)).sort((a, b) => dist(a) - dist(b)).slice(0, 60).map(cinema);
}
const FORMATS = { imax: 'IMAX', screen_x: 'ScreenX', screenx: 'ScreenX', e_4dx: '4DX', '4dx': '4DX', e_4d_emotion: '4D Emotion', dolby_cinema: 'Dolby Cinema', dolby_atmos: 'Dolby Atmos', dolby_71: 'Dolby 7.1', dolby71: 'Dolby 7.1', infinity_vision: 'Infinity Vision', ice: 'ICE', laser: 'Laser', laser_ultra: 'Laser Ultra', thx: 'THX', '3d': '3D', '4k': '4K', plf: 'Grand écran', luxury: 'Fauteuils luxe', electric_recliner_seats: 'Fauteuils inclinables', recliners: 'Fauteuils inclinables', 71: 'Son 7.1', s_71: 'Son 7.1', air_conditioning: '', dolby_digital: '', dolbydigital: '', digital: '' };
const format = (x) => FORMATS[String(x).toLowerCase()] ?? String(x).slice(0, 30);
export function lireSeance(s, groupe = '') {
  const tags = s.tags || [], st = /_(st|sme)$/.test(groupe) || tags.includes('Localization.Subtitle.French') || tags.includes('Showtime.Accessibility.Subtitled'), one = (x) => (Array.isArray(x) ? x : x ? [x] : []);
  const f = [...tags.filter((t) => t.startsWith('Format.') && t !== 'Format.Projection.Digital').map((t) => t.slice(t.lastIndexOf('.') + 1)), ...one(s.experience), ...one(s.comfort), ...one(s.picture), ...one(s.sound)];
  const url = (s.data?.ticketing || []).filter((t) => t.urls?.[0]).sort((a, b) => (a.type !== 'DESKTOP') - (b.type !== 'DESKTOP') || (a.provider === 'relay') - (b.provider === 'relay'))[0]?.urls[0];
  return {
    id: s.internalId, debut: s.startsAt, formats: [...new Set(f.map(format).filter(Boolean))], reservation: url, label: s.isPreview ? 'Avant-première' : '',
    version: s.diffusionVersion === 'ORIGINAL' ? (st ? 'VOST' : 'VO') : /_(st|sme)$/.test(groupe) ? 'VFST' : 'VF',
  };
}
export function lireFilm({ movie: m, showtimes }) {
  if (!m?.internalId) return null;
  const d = /(\d+)\s*h\s*(\d+)/.exec(m.runtime || ''), seen = new Map();
  // Groupes sous-titrés d'abord : une séance présente deux fois garde la mention la plus précise
  for (const [k, l] of Object.entries(showtimes || {}).sort((a, b) => /_/.test(b[0]) - /_/.test(a[0]))) for (const s of l || []) if (!seen.has(s.internalId)) seen.set(s.internalId, lireSeance(s, k));
  const years = new Set([m.data?.productionYear, ...(m.releases || []).map((r) => +(r.releaseDate?.date || '').slice(0, 4))].filter(Boolean));
  const credits = Array.isArray(m.credits) ? m.credits : m.credits?.nodes || [];
  return {
    movie: m.internalId, title: m.title || 'Film', original: m.originalTitle || '', years: [...years], year: String(m.data?.productionYear || ''), runtime: (d && +d[1] * 60 + +d[2]) || null, genres: (m.genres || []).map((g) => g.translate).filter(Boolean),
    director: credits.filter((c) => c.position?.name === 'DIRECTOR').map((c) => [c.person?.firstName, c.person?.lastName].filter(Boolean).join(' ')).filter(Boolean).join(', '), seances: [...seen.values()],
  };
}
// Débit : 20 demandes par minute, 400 par jour, et une pause d'un quart d'heure au moindre refus
async function page(env, daily, id, day, n) {
  if (env.CINE_MOCK === '1') return mockProgramme(id, day, n);
  const row = await env.DB.prepare('SELECT value FROM kv WHERE key=?').bind('cinedebit').first(), now = Date.now();
  let q = row ? JSON.parse(row.value) : {};
  const save = () => env.DB.prepare('INSERT OR REPLACE INTO kv VALUES (?,?)').bind('cinedebit', JSON.stringify(q)).run();
  if (q.pause > now) fail('AlloCiné demande une pause, réessaie dans un quart d’heure', 429);
  if (!(now - q.t < 6e4)) q = { t: now, n: 0 };
  if (q.n >= 20) fail('Trop de séances demandées d’un coup, réessaie dans une minute', 429);
  if (!(await daily(env, 'allocine', 400))) fail('Trop de demandes de séances aujourd’hui, réessaie demain', 429);
  q.n++; await save();
  let r;
  try { r = await fetch(`https://www.allocine.fr/_/showtimes/theater-${id}/d-${day}/p-${n}/`, { headers: { 'user-agent': 'ecam-perso/1.0', accept: 'application/json' }, signal: AbortSignal.timeout(12000) }); } catch { fail('AlloCiné ne répond pas'); }
  if (r.status === 403 || r.status === 429) { q.pause = now + 9e5; await save(); fail('AlloCiné demande une pause, réessaie dans un quart d’heure', 429); }
  if (r.status === 404) fail('Cinéma introuvable', 404);
  if (!r.ok) fail('AlloCiné a répondu avec l’erreur ' + r.status);
  try { return await r.json(); } catch { fail('Réponse d’AlloCiné illisible'); }
}
// error:true sans résultat n'est pas une panne : c'est une journée sans séance, et nextDate donne la suivante
export async function programme(env, daily, id, day) {
  const films = new Map(), out = { partial: false, next: null };
  for (let n = 1, total = 1; n <= total; n++) {
    if (n > 5) { out.partial = true; break; }
    if (n > 1 && env.CINE_MOCK !== '1') await new Promise((ok) => setTimeout(ok, 1000));
    let j;
    try { j = await page(env, daily, id, day, n); } catch (e) { if (n === 1) throw e; out.partial = true; break; }
    if (!Array.isArray(j?.results)) fail('Le format d’AlloCiné a changé');
    if (n === 1) { out.next = /^\d{4}-\d{2}-\d{2}/.exec(j.nextDate || '')?.[0] || null; total = j.pagination?.totalPages || 1; }
    for (const x of j.results) { const f = lireFilm(x); if (f) { const o = films.get(f.movie); if (o) o.seances.push(...f.seances.filter((s) => !o.seances.some((y) => y.id === s.id))); else films.set(f.movie, f); } }
  }
  return { ...out, films: [...films.values()] };
}
