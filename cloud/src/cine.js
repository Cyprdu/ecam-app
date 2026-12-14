// Cinéma : films (TMDB, secret TMDB_KEY), favoris, séances (AlloCiné, sans clé)
import { memeFilm, netTitre, fraicheur } from './cine-liens.js';
import { mockTmdb } from './cine-mock.js';
import { programme, cinemas, unCinema, ID_CINE } from './allocine.js';

const fmt = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
export const toParis = (ms) => fmt.format(new Date(ms)).replace(' ', 'T');
const asUtc = (local) => Date.parse(local.slice(0, 16) + ':00Z');
const offset = (ms) => asUtc(toParis(ms)) - Math.floor(ms / 6e4) * 6e4;
// Heure de Paris → instant. Heure doublée (fin octobre) : la première ; heure sautée (fin mars) : décalée d'une heure.
export function parisToMs(local) {
  const g = asUtc(local);
  for (const o of [72e5, 36e5]) if (offset(g - o) === o) return g - o;
  return g - 36e5;
}
const shift = (d, n) => new Date(Date.parse(d + 'T00:00Z') + n * 864e5).toISOString().slice(0, 10);

// La journée de cinéma finit à 3 h : 0 h 01 le 13 appartient au 12
export const cineDay = (local) => (local.slice(11, 13) < '03' ? shift(local.slice(0, 10), -1) : local.slice(0, 10));

/* Séance brute → séance de l'app. `mode` dit comment la source date ses séances de nuit :
   - 'absolue' : la date donnée est déjà la vraie (13 à 0 h 01) ; on ne décale rien, on la range sous le 12 ;
   - 'cinema'  : la date donnée est la journée de cinéma (12 à 0 h 01) ; la vraie date est le lendemain.
   Un instant avec fuseau (Z ou +01:00) est absolu dans tous les cas. */
export function normalizeSeance(raw, mode, runtime) {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(raw.debut || '');
  if (!m || !['absolue', 'cinema'].includes(mode)) return null;
  let ms, start;
  if (m[3]) { ms = Date.parse(raw.debut.replace(/([+-]\d{2})(\d{2})$/, '$1:$2')); start = isNaN(ms) ? '' : toParis(ms); }
  else {
    const day = mode === 'cinema' && m[2] < '03:00' ? shift(m[1], 1) : m[1];
    ms = parisToMs(day + 'T' + m[2]);
    start = day + 'T' + m[2];
  }
  if (isNaN(ms)) return null;
  const mins = Number(raw.duree || runtime) || null;
  return {
    start, end: mins ? toParis(ms + mins * 6e4) : null, day: cineDay(start), runtime: mins,
    version: raw.version || '', room: raw.salle || '', formats: raw.formats || [], ...(raw.label ? { label: String(raw.label).slice(0, 120) } : {}),
    url: /^https:\/\//.test(raw.reservation || '') ? raw.reservation : null, page: /^https:\/\//.test(raw.page || '') ? raw.page : null, cinema: raw.cinema,
  };
}

const bySeance = (a, b) => a.start.localeCompare(b.start);
/* Programme d'un jour : AlloCiné range une séance de 0 h 15 sous la veille en donnant sa vraie date : mode 'absolue'.
   Quelques cinémas la rangent sous son propre jour : elle y reste, avec une mention de la nuit concernée. */
