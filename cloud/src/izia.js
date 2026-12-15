// Offres d'alternance iziA (ecam-lasalle.izia.fr) : toutes les 20 min, lit les offres du compte, note leur proximité
// avec le profil (Bachelor CSIU : cyber industrielle, réseaux, automatisme ; Lyon / Bourg-en-Bresse ; sept. 2027),
// met les plus proches en favoris sur iziA et prévient. Mêmes appels que le site, une session réutilisée, peu de requêtes.
import { seal, unseal } from './ecam.js';

const API = 'https://api.izia-numia.com/api';
const SITE = 'https://ecam-lasalle.izia.fr';
export const IZIA = { page: 50, favPerRun: 12, favMin: 5, keep: 120, seenMax: 4000, levels: { large: 35, normal: 45, strict: 60 }, fav: 60, floor: 20 };

// ---------- Note de proximité (pur, testé par test/izia.test.mjs) ----------
const flat = (s) => String(s ?? '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[’']/g, ' ').replace(/\s+/g, ' ');
// [étiquette, motif, points dans le titre, points dans la description]
const DOMAINS = [
  ['Cyber industrielle', /cyber[^.]{0,50}\b(industriel\w*|ot|ics|scada|automatismes?)\b|securite (des )?(systemes|reseaux|automatismes)[^.]{0,20}industriel|\b(ot|ics|scada)\b[^.]{0,30}cyber|iec ?62443/, 52, 26],
  ['Cybersécurité', /cyber ?-?securite|cybersecurity|\bcyber\b|securite (informatique|des reseaux|des systemes|des si\b|du si\b|operationnelle)|reseaux? et securite|systemes? et securite|\b(soc|rssi|pentest\w*|siem|iso ?27001)\b|vulnerabilites/, 42, 16],
  ['Systèmes industriels', /\b(scada|grafcet|profinet|modbus|gtb|gtc)\b|automaticien|automatisme|automates? |informatique industrielle|controle[- ]commande|supervision industrielle|reseaux industriels|smart ?(city|grid)|electricite industrielle|instrumentation/, 36, 12],
  ['Réseaux et systèmes', /(technicien|administrateur|ingenieur|analyste|charge|alternante?)\w*[^.]{0,40}\breseaux?\b|systemes?,? (et|&|\/) ?reseaux?|reseaux?,? (et|&|\/) ?(systemes?|telecoms?)|reseaux? (informatiques?|telecoms?|ip)|administrat\w+ (des? )?systemes?|firewall|pare-feu|infrastructures? (it|informatiques?|systemes?|reseaux?)|telecommunications?/, 30, 9],
  ['Informatique', /technicien\w* (support |de maintenance )?(informatique|helpdesk|it\b)|support (informatique|it\b)|helpdesk|devops|\bcloud\b|maintenance informatique/, 22, 5],
];
const NOT_NET = /reseaux? (de vente|commercial|d agences?|de distribution|de magasins?|humides?|secs?|d eau|sociaux|de chaleur)/g;
const OFF = /\b(commercial\w*|vendeu\w+|vente|marketing|comptab\w+|paie|juridique|juriste|ressources humaines|recrut\w+|communication|community|macon\w*|cuisin\w+|serveu[rs]e?|assistante? de direction|achats?|acheteu\w+|esthetic\w+|immobilier|coiff\w+|boulang\w+)\b/;
const TARGETS = /\b(vinci|actemium|citeos|axians|enedis|edf|rte|framatome|savencia|orano|airbus|schneider|siemens|thales|stormshield)\b/;
const LYON = /\b(lyon|villeurbanne|venissieux|saint-priest|st priest|bron|ecully|vaulx|limonest|dardilly|champagne-au|decines|meyzieu|genas|givors|villefranche|oullins|tassin|caluire|corbas|chassieu|limonest)\b/;
const BOURG = /\bbourg[- ]en[- ]bresse\b/;

