// Intranet ECAM : connexion CAS (sac.ecam.fr) puis lecture des notes, du solde PaperCut et du bar.
const UA = 'Mozilla/5.0 (ECAM-app)';
const enc = new TextEncoder();

// ---------- Identifiants chiffrés (AES-GCM, clé dans le secret CRED_KEY) ----------
const b64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const aesKey = (env) => crypto.subtle.importKey('raw', unb64(env.CRED_KEY), 'AES-GCM', false, ['encrypt', 'decrypt']);

export async function seal(env, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return { iv: b64(iv), data: b64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(env), enc.encode(JSON.stringify(obj)))) };
}
export const unseal = async (env, { iv, data }) => JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, await aesKey(env), unb64(data))));

export async function saveCreds(env, username, password) {
  await env.DB.prepare("INSERT OR REPLACE INTO kv VALUES ('creds', ?)").bind(JSON.stringify(await seal(env, { username, password }))).run();
}

async function loadCreds(env) {
  const row = await env.DB.prepare("SELECT value FROM kv WHERE key='creds'").first();
  if (!row) return null;
  return unseal(env, JSON.parse(row.value));
}

// ---------- Navigation avec cookies (un pot par site) ----------
function browser() {
  const jars = new Map();
  async function req(url, opts = {}) {
    const host = new URL(url).host;
    const jar = jars.get(host) || new Map();
    jars.set(host, jar);
    const res = await fetch(url, { ...opts, redirect: 'manual', headers: { 'user-agent': UA, cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), ...opts.headers } });
    for (const c of res.headers.getSetCookie()) {
      const kv = c.split(';')[0], i = kv.indexOf('=');
      jar.set(kv.slice(0, i).trim(), kv.slice(i + 1));
    }
    return res;
  }
  // Suit les redirections ; renvoie la page finale et son adresse
  return async function go(url, opts) {
    let res = await req(url, opts);
    for (let n = 0; res.status >= 300 && res.status < 400 && n < 12; n++) {
      url = new URL(res.headers.get('location'), url).href;
      res = await req(url);
    }
    return { url, html: await res.text(), status: res.status };
  };
}

// Ouvre une page protégée ; se connecte au CAS si besoin (une seule fois par navigateur).
async function open(go, url, creds) {
  let page = await go(url);
  if (new URL(page.url).host === 'sac.ecam.fr') {
    const execution = page.html.match(/name="execution"\s+value="([^"]+)"/)?.[1];
    if (!execution) throw new Error('Page de connexion ECAM inattendue');
    page = await go(page.url, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ username: creds.username, password: creds.password, execution, _eventId: 'submit', geolocation: '' }),
    });
    if (new URL(page.url).host === 'sac.ecam.fr') throw new Error('Identifiants ECAM refusés');
  }
  return page.html;
}

// ---------- Lecture des pages ----------
const text = (h) => h.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/[ \t]+/g, ' ');
const cells = (row) => [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => text(m[1]).trim());

export function parseNotes(html) {
  const notes = [];
  for (const [row] of html.matchAll(/<tr[^>]*>[\s\S]*?<\/tr>/gi)) {
    const c = cells(row);
    if (c.length !== 6 || !/\/\d+/.test(c[0])) continue;
    const [grade, label, weight, average, teacher, date] = c;
    const parts = label.split(' - ');
    notes.push({ grade, subject: parts[1] || label, exam: parts.slice(2).join(' - '), label, weight, average, teacher, date: date.split('/').reverse().join('-') });
  }
  return notes;
}

export const parsePapercut = (html) => text(html).match(/Solde\s*:\s*(-?[\d.,]+)\s*€/)?.[1]?.replace(',', '.') ?? null;