export function parJour(films, day) {
  return films.map(({ seances, ...f }) => ({
    ...f, key: 'm' + f.movie, id: null, poster: null,
    seances: seances.map((x) => {
      const s = normalizeSeance(x, 'absolue', f.runtime);
      if (!s || (s.day !== day && s.start.slice(0, 10) !== day)) return null;
      delete s.cinema; delete s.page;
      if (s.day < day) s.label = `Nuit du ${+s.day.slice(8)} au ${+day.slice(8)}`;
      return s;
    }).filter(Boolean).sort(bySeance),
  })).filter((f) => f.seances.length).sort((a, b) => b.seances.length - a.seances.length || a.title.localeCompare(b.title));
}
// Film AlloCiné → fiche TMDB : même titre (français ou original), sortie à un an près
export function choisir(f, list) {
  const gap = (m) => Math.min(...f.years.map((y) => Math.abs(y - +(m.release_date || '').slice(0, 4))));
  const ok = list.filter((m) => [f.title, f.original].some((t) => t && memeFilm({ id: m.id, title: m.title, original: m.original_title }, { title: t, tmdbId: null }) === true) && (!f.years.length || !m.release_date || gap(m) <= 1));
  return ok.sort((a, b) => (f.year ? Math.abs(f.year - (a.release_date || '').slice(0, 4)) - Math.abs(f.year - (b.release_date || '').slice(0, 4)) : 0) || (b.popularity || 0) - (a.popularity || 0))[0] || null;
}
// Liens gardés un mois (une semaine sans résultat) ; douze recherches au plus par demande, la suite au passage suivant
async function relier(env, daily, films) {
  if (!(env.TMDB_KEY || env.CINE_MOCK === '1')) return false;
  const row = await env.DB.prepare('SELECT value FROM kv WHERE key=?').bind('cinefilms').first(), map = row ? JSON.parse(row.value) : {}, now = Date.now();
  let left = 12, pending = false, dirty = false;
  for (const f of films) {
    let l = map[f.movie];
    if (!l || now - l.t > (l.id ? 30 : 7) * 864e5) {
      if (left < 2) pending = true;
      else try {
        let ok = null;
        for (const t of new Set([netTitre(f.title) || f.title, f.original].filter(Boolean))) {
          left--;
          ok = choisir(f, (await tmdb(env, daily, '/search/movie', { query: t, include_adult: 'false' })).results.slice(0, 20));
          if (ok) break;
        }
        l = map[f.movie] = { t: now, id: ok?.id || null, p: poster(ok?.poster_path), y: (ok?.release_date || '').slice(0, 4), n: ok?.title || '' }; dirty = true;
      } catch { /* un film non relié reste affiché avec ses séances */ }
    }
    if (l?.id) Object.assign(f, { id: l.id, key: 't' + l.id, poster: l.p, year: l.y || f.year, title: l.n || f.title });
  }
  if (dirty) {
    for (const k in map) if (now - map[k].t > 60 * 864e5) delete map[k];
    await env.DB.prepare('INSERT OR REPLACE INTO kv VALUES (?,?)').bind('cinefilms', JSON.stringify(map)).run();
  }
  return pending;
}
export const cineConfig = (env) => ({ tmdb: !!env.TMDB_KEY || env.CINE_MOCK === '1', seances: true });

const fail = (m, status = 502) => { throw Object.assign(new Error(m), { status }); };
// Réponses gardées en base : peu de requêtes, quotas gratuits respectés
async function cached(env, key, seconds, fn, fresh = false) {
  const k = 'cinecache:' + key, hit = await env.DB.prepare('SELECT value FROM kv WHERE key=?').bind(k).first();
  const old = hit && JSON.parse(hit.value);
  if (old && old.exp > Date.now() && !(fresh && Date.now() - (old.data.at || 0) > 18e5)) return old.data;
  let data;
  // Service indisponible ou en pause : mieux vaut les horaires déjà connus que rien
  try { data = await fn(); } catch (e) { if (old) return Array.isArray(old.data) ? old.data : { ...old.data, stale: true }; throw e; }
  // Une lecture incomplète n'est gardée que dix minutes
  const ttl = data.partial ? 600 : typeof seconds === 'function' ? seconds(data) : seconds;
  await env.DB.prepare('INSERT OR REPLACE INTO kv VALUES (?,?)').bind(k, JSON.stringify({ exp: Date.now() + ttl * 1000, data })).run();
  return data;
}
export const purgeCine = (env) => env.DB.prepare("DELETE FROM kv WHERE key LIKE 'cinecache:%' AND json_extract(value, '$.exp') < ?").bind(Date.now() - 2 * 864e5).run();