/** Offre brute iziA → champs utiles */
export function readOffer(o) {
  const c = o.company || {}, a = c.principalCompanyAddress?.id ? c.principalCompanyAddress : o.address || c.principalCompanyAddress || {};
  const link = Array.isArray(o.linksToBeneficiary) ? o.linksToBeneficiary[0] : null;
  const addr = typeof a === 'string' ? { cityLabel: a } : a;
  return {
    id: o.id, title: String(o.offer || o.jobTitle || '').trim(), company: String(c.commercialName || o.companyName || o.CAS_CompanyName || '').trim(),
    city: String(addr.cityLabel || addr.city?.name || (typeof addr.city === 'string' ? addr.city : '') || '').trim(), cp: String(addr.cp || addr.postalCode || '').trim(),
    text: String(o.description || ''), stage: !!o.isInternship, date: String(o.dateCreate || ''), url: /^https?:\/\//.test(o.offerLink || '') ? o.offerLink : '',
    fav: !!link?.isFavorite, applied: !!link?.companyApplication, hidden: !!link?.dateHidden,
  };
}

/** Note 0–100 et raisons lisibles */
export function scoreOffer(o) {
  const t = flat(o.title).replace(NOT_NET, ' '), d = flat(o.text).replace(NOT_NET, ' ');
  const hits = DOMAINS.map(([tag, re, a, b]) => ({ tag, n: re.test(t) ? a : re.test(d) ? b : 0 })).filter((x) => x.n).sort((a, b) => b.n - a.n);
  if (!hits.length) return { score: 0, tags: [], zone: '' };
  const inTitle = DOMAINS.some(([, re]) => re.test(t));
  let s = hits[0].n + hits.slice(1).reduce((n, x) => n + x.n * 0.25, 0);
  if (OFF.test(t)) s -= inTitle ? 15 : 45;
  // Lieu : préférence forte, pas une exclusion
  const place = flat(`${o.city} ${o.title}`);
  let zone = '';
  if (o.cp.startsWith('69') || LYON.test(place)) zone = 'Lyon';
  else if (BOURG.test(place) || /^010/.test(o.cp)) zone = 'Bourg-en-Bresse';
  if (zone) s += 25;
  else if (/^(01|38|42|71|73|74)/.test(o.cp)) s += 8;
  else if (o.cp || o.city) s -= 10;
  if (o.stage) s -= 15; // il cherche une alternance
  // Niveau : bachelor (Bac+2/+3). Réservé aux Bac+5 : possible en spontané, donc seulement moins bien classé
  const all = `${t} ${d}`;
  if (/bac ?\+ ?[23]\b|bachelor|\bbut\b|\bbts\b|licence/.test(all)) s += 8;
  else if (/bac ?\+ ?[45]\b|\bmaster\b|ecole d ingenieur|diplome d ingenieur/.test(all)) s -= 12;
  if (/(septembre|rentree|ete|aout|juillet) (de )?2027/.test(all)) s += 8;
  if (TARGETS.test(flat(o.company))) s += 6;
  return { score: Math.max(0, Math.min(100, Math.round(s))), tags: hits.slice(0, 2).map((x) => x.tag), zone };
}

// ---------- Compte iziA ----------
const kvGet = async (env, k) => JSON.parse((await env.DB.prepare('SELECT value FROM kv WHERE key=?').bind(k).first())?.value || 'null');
const kvPut = (env, k, v) => env.DB.prepare('INSERT OR REPLACE INTO kv VALUES (?, ?)').bind(k, JSON.stringify(v)).run();
class Refused extends Error {}

async function call(path, body, token) {
  const res = await fetch(API + path, {
    method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(25_000),
    headers: { 'content-type': 'application/json', accept: 'application/json', origin: SITE, ...(token ? { authorization: 'Bearer ' + token } : {}) },
  });
  return { status: res.status, ok: res.ok, data: await res.json().catch(() => null) };
}

async function login(env) {
  const creds = await unseal(env, await kvGet(env, 'izia_creds'));
  const r = await call('/Auth/login', { email: creds.email, password: creds.password });
  if (r.ok && r.data?.token) { await kvPut(env, 'izia_token', await seal(env, { token: r.data.token, refresh: r.data.refresh_token })); return r.data.token; }
  if (r.status >= 400 && r.status < 500 && r.status !== 429 && r.status !== 408) throw new Refused('Identifiants iziA refusés');
  throw new Error(`iziA ne répond pas (${r.status})`);
}