export function parseBar(html) {
  // La page aligne des paires <p>libellé</p><p>valeur</p>
  const ps = [...html.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)].map((m) => text(m[1]).trim());
  const after = (label) => { const i = ps.findIndex((p) => p.startsWith(label)); return i >= 0 ? ps[i + 1] ?? null : null; };
  const history = [];
  for (const [row] of html.matchAll(/<tr[^>]*>[\s\S]*?<\/tr>/gi)) {
    const c = cells(row);
    if (c.length === 3 && /^\d{4}-\d{2}-\d{2}/.test(c[0])) history.push({ date: c[0], item: c[1], price: c[2] });
  }
  return { balance: after('Solde')?.match(/-?[\d.,]+/)?.[0] ?? null, favorite: after('Boisson préférée'), history: history.slice(0, 10) };
}

// ---------- Synchronisation ----------
export async function syncEcam(env, notify) {
  const creds = await loadCreds(env);
  if (!creds) return { error: 'Identifiants ECAM non renseignés' };
  const go = browser();
  const snap = { at: new Date().toISOString() };
  try {
    snap.notes = parseNotes(await open(go, 'https://espace.ecam.fr/group/education/notes', creds));
    snap.papercut = parsePapercut(await open(go, 'https://espace.ecam.fr/group/tools/accueil', creds));
    snap.bar = parseBar(await open(go, 'https://bar.ecam.fr/', creds));
  } catch (e) {
    snap.error = String(e.message || e);
  }
  const prevRow = await env.DB.prepare("SELECT value FROM kv WHERE key='ecam'").first();
  const prev = prevRow ? JSON.parse(prevRow.value) : null;
  const merged = { ...prev, ...Object.fromEntries(Object.entries(snap).filter(([, v]) => v != null)), error: snap.error || null };
  await env.DB.prepare("INSERT OR REPLACE INTO kv VALUES ('ecam', ?)").bind(JSON.stringify(merged)).run();

  // Nouvelles notes (jamais au tout premier passage)
  if (prev?.notes && snap.notes) {
    const known = new Set(prev.notes.map((n) => n.label + n.date + n.grade));
    for (const n of snap.notes.filter((n) => !known.has(n.label + n.date + n.grade)).slice(0, 5)) {
      await notify({ title: `Nouvelle note : ${n.grade}`, body: `${n.subject} — ${n.exam}${n.average ? ` · moyenne ${n.average}` : ''}`, url: '/#notes' });
    }
  }
  return merged;
}

// ---------- Notes ajoutées à la main (kv « notes_perso ») ----------
// { subject, exam, date, grade } : ajoutée tant que l'intranet n'a pas de note de la même matière à ±5 jours,
// ni la même note dans la même matière à n'importe quelle date (le prof la saisit parfois des semaines après)
// { replaces: label, grade, average? } : remplace une note non chiffrée (AJ, ABS…) tant que l'intranet ne donne pas de chiffre
// (average : moyenne de classe recalculée avec cette note ; « average » marche aussi pour une note ajoutée)
const numeric = (g) => !isNaN(parseFloat(String(g).replace(',', '.')));
const days = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;
const sameGrade = (a, b) => numeric(a) && Math.abs(parseFloat(String(a).replace(',', '.')) - parseFloat(String(b).replace(',', '.'))) < 0.005;
export function mergeManual(notes, manual) {
  const out = (notes || []).map((n) => {
    const fix = manual.find((m) => m.replaces === n.label);
    return fix && !numeric(n.grade) ? { ...n, grade: fix.grade, average: fix.average || n.average, official: n.grade, manual: true, perso: fix.id || null } : n;
  });
  for (const m of manual.filter((m) => !m.replaces)) {
    if (out.some((n) => n.subject === m.subject && !n.manual && (days(n.date, m.date) <= 5 || sameGrade(n.grade, m.grade)))) continue; // la vraie note est arrivée
    out.push({ grade: m.grade, subject: m.subject, exam: m.exam, label: `${m.subject} - ${m.exam}`, weight: m.weight || '', average: m.average || '', teacher: '', date: m.date, manual: true, perso: m.id || null });
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}