async function tmdb(env, daily, path, params = {}) {
  if (env.CINE_MOCK === '1') return mockTmdb(path, params);
  if (!env.TMDB_KEY) fail('La clé TMDB n’est pas encore enregistrée', 503);
  if (!(await daily(env, 'tmdb', 800))) fail('Trop de recherches aujourd’hui, réessaie demain', 429);
  const u = new URL('https://api.themoviedb.org/3' + path), key = env.TMDB_KEY.trim(), v4 = key.startsWith('eyJ');
  for (const [k, v] of Object.entries({ language: 'fr-FR', region: 'FR', ...params, ...(v4 ? {} : { api_key: key }) })) u.searchParams.set(k, v);
  let r;
  try { r = await fetch(u, { headers: v4 ? { authorization: 'Bearer ' + key } : {}, signal: AbortSignal.timeout(10000) }); } catch { fail('TMDB ne répond pas'); } // le message d'origine contiendrait la clé
  if (r.status === 401) fail('Clé TMDB refusée', 503);
  if (r.status === 404) fail('Film introuvable', 404);
  if (!r.ok) fail('TMDB a répondu avec l’erreur ' + r.status);
  return r.json();
}
const poster = (p) => (/^\/[\w.-]+$/.test(p || '') ? p : null);
const brief = (f) => ({ id: f.id, title: f.title, year: (f.release_date || '').slice(0, 4), release: f.release_date || '', poster: poster(f.poster_path), back: poster(f.backdrop_path) });
const full = (f) => {
  const v = (f.videos?.results || []).filter((x) => x.site === 'YouTube' && /^[\w-]{6,20}$/.test(x.key || ''));
  return {
    ...brief(f), original: f.original_title !== f.title ? f.original_title : '', runtime: f.runtime || null, overview: f.overview || '', tagline: f.tagline || '', note: f.vote_count > 20 ? Math.round(f.vote_average * 10) / 10 : null,
    genres: (f.genres || []).map((g) => g.name), director: (f.credits?.crew || []).filter((c) => c.job === 'Director').map((c) => c.name).join(', '),
    cast: (f.credits?.cast || []).slice(0, 12).map((c) => ({ name: c.name, role: c.character || '', photo: poster(c.profile_path) })), trailer: v.filter((x) => ['Trailer', 'Teaser'].includes(x.type)).sort((a, b) => (b.iso_639_1 === 'fr') - (a.iso_639_1 === 'fr') || (b.type === 'Trailer') - (a.type === 'Trailer') || !!b.official - !!a.official || (b.published_at || '').localeCompare(a.published_at || ''))[0]?.key || null,
  };
};
// Les plus récents d'abord (sans date : à la fin) ; les fiches sans affiche passent après toutes les autres
export const parDate = (l) => [...new Map(l.map((f) => [f.id, f])).values()].sort((a, b) => !!b.poster_path - !!a.poster_path || (b.release_date || '').localeCompare(a.release_date || ''));
const two = async (env, daily, path, params) => (await Promise.all([1, 2].map((page) => tmdb(env, daily, path, { ...params, page })))).flatMap((r) => r.results);