// Session réutilisée : jeton gardé (chiffré), renouvelé, et reconnexion seulement s'il a expiré
async function session(env) {
  const row = await kvGet(env, 'izia_token');
  let cur = row ? await unseal(env, row).catch(() => null) : null;
  let token = cur?.token || (await login(env));
  return async (path, body) => {
    let r = await call(path, body, token);
    if (r.status === 401) {
      const n = cur?.refresh ? await call('/Auth/refreshToken', { refreshToken: cur.refresh }, token).catch(() => null) : null;
      cur = null;
      if (n?.ok && n.data?.token) { token = n.data.token; await kvPut(env, 'izia_token', await seal(env, { token, refresh: n.data.refresh_token })); }
      else token = await login(env);
      r = await call(path, body, token);
    }
    if (!r.ok) throw new Error(`iziA : erreur ${r.status}`);
    return r.data;
  };
}

const listOf = (d) => (Array.isArray(d?.companyApplicationSuggestion) ? d.companyApplicationSuggestion : Array.isArray(d?.companyApplicationSuggestions) ? d.companyApplicationSuggestions : null);
const EMPTY = { offers: [], seen: [], faved: [], level: 'normal', lyon: false, back: 0 };

/** Un passage. notify(payload) envoie les notifications ; renvoie l'état enregistré. */
export async function syncIzia(env, notify, { force } = {}) {
  if (!(await kvGet(env, 'izia_creds'))) return null;
  const st = { ...EMPTY, ...(await kvGet(env, 'izia')) };
  if (st.blocked && !force) return st; // mot de passe refusé : on n'insiste pas (compte bloqué sinon)
  const now = new Date().toISOString(), raw = new Map();
  try {
    const ask = await session(env);
    const search = async (extra) => {
      const d = await ask('/CompanyApplicationSuggestion/searchForBenefWithRowCount/v2', { freeInput: '', offset: 0, limit: IZIA.page, isHidden: false, ...extra });
      const l = listOf(d);
      if (!l) throw new Error('Réponse iziA inattendue (le site a peut-être changé)');
      for (const o of l) if (o?.id != null) raw.set(o.id, o);
      st.total = Math.max(extra.isSuggested ? st.total || 0 : 0, d.rowCount || 0) || l.length;
      return l.length;
    };
    await search({ isSuggested: true });
    await search({});
    // Anciennes offres : une page de plus à chaque passage, jusqu'au bout
    if (st.back !== -1) {
      const off = st.back || IZIA.page;
      st.back = (await search({ offset: off })) < IZIA.page ? -1 : off + IZIA.page;
    }

    const seen = new Set(st.seen), first = !st.ready, min = IZIA.levels[st.level] || IZIA.levels.normal, fresh = [];
    const known = new Map(st.offers.map((o) => [o.id, o]));
    for (const [id, o] of raw) {
      const r = readOffer(o), n = scoreOffer(r);
      if (r.hidden) { known.delete(id); seen.add(id); continue; }
      if (n.score >= IZIA.floor) {
        const { text, hidden, ...keep } = r;
        known.set(id, { ...known.get(id), ...keep, ...n, found: known.get(id)?.found || now });
        if (!seen.has(id) && n.score >= min && (!st.lyon || n.zone) && !r.applied) fresh.push(known.get(id));
      }
      seen.add(id);
    }

    // Favoris : toutes les très proches ; au moins les meilleures s'il y en a peu. Retirée à la main sur iziA → on n'y retouche pas
    const faved = new Set(st.faved), ranked = [...known.values()].sort((a, b) => b.score - a.score || b.date.localeCompare(a.date));
    for (const o of ranked) if (o.fav) faved.add(o.id);
    let done = 0;
    for (const o of ranked) {
      if (done >= IZIA.favPerRun) break;
      if (faved.has(o.id) || o.applied || !raw.has(o.id) || (o.score < IZIA.fav && faved.size >= IZIA.favMin)) continue;
      const src = raw.get(o.id), link = src.linksToBeneficiary?.[0];
      try { await ask('/CompanyApplicationSuggestionBeneficiary/UpdateFavorite', { ...link, isFavorite: true, companyApplicationSuggestion: src }); }
      catch (e) { st.favError = e.message; break; }
      delete st.favError; o.fav = true; faved.add(o.id); done++;
    }

    Object.assign(st, { offers: ranked.filter((o) => Date.now() - Date.parse(o.found) < 90 * 864e5).slice(0, IZIA.keep), seen: [...seen].slice(-IZIA.seenMax), faved: [...faved].slice(-1000), ready: true, last: now });
    delete st.error; delete st.blocked;
    fresh.sort((a, b) => b.score - a.score);
    if (fresh.length) {
      const line = (o) => [o.title, o.company, o.city].filter(Boolean).join(' · ');
      const note = first || fresh.length > 3
        ? { title: `${fresh.length} offres proches de ton profil`, body: fresh.slice(0, 3).map(line).join('\n'), url: '/#offres' }
        : null;
      const notes = note ? [note] : fresh.map((o) => ({ title: `Nouvelle offre · ${o.tags[0]}`, body: line(o), url: '/#offres/' + o.id }));
      // File pour l'app iPhone (vérification en arrière-plan) ; vidée au bout de 3 jours
      st.queue = [...(st.queue || []).filter((x) => x.at > new Date(Date.now() - 3 * 864e5).toISOString()), ...notes.map((n, i) => ({ ...n, at: now, id: now + '-' + i }))].slice(-30);
      await kvPut(env, 'izia', st); // enregistré avant l'envoi : jamais deux fois la même alerte
      // Déjà reçue sur l'iPhone par notification web : l'app Jarvis ne la répète pas
      for (const [i, n] of notes.entries()) {
        const sent = await notify(n);
        if ((sent || []).some((r) => /push\.apple\.com$/.test(r.to) && r.status >= 200 && r.status < 300)) st.queue[st.queue.length - notes.length + i].pushed = true;
      }
    }
  } catch (e) {
    st.error = e.message; st.failed = now;
    if (e instanceof Refused) { if (!st.blocked) await notify({ title: 'Offres iziA : connexion refusée', body: 'Vérifie ton identifiant et ton mot de passe dans Jarvis › Offres.', url: '/#offres' }); st.blocked = true; }
  }
  await kvPut(env, 'izia', st);
  return st;
}

const view = (st, creds) => ({ connected: !!creds, ...(st ? { offers: st.offers, level: st.level, lyon: st.lyon, last: st.last, error: st.error, favError: st.favError, total: st.total, scanning: st.back !== -1 } : {}) });

export async function handleIzia(p, m, req, env, json, notify) {
  if (p === '/izia' && m === 'GET') return json(view(await kvGet(env, 'izia'), await kvGet(env, 'izia_creds')));
  if (p === '/izia/creds' && m === 'POST') {
    const { email, password } = await req.json();
    if (!email || !password) return json({ error: 'E-mail et mot de passe requis' }, 400);
    await env.DB.prepare("DELETE FROM kv WHERE key='izia_token'").run();
    await kvPut(env, 'izia_creds', await seal(env, { email: String(email).trim(), password: String(password) }));
    const st = await syncIzia(env, notify, { force: true });
    if (st.blocked) { await env.DB.prepare("DELETE FROM kv WHERE key IN ('izia_creds', 'izia_token')").run(); return json({ error: st.error }, 400); }
    return json(view(st, true));
  }
  if (p === '/izia/creds' && m === 'DELETE') { await env.DB.prepare("DELETE FROM kv WHERE key IN ('izia_creds', 'izia_token', 'izia')").run(); return json({ ok: true }); }
  if (p === '/izia/sync' && m === 'POST') return json(view(await syncIzia(env, notify), await kvGet(env, 'izia_creds')));
  if (p === '/izia/settings' && m === 'POST') {
    const b = await req.json(), st = { ...EMPTY, ...(await kvGet(env, 'izia')) };
    if (IZIA.levels[b.level]) st.level = b.level;
    if (typeof b.lyon === 'boolean') st.lyon = b.lyon;
    await kvPut(env, 'izia', st);
    return json(view(st, await kvGet(env, 'izia_creds')));
  }
  return null;
}

/** Alertes récentes pour l'app iPhone (lien secret, lu en arrière-plan) */
export async function iziaQueue(env) { return ((await kvGet(env, 'izia'))?.queue || []).filter((x) => !x.pushed).map(({ id, title, body, url }) => ({ id, title, body, url })); }