export async function handleCine(p, m, q, req, env, json, daily) {
  const film = (id) => cached(env, 'film2:' + id, 7 * 86400, async () => full(await tmdb(env, daily, '/movie/' + id, { append_to_response: 'credits,videos', include_video_language: 'fr,en' })));
  try {
    let r;
    if (p === '/cine/recherche' && m === 'GET') {
      const s = (q.get('q') || '').trim().toLowerCase().slice(0, 80);
      if (s.length < 2) return json([]);
      return json(await cached(env, 'q2:' + s, 86400, async () => parDate(await two(env, daily, '/search/movie', { query: s, include_adult: 'false' })).slice(0, 40).map(brief)));
    }
    if (p === '/cine/affiche' && m === 'GET') return json(await cached(env, 'affiche2', 43200, async () => {
      const today = toParis(Date.now()).slice(0, 10), [now, up] = await Promise.all([tmdb(env, daily, '/movie/now_playing'), two(env, daily, '/movie/upcoming')]);
      return { now: now.results.map(brief), soon: [...new Map(up.map((f) => [f.id, f])).values()].filter((f) => f.release_date > today && f.poster_path !== undefined).sort((a, b) => a.release_date.localeCompare(b.release_date)).map(brief) };
    }));
    const today = cineDay(toParis(Date.now())), day = q.get('jour') || today, fresh = q.get('frais') === '1';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || isNaN(Date.parse(day)) || day < today || day > shift(today, 60)) return json({ error: 'date invalide' }, 400);
    if ((r = p.match(/^\/cine\/film\/(\d{1,9})$/)) && m === 'GET') return json(await film(r[1]));
    if (p === '/cine/cinemas' && m === 'GET') return json(cinemas((q.get('q') || '').slice(0, 60)));
    if (p === '/cine/cinemas' && m === 'POST') {
      const b = await req.json(), id = String(b.id || '');
      if (!/^[\w-]{1,80}$/.test(id)) return json({ error: 'cinéma invalide' }, 400);
      if (b.on) {
        const t = (x, n) => String(x || '').slice(0, n), n = (x) => (Number.isFinite(x) ? x : null);
        const c = { id, name: t(b.name, 120), address: t(b.address, 200), city: t(b.city, 80), lat: n(b.lat), lon: n(b.lon), at: t(b.at, 30) || new Date().toISOString() };
        if (!c.name) return json({ error: 'cinéma invalide' }, 400);
        await env.DB.prepare('INSERT OR REPLACE INTO kv VALUES (?,?)').bind('cinefav:' + id, JSON.stringify(c)).run();
      } else await env.DB.prepare('DELETE FROM kv WHERE key=?').bind('cinefav:' + id).run();
      return json({ ok: true });
    }
    if ((r = p.match(/^\/cine\/cinema\/([\w-]{1,80})(\/prochains)?$/)) && m === 'GET') {
      const c = ID_CINE.test(r[1]) && unCinema(r[1]);
      if (!c) return json({ error: 'Cinéma introuvable' }, 404);
      let live = false;
      const lire = (d, f) => cached(env, `allocine:${c.id}:${d}`, () => fraicheur(d, toParis(Date.now())), async () => {
        live = true;
        const x = await programme(env, daily, c.id, d);
        return { at: Date.now(), partial: x.partial, next: x.next, films: parJour(x.films, d) };
      }, f);
      if (r[2]) {
        // AlloCiné indique lui-même le prochain jour quand une journée est vide
        for (let d = shift(day, 1), i = 0; i < 4 && d; i++) {
          const x = await lire(d);
          if (x.films.length) return json({ jours: [{ day: d }] });
          d = x.next > d ? x.next : null;
        }
        return json({ jours: [] });
      }
      const d = await lire(day, fresh);
      return json({ ...d, live, cinema: c, pending: await relier(env, daily, d.films) });
    }
    if (p === '/cine/favoris' && m === 'POST') {
      const b = await req.json(), id = Number(b.id);
      if (!Number.isInteger(id) || id <= 0) return json({ error: 'film invalide' }, 400);
      if (b.on) {
        const f = { id, title: String(b.title || '').slice(0, 200), year: String(b.year || '').slice(0, 4), release: String(b.release || '').slice(0, 10), poster: poster(b.poster), back: poster(b.back), at: String(b.at || '').slice(0, 30) || new Date().toISOString() };
        if (!f.title) return json({ error: 'film invalide' }, 400);
        await env.DB.prepare('INSERT OR REPLACE INTO kv VALUES (?,?)').bind('favori:' + id, JSON.stringify(f)).run();
      } else await env.DB.prepare('DELETE FROM kv WHERE key=?').bind('favori:' + id).run();
      return json({ ok: true });
    }
  } catch (e) { if (e.status) return json({ error: e.message }, e.status); throw e; }
  return null;
}
