// Vie perso : agenda personnel (messes, chorale…) et cinéma (films, séances, réservation).
// Chargé avant app.js : rien ici ne s'exécute avant que l'app soit prête (fonctions et écouteurs seulement).

// ---------- Enregistrement ----------
const persoItems = () => S.perso || [];
const persoItem = (id) => persoItems().find((x) => x.id === id);
function persoKeep() { store.set('state', JSON.stringify(S)); render(false); }
// Affiché tout de suite, envoyé ensuite (ou au retour du réseau)
async function persoSave(it) {
  S.perso = [...persoItems().filter((x) => x.id !== it.id), it];
  persoKeep();
  try { await api('/perso', { method: 'POST', json: it }); return true; } catch (e) { toast(e.message, 4000); refresh(); return false; }
}
async function persoDelete(id) {
  S.perso = persoItems().filter((x) => x.id !== id);
  persoKeep();
  try { await api('/perso/' + id, { method: 'DELETE' }); } catch (e) { toast(e.message); refresh(); }
}
// Deux touches pour ce qui ne se rattrape pas
function sureBtn(btn, label, fn) {
  btn.onclick = () => {
    if (!btn.dataset.sure) { btn.dataset.sure = 1; btn.classList.add('danger'); btn.textContent = label; haptic('selection'); return; }
    fn();
  };
}
// Copie dans le geste même du clic : l'ancienne méthode d'abord (marche sur iOS et Capacitor), sinon l'API moderne
function copyNow(text) {
  const t = document.createElement('textarea');
  t.value = text; t.readOnly = true; t.style.cssText = 'position:fixed;top:0;opacity:0;font-size:16px';
  document.body.append(t); t.select(); t.setSelectionRange(0, text.length);
  let ok = false;
  try { ok = document.execCommand('copy'); } catch {}
  t.remove();
  if (!ok) navigator.clipboard?.writeText(text).catch(() => toast('Copie impossible : recopie le code affiché', 4000));
  return ok;
}

// ---------- Agenda ----------
const PERSO_KIND = { messe: ['pray', 'Messe'], cine: ['film', 'Cinéma'], perso: ['user', 'Perso'] };
const hhmm = (t) => t.slice(11, 16);
// Tout ce qui peut chevaucher : cours (sauf absence) et événements perso, veille et lendemain compris
function persoAround(day) {
  const days = [pDay(day, -1), day, pDay(day, 1)];
  return [...S.events.filter((e) => days.includes(e.start.slice(0, 10)) && !S.courseOpts?.[e.uid]?.absent).map((e) => ({ uid: e.uid, start: e.start, end: e.end || e.start, title: e.subject })), ...days.flatMap((d) => persoDay(persoItems(), d))];
}
function persoCard(o, around) {
  if (o.cancelled) return `<div class="perso-off"><span>${esc(o.title)} de ${hhmm(o.start)} : annulé</span><button type="button" data-perso-restore="${esc(o.uid)}">Rétablir</button></div>`;
  const [ic, label] = PERSO_KIND[o.kind] || PERSO_KIND.perso, clash = persoClash(o, around), now = nowStr();
  const live = o.start <= now && now < o.end, late = o.start.slice(0, 10) !== o.day;
  return `<button type="button" class="card event perso ${o.end < now ? 'past' : ''} ${live ? 'live' : ''}" data-perso="${esc(o.uid)}">
    <div class="time"><b>${hhmm(o.start)}</b><span>${hhmm(o.end)}</span></div><div class="bar"></div>
    <div class="body"><div class="title">${esc(o.title)}</div>
      <div class="meta"><span>${icon(ic)}${label === o.title ? "" : label}</span>${live ? '<span class="live-dot">En cours</span>' : ''}${late ? `<span>dans la nuit, le ${dFmt(o.start, { weekday: 'short', day: 'numeric', month: 'short' })}</span>` : ''}${o.place ? `<span>${icon('pin')}${esc(o.place)}</span>` : ''}${o.cine?.version ? `<span>${esc(o.cine.version)}</span>` : ''}${o.ticket ? `<span>${icon('ticket')}Billet</span>` : ''}</div>
      ${clash.length ? `<div class="perso-clash">Chevauche ${clash.slice(0, 2).map((x) => esc(x.title)).join(' et ')}</div>` : ''}</div></button>`;
}
const persoAdd = (day) => `<button type="button" class="perso-add" data-perso-add="${day}">${icon('plus')}Ajouter un événement</button>`;
function dayCards(day, evs) {
  const mine = persoDay(persoItems(), day), around = mine.length ? persoAround(day) : [];
  return [...evs.map((e) => [e.start, eventCard(e)]), ...mine.map((o) => [o.start, persoCard(o, around)])].sort((a, b) => a[0].localeCompare(b[0])).map((x) => x[1]).join('');
}
const findOcc = (uid) => {
  const i = uid.lastIndexOf('@'), it = persoItem(uid.slice(0, i)), key = uid.slice(i + 1);
  return it ? [it, persoDay([it], it.ex?.[key]?.day || key).find((o) => o.uid === uid)] : [];
};
document.addEventListener('click', (e) => {
  const add = e.target.closest('[data-perso-add]'), card = e.target.closest('[data-perso]'), back = e.target.closest('[data-perso-restore]');
  if (add) { haptic('selection'); persoForm(null, null, add.dataset.persoAdd); }
  else if (back) { const [it, o] = findOcc(back.dataset.persoRestore); if (o) { persoSave(persoRestore(it, o.key)); toast('Rétabli'); } }
  else if (card) { const [it, o] = findOcc(card.dataset.perso); if (o) { haptic('selection'); it.kind === 'cine' ? cineSheet(it) : persoSheet(it, o); } }
});

const infoRow = (ic, k, v) => `<div class="row plain"><span class="lead">${icon(ic)}</span><div class="grow"><div class="s">${k}</div><div class="t" style="white-space:normal">${v}</div></div></div>`;
const dayCap = (d) => longDay(d).replace(/^./, (c) => c.toUpperCase());
function persoSheet(it, o) {
  const [ic, label] = PERSO_KIND[it.kind], clash = persoClash(o, persoAround(o.day));
  const cur = MESSES.findIndex((m) => m.place === o.place && m.start === hhmm(o.start));
  openSheet(`<div class="detail-top"><span class="chip">${icon(ic)}${label}</span><button class="icon-btn" id="p-edit" aria-label="Modifier">${icon('pencil')}</button></div>
    <h2 class="detail-title">${esc(o.title)}</h2>
    ${it.kind === 'messe' ? `<div class="section-title" style="margin-top:14px">Où aller</div><div class="seg" id="p-messe">${MESSES.map((m, i) => `<button type="button" data-m="${i}" class="${i === cur ? 'on' : ''}">${m.label}<br><small>${m.start} – ${m.end}</small></button>`).join('')}</div>
      <label class="switch"><span>Toutes les semaines</span><input type="checkbox" id="p-all"><i></i></label>
      <p class="note" id="p-scope">Le changement ne vaut que pour cette date.</p>` : ''}
    <div class="list" style="margin-top:14px">
      ${infoRow('calendar', 'Date', `${dayCap(o.start.slice(0, 10))} · ${hhmm(o.start)}–${hhmm(o.end)}`)}
      ${o.place ? infoRow('pin', 'Lieu', esc(o.place) + (o.address ? `<div class="s" style="white-space:normal">${esc(o.address)}</div>` : '')) : ''}
      ${o.note ? infoRow('text', 'Note', esc(o.note)) : ''}
      ${o.weekly ? infoRow('refresh', 'Répétition', 'Chaque semaine' + (it.ex?.[o.key] ? ' · modifié pour cette date' : '')) : ''}
      ${clash.length ? infoRow('clock', 'Chevauchement', clash.map((x) => `${esc(x.title)} (${hhmm(x.start)}–${hhmm(x.end)})`).join('<br>')) : ''}
    </div>
    <div style="margin-top:16px">
      ${it.kind === 'messe' ? '<button class="btn" id="p-save" hidden>Enregistrer</button>' : ''}
      ${o.weekly ? `${it.ex?.[o.key] ? '<button class="btn secondary" id="p-reset">Revenir à l’horaire habituel</button>' : ''}<button class="btn secondary" id="p-cancel">Annuler cette date seulement</button><button class="btn danger" id="p-stop">Arrêter à partir de cette date</button>` : `<button class="btn danger" id="p-del">${icon('trash')}Supprimer</button>`}
    </div>`, (sh) => {
    let pick = cur;
    const all = $('#p-all', sh), save = $('#p-save', sh);
    const sync = () => {
      sh.querySelectorAll('#p-messe button').forEach((b) => b.classList.toggle('on', +b.dataset.m === pick));
      if (!all) return;
      $('#p-scope', sh).textContent = all.checked ? `Vaudra chaque semaine à partir du ${longDay(o.key)}.` : 'Le changement ne vaut que pour cette date.';
      save.hidden = pick < 0 || (pick === cur && !all.checked);
    };
    sh.querySelectorAll('#p-messe button').forEach((b) => (b.onclick = () => { pick = +b.dataset.m; haptic('selection'); sync(); }));
    if (all) all.onchange = sync;
    if (save) save.onclick = () => {
      const { label: _, ...m } = MESSES[pick], vals = { title: o.title, note: o.note, ...m, day: o.day };
      closeSheet(); haptic('success');
      persoSave(all.checked ? persoEditAll(it, o.key, vals) : persoEditOne(it, o.key, vals));
      toast(`${MESSES[pick].label}, ${m.start}${all.checked ? ', toutes les semaines' : ''}`);
    };
    $('#p-edit', sh).onclick = () => persoForm(it, o);
    $('#p-reset', sh)?.addEventListener('click', () => { closeSheet(); persoSave(persoRestore(it, o.key)); toast('Horaire habituel rétabli'); });
    $('#p-cancel', sh)?.addEventListener('click', () => { closeSheet(); persoSave(persoCancel(it, o.key)); toast('Annulé pour cette date'); });
    if ($('#p-stop', sh)) sureBtn($('#p-stop', sh), 'Confirmer : arrêter cette série', () => { const n = persoStop(it, o.key); closeSheet(); n ? persoSave(n) : persoDelete(it.id); toast('Série arrêtée'); });
    if ($('#p-del', sh)) sureBtn($('#p-del', sh), 'Confirmer la suppression', () => { closeSheet(); persoDelete(it.id); toast('Supprimé'); });
  });
}

function persoForm(it, o, day) {
  const v = o || { title: '', place: '', address: '', note: '', start: day + 'T18:00', end: day + 'T19:00' };
  openSheet(`<h2>${it ? 'Modifier' : 'Nouvel événement'}</h2>
    <label class="field"><span>Intitulé</span><input id="f-title" maxlength="100" value="${esc(v.title)}"></label>
    <label class="field"><span>Date</span><input id="f-day" type="date" value="${v.start.slice(0, 10)}"></label>
    <div style="display:flex;gap:10px"><label class="field" style="flex:1"><span>Début</span><input id="f-start" type="time" value="${hhmm(v.start)}"></label><label class="field" style="flex:1"><span>Fin</span><input id="f-end" type="time" value="${hhmm(v.end)}"></label></div>
    <label class="field"><span>Lieu</span><input id="f-place" maxlength="100" value="${esc(v.place || '')}"></label>
    <label class="field"><span>Adresse</span><input id="f-address" maxlength="160" value="${esc(v.address || '')}"></label>
    <label class="field"><span>Note</span><textarea id="f-note" rows="2" maxlength="500">${esc(v.note || '')}</textarea></label>
    ${o?.weekly || !it ? `<label class="switch"><span>${o?.weekly ? 'Toutes les semaines à partir de cette date' : 'Chaque semaine'}</span><input type="checkbox" id="f-week"><i></i></label>` : ''}
    <button class="btn" id="f-save">${it ? 'Enregistrer' : 'Ajouter'}</button>`, (sh) => {
    $('#f-save', sh).onclick = () => {
      const g = (id) => $('#f-' + id, sh).value.trim(), week = $('#f-week', sh)?.checked;
      const vals = { title: g('title'), place: g('place'), address: g('address'), note: g('note'), start: g('start'), end: g('end') }, d = g('day');
      if (!vals.title) return toast('Ajoute un intitulé');
      if (!d || !vals.start || !vals.end) return toast('Choisis la date et les heures');
      if (vals.start === vals.end) return toast('La fin doit être différente du début');
      let n;
      if (o?.weekly) n = week ? persoEditAll(it, o.key, { ...vals, day: d }) : persoEditOne(it, o.key, { ...vals, day: d });
      else {
        const id = it?.id || 'p-' + (crypto.randomUUID?.() || Date.now().toString(36));
        n = week ? { id, kind: 'perso', weekly: true, versions: [{ from: d, weekday: pDow(d), ...vals }], ex: {} }
          : { id, kind: 'perso', ...vals, day: d, start: d + 'T' + vals.start, end: (vals.end < vals.start ? pDay(d, 1) : d) + 'T' + vals.end };
      }
      closeSheet(); haptic('success'); persoSave(n);
      toast(it ? 'Modifié' : 'Ajouté à ton agenda');
    };
  });
}

// ---------- Cinéma ----------
const CINE = { q: '', res: null, home: null, films: {}, salles: {}, err: {}, days: {}, next: {}, reg: {}, scroll: {}, lyon: null, far: null, pos: null, ver: '', mine: true, more: {} };
const LYON = { lat: 45.764, lon: 4.8357 };
const tmdbImg = (p, w) => `https://image.tmdb.org/t/p/w${w}${esc(p)}`;
const posterImg = (f, w = 342) => (f.poster ? `<img src="${tmdbImg(f.poster, w)}" alt="" loading="lazy" draggable="false">` : `<span class="no-poster">${icon('film')}</span>`);
const isFav = (id) => (S.favoris || []).some((f) => f.id === +id);
const favSalles = () => S.cinemas || [];
const isSalle = (c) => /^[A-Z]\w{3,5}$/.test(c?.id || '');
const isFavSalle = (id) => favSalles().some((c) => c.id === id);
const cineNow = () => cineDayOf(nowStr());
const plat = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/œ/g, 'oe').toLowerCase();
const onFilm = () => /^#(film|films|salle)(\/|$)/.test(location.hash);
const redraw = () => { if (onFilm()) render(false); };
const heart = (id) => `<button type="button" class="fav-btn ${isFav(id) ? 'on' : ''}" data-fav="${id}" aria-label="${isFav(id) ? 'Retirer des favoris' : 'Ajouter aux favoris'}" aria-pressed="${isFav(id)}">${icon('heart')}</button>`;
const relLabel = (d) => dFmt(d, { day: 'numeric', month: 'short', ...(d.slice(0, 4) === cineNow().slice(0, 4) ? {} : { year: 'numeric' }) });
function filmTile(f, sub, extra = '') {
  CINE.reg[f.id] = { ...CINE.reg[f.id], ...f, poster: f.poster || CINE.reg[f.id]?.poster || null };
  f = CINE.reg[f.id];
  return `<div class="film-tile"><a href="#film/${f.id}" ${extra}><span class="pic">${posterImg(f)}</span><b>${esc(f.title)}</b><small>${esc(sub ?? (f.release > cineNow() ? relLabel(f.release) : f.year))}</small></a>${heart(f.id)}</div>`;
}
const rail = (key, inner, cls = '') => `<div class="rail ${cls}" data-rail="${esc(key)}">${inner}</div>`;
const railTitle = (title, key, more = '') => `<div class="section-title cine-title"><span>${title}</span><span class="rail-tools">${more}<button type="button" class="rail-nav" data-rail-by="-1" data-for="${esc(key)}" aria-label="Précédents">${icon('chevron-left')}</button><button type="button" class="rail-nav" data-rail-by="1" data-for="${esc(key)}" aria-label="Suivants">${icon('chevron-right')}</button></span></div>`;
const railGhost = (n = 4) => rail('', Array.from({ length: n }, () => '<div class="film-tile ghost"><span class="pic"></span><b></b></div>').join(''));
const filmGrid = (list) => `<div class="films">${list.map((f) => filmTile(f)).join('')}</div>`;
const km = (a, b) => { const r = Math.PI / 180, x = (b.lon - a.lon) * r * Math.cos(((a.lat + b.lat) / 2) * r), y = (b.lat - a.lat) * r; return Math.sqrt(x * x + y * y) * 6371; };
const cineDist = (c) => (c?.lat && c?.lon ? km(CINE.pos || LYON, c) : 999);
const distLabel = (c) => { const d = cineDist(c); return d < 60 ? d.toFixed(1).replace('.', ',') + ' km' : ''; };
// Mes cinémas d'abord (dans l'ordre d'ajout), puis les plus proches
const salleRank = (c) => { const i = favSalles().findIndex((x) => x.id === c?.id); return i < 0 ? 1e4 + cineDist(c) : i; };
const bySalle = (a, b) => salleRank(a) - salleRank(b);

// ---------- Cinéma : favoris et bandeaux (communs aux trois pages) ----------
function toggleFav(id) {
  const f = CINE.reg[id] || (S.favoris || []).find((x) => x.id === +id);
  if (!f) return;
  const add = !isFav(id), x = { id: +id, title: f.title, year: f.year, release: f.release || '', poster: f.poster || null, back: f.back || null, at: new Date().toISOString() };
  S.favoris = [...(add ? [x] : []), ...(S.favoris || []).filter((y) => y.id !== +id)];
  haptic(add ? 'success' : 'light'); persoKeep();
  toast(add ? 'Ajouté à tes favoris' : 'Retiré de tes favoris');
  api('/cine/favoris', { method: 'POST', json: { ...x, on: add } }).catch((e) => { toast(e.message); refresh(); });
}
function toggleSalle(c, quiet) {
  const add = !isFavSalle(c.id), x = { id: c.id, name: c.name, address: c.address, city: c.city, lat: c.lat, lon: c.lon, at: new Date().toISOString() };
  S.cinemas = add ? [...favSalles(), x] : favSalles().filter((y) => y.id !== c.id);
  if (!quiet) { haptic(add ? 'success' : 'light'); toast(add ? 'Ajouté à tes cinémas' : 'Retiré de tes cinémas'); }
  persoKeep();
  api('/cine/cinemas', { method: 'POST', json: { ...x, on: add } }).catch((e) => { toast(e.message); refresh(); });
}
const keepRails = () => view.querySelectorAll('[data-key]').forEach((r) => { CINE.scroll[r.dataset.key] = r.scrollLeft; });
function bindRails(root = view) {
  root.querySelectorAll('[data-rail]').forEach((r) => {
    const k = location.hash + '|' + r.dataset.rail;
    r.dataset.key = k;
    if (CINE.scroll[k]) r.scrollLeft = CINE.scroll[k];
    r.onscroll = () => { CINE.scroll[k] = r.scrollLeft; };
  });
  root.querySelectorAll('[data-rail-by]').forEach((b) => (b.onclick = () => { const r = root.querySelector(`[data-rail="${CSS.escape(b.dataset.for)}"]`); r?.scrollBy({ left: b.dataset.railBy * r.clientWidth * 0.8, behavior: 'smooth' }); }));
  root.querySelectorAll('[data-fav]').forEach((b) => (b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); toggleFav(b.dataset.fav); }));
  root.querySelectorAll('[data-salle-fav]').forEach((b) => (b.onclick = (e) => { e.preventDefault(); const c = salleInfo(b.dataset.salleFav); if (c) toggleSalle(c); }));
  root.querySelectorAll('[data-seance]').forEach((b) => (b.onclick = () => { const x = CINE.slots[b.dataset.seance]; haptic('selection'); cineSheet(persoItem(seanceId(x.f.id || x.f.key, x.s)) || seanceItem(x.f, x.s)); }));
  root.querySelectorAll('[data-cine-day]').forEach((b) => (b.onclick = () => { CINE.days[location.hash] = b.dataset.cineDay; haptic('selection'); render(false); }));
  root.querySelectorAll('[data-ver]').forEach((b) => (b.onclick = () => { CINE.ver = CINE.ver === b.dataset.ver ? '' : b.dataset.ver; haptic('selection'); render(false); }));
  root.querySelectorAll('[data-mine]').forEach((b) => (b.onclick = () => { CINE.mine = b.dataset.mine === '1'; haptic('selection'); render(false); }));
  const day = root.querySelector('.film-days .on');
  if (day && !CINE.scroll[location.hash + '|days']) day.parentElement.scrollLeft = day.offsetLeft - day.parentElement.offsetLeft - 60;
}
async function loadLyon() {
  if (CINE.lyon || CINE.lyonBusy || !S.cine?.seances || CINE.err.lyon > Date.now()) return;
  CINE.lyonBusy = true;
  try {
    CINE.lyon = await api('/cine/cinemas', { timeout: 30000 });
    if (S.cinemas) for (const old of S.cinemas.filter((c) => !isSalle(c))) {
      const n = old.lat && CINE.lyon.map((c) => [km(c, old), c]).sort((a, b) => a[0] - b[0])[0];
      if (!n || n[0] > 0.15) continue;
      toggleSalle(old, true);
      if (!isFavSalle(n[1].id)) toggleSalle(n[1], true);
    }
    // Cinéma favori demandé au départ : Pathé Bellecour, une seule fois
    const b = CINE.lyon.find((c) => /path.*bellecour/i.test(plat(c.name))) || CINE.lyon.find((c) => /bellecour/i.test(c.name));
    if (b && S.cinemas && !S.cinemas.length && !store.get('cineSeed')) toggleSalle(b, true);
    if (b && S.cinemas) store.set('cineSeed', '1');
  } catch { CINE.err.lyon = Date.now() + 60000; }
  CINE.lyonBusy = false;
  redraw();
}
const salleInfo = (id) => favSalles().find((c) => c.id === id) || (CINE.lyon || []).find((c) => c.id === id) || (CINE.far || []).find((c) => c.id === id) || Object.values(CINE.salles[id] || {}).find((d) => d?.cinema)?.cinema || CINE.seen?.[id];

// ---------- Cinéma : accueil ----------
const salleRow = (c) => `<div class="salle-row"><a href="#salle/${esc(c.id)}"><span class="salle-ic">${icon('film')}</span><span class="grow"><b>${esc(c.name)}</b><small>${esc([distLabel(c), c.address].filter(Boolean).join(' · '))}</small></span></a><button type="button" class="fav-inline ${isFavSalle(c.id) ? 'on' : ''}" data-salle-fav="${esc(c.id)}" aria-label="${isFavSalle(c.id) ? 'Retirer de mes cinémas' : 'Ajouter à mes cinémas'}">${icon('heart')}</button></div>`;
function searchHtml() {
  const q = plat(CINE.q), words = q.split(/[\s-]+/).filter(Boolean);
  const all = [...new Map([...favSalles(), ...(CINE.lyon || [])].map((c) => [c.id, c])).values()];
  const near = all.filter((c) => { const t = plat(c.name + ' ' + c.address); return words.every((w) => t.includes(w)); }).sort(bySalle);
  const far = (CINE.farQ === CINE.q && CINE.far ? CINE.far.filter((c) => !near.some((x) => x.id === c.id)) : []).sort((a, b) => cineDist(a) - cineDist(b));
  const films = !S.cine?.tmdb ? '<p class="note">La recherche de films sera disponible dès que la clé TMDB sera enregistrée.</p>' : CINE.err.q ? `<p class="note">${esc(CINE.err.q)}</p>` : !CINE.res ? railGhost() : CINE.res.length ? filmGrid(CINE.res) : '<p class="note">Aucun film trouvé.</p>';
  const list = [...near.slice(0, 6), ...far.slice(0, 12)];
  return `${list.length || S.cine?.seances ? `<div class="section-title">Cinémas</div>${list.length ? `<div class="list salles">${list.map(salleRow).join('')}</div>` : `<p class="note">${CINE.lyon ? 'Aucun cinéma de Lyon ne correspond.' : 'Chargement des cinémas…'}</p>`}
    ${S.cine?.seances && CINE.farQ !== CINE.q ? `<button type="button" class="perso-add" id="cine-far">${icon('globe')}Chercher ce cinéma dans toute la France</button>` : CINE.farBusy ? '<p class="note">Recherche…</p>' : CINE.err.far ? `<p class="note">${esc(CINE.err.far)}</p>` : CINE.far && !far.length ? '<p class="note">Aucun autre cinéma à ce nom.</p>' : ''}` : ''}
    <div class="section-title">Films${CINE.res?.length ? '<small>du plus récent au plus ancien</small>' : ''}</div>${films}`;
}
function salleRail() {
  if (!S.cine?.seances || !mySalles().length) return '';
  const c = mySalles().find((x) => x.id === CINE.salle) || mySalles()[0], p = salleNow(c.id), d = p.day, data = p.data;
  const tabs = mySalles().length > 1 ? rail('salles', mySalles().map((x) => `<button type="button" class="pill ${x.id === c.id ? 'on' : ''}" data-salle-tab="${esc(x.id)}">${esc(x.name)}</button>`).join(''), 'pills') : '';
  const films = (data?.films || []).filter((f) => f.seances.some((s) => s.start > nowStr()));
  const label = d === cineNow() ? 'Aujourd’hui' : 'Demain';
  const body = data?.error ? `<p class="note">${esc(data.error)}</p>` : !data?.films ? railGhost() : films.length ? rail('salle-' + c.id, films.map((f) => {
    const s = f.seances.filter((x) => x.start > nowStr()), hours = [...new Set(s.map((x) => hhmm(x.start)))], sub = hours.slice(0, 2).join(' · ') + (hours.length > 2 ? ' · +' + (hours.length - 2) : '');
    return f.id ? filmTile({ id: f.id, title: f.title, year: f.year, release: CINE.reg[f.id]?.release || '', poster: f.poster }, sub, `data-go-day="${d}"`) : `<div class="film-tile"><a href="#salle/${esc(c.id)}"><span class="pic">${posterImg(f)}</span><b>${esc(f.title)}</b><small>${esc(sub)}</small></a></div>`;
  }).join('')) : '<p class="note">Aucune séance à venir aujourd’hui ni demain.</p>';
  return railTitle(`À ${esc(c.name)}`, 'salle-' + c.id, `<a class="see" href="#salle/${esc(c.id)}">Programme</a>`) + tabs + (films.length ? `<div class="rail-sub">${label}</div>` : '') + body;
}
function heroCards(list) {
  return rail('hero', list.map((f) => {
    CINE.reg[f.id] = { ...CINE.reg[f.id], ...f };
    return `<div class="hero-card"><a href="#film/${f.id}">${f.back ? `<img class="bg" src="${tmdbImg(f.back, 780)}" alt="" draggable="false">` : '<span class="bg none"></span>'}<span class="shade"></span><span class="txt">${f.poster ? `<img src="${tmdbImg(f.poster, 185)}" alt="" draggable="false">` : ''}<span><b>${esc(f.title)}</b><small>${esc(f.release ? 'Sorti le ' + relLabel(f.release) : f.year)}</small></span></span></a>${heart(f.id)}</div>`;
  }).join(''), 'heroes');
}
function homeHtml() {
  const fav = S.favoris || [], h = CINE.home, now = h?.now || [], soon = h?.soon || [];
  const seen = persoItems().filter((x) => x.kind === 'cine' && x.end >= nowStr()).sort((a, b) => a.start.localeCompare(b.start));
  return `${fav.length ? railTitle('Mes favoris', 'fav') + rail('fav', fav.map((f) => filmTile({ ...CINE.reg[f.id], ...f })).join('')) : ''}
    ${seen.length ? `<div class="section-title">Mes séances</div><div class="list">${seen.map((x) => `<button type="button" class="row" data-perso="${esc(x.id + '@' + x.day)}"><span class="lead">${icon('ticket')}</span><div class="grow"><div class="t">${esc(x.title)}</div><div class="s">${dayLabel(x.day)} ${hhmm(x.start)} · ${esc(x.place || '')}</div></div>${icon('chevron-right', 'chev')}</button>`).join('')}</div>` : ''}
    ${salleRail()}
    ${!S.cine?.tmdb ? '<p class="note">Les films s’afficheront dès que la clé TMDB sera enregistrée.</p>' : CINE.err.home ? `<p class="note">${esc(CINE.err.home)}</p>` : !h ? `<div class="section-title">À l’affiche</div>${railGhost()}` : `
      ${railTitle('À l’affiche', 'now')}${now.some((f) => f.back) ? heroCards(now.filter((f) => f.back).slice(0, 6)) : ''}${rail('now', now.map((f) => filmTile(f)).join(''))}
      ${soon.length ? railTitle('Prochainement', 'soon') + rail('soon', soon.map((f) => filmTile(f, 'Le ' + relLabel(f.release))).join('')) : ''}`}
    ${S.cine?.seances ? `<div class="section-title">Mes cinémas</div>${favSalles().length ? `<div class="list salles">${favSalles().map(salleRow).join('')}</div>` : ''}<button type="button" class="perso-add" id="cine-addsalle">${icon('plus')}Ajouter un cinéma</button>` : ''}
    ${S.tickets?.length ? `<div class="list" style="margin-top:20px"><a class="row" href="#cinema"><span class="lead">${icon('ticket')}</span><div class="grow"><div class="t">Billets Pathé</div></div>${icon('chevron-right', 'chev')}</a></div>` : ''}
    <p class="note">Ce produit utilise l’API TMDB mais n’est ni approuvé ni certifié par TMDB. Séances : AlloCiné.</p>`;
}
const filmsBody = () => (CINE.q.length >= 2 ? searchHtml() : homeHtml());
function vFilms() {
  keepRails();
  return `<a class="back" href="#ecam">${icon('chevron-left')}ECAM</a><div class="head"><div><h1>Cinéma</h1></div></div>
    <label class="field cine-search"><input id="cine-q" type="search" enterkeyhint="search" placeholder="Rechercher un film ou un cinéma" autocomplete="off" aria-label="Rechercher un film ou un cinéma" value="${esc(CINE.q)}"></label><div id="cine-res">${filmsBody()}</div>`;
}
let cineTimer, cineSeq = 0;
function bindFilms() {
  const inp = $('#cine-q'), box = $('#cine-res');
  const wire = () => {
    bindRails(box);
    const far = $('#cine-far', box);
    if (far) far.onclick = async () => {
      const q = CINE.q; Object.assign(CINE, { farQ: q, far: null, farBusy: true }); CINE.err.far = null; draw();
      try { const r = await api('/cine/cinemas?q=' + encodeURIComponent(q), { timeout: 30000 }); if (CINE.farQ === q) CINE.far = r; } catch (e) { CINE.err.far = e.message; }
      CINE.farBusy = false; draw();
    };
    const add = $('#cine-addsalle', box); if (add) add.onclick = salleSheet;
    box.querySelectorAll('[data-salle-tab]').forEach((b) => (b.onclick = () => { CINE.salle = b.dataset.salleTab; haptic('selection'); render(false); }));
    box.querySelectorAll('[data-go-day]').forEach((a) => a.addEventListener('click', () => { CINE.days[a.getAttribute('href')] = a.dataset.goDay; }));
  };
  const draw = () => { const b = $('#cine-res'); if (b !== box) return redraw(); box.innerHTML = filmsBody(); wire(); };
  wire();
  inp.oninput = () => {
    CINE.q = inp.value.trim(); CINE.res = null; CINE.err.q = null;
    clearTimeout(cineTimer); draw();
    const seq = ++cineSeq;
    if (CINE.q.length < 2 || !S.cine?.tmdb) return;
    cineTimer = setTimeout(async () => {
      try { const r = await api('/cine/recherche?q=' + encodeURIComponent(CINE.q), { timeout: 15000 }); if (seq === cineSeq) CINE.res = r; } catch (e) { if (seq === cineSeq) CINE.err.q = e.message; }
      if (seq === cineSeq && $('#cine-q')) bindFilms.draw();
    }, 450);
  };
  inp.onkeydown = (e) => { if (e.key === 'Enter') inp.blur(); };
  bindFilms.draw = draw;
  if (S.cine?.tmdb && !CINE.homeBusy && !CINE.err.home && (!CINE.home || Date.now() - CINE.home.at > 36e5)) {
    CINE.homeBusy = true;
    api('/cine/affiche', { timeout: 20000 }).then((r) => { CINE.home = { ...r, at: Date.now() }; [...r.now, ...r.soon].forEach((f) => { CINE.reg[f.id] = { ...CINE.reg[f.id], ...f }; }); }, (e) => { if (!CINE.home) CINE.err.home = e.message; setTimeout(() => { CINE.err.home = null; }, 60000); }).finally(() => { CINE.homeBusy = false; if ($('#cine-q')) bindFilms.draw(); });
  }
  loadLyon();
}
function salleSheet() {
  openSheet(`<h2 class="detail-title">Ajouter un cinéma</h2><label class="field" style="margin-top:14px"><input id="s-q" type="search" placeholder="Nom, rue, arrondissement" autocomplete="off" aria-label="Chercher un cinéma"></label><div class="list salles" id="s-list"></div><button type="button" class="perso-add" id="s-far">${icon('globe')}Chercher dans toute la France</button>`, (sh) => {
    const inp = $('#s-q', sh), box = $('#s-list', sh);
    let extra = [];
    const draw = () => {
      const w = plat(inp.value).split(/[\s-]+/).filter(Boolean), l = [...new Map([...(CINE.lyon || []), ...extra].map((c) => [c.id, c])).values()].filter((c) => extra.includes(c) || w.every((x) => plat(c.name + ' ' + c.address).includes(x))).sort((a, b) => cineDist(a) - cineDist(b));
      box.innerHTML = l.map(salleRow).join('') || `<p class="note" style="padding:0 16px">${CINE.lyon ? 'Aucun cinéma trouvé.' : 'Chargement…'}</p>`;
      box.querySelectorAll('[data-salle-fav]').forEach((b) => (b.onclick = () => { toggleSalle(l.find((c) => c.id === b.dataset.salleFav)); draw(); }));
    };
    inp.oninput = () => { extra = []; draw(); };
    $('#s-far', sh).onclick = async (e) => {
      const q = inp.value.trim(), b = e.currentTarget;
      if (q.length < 2) return toast('Écris d’abord le nom du cinéma');
      b.disabled = true;
      try { extra = await api('/cine/cinemas?q=' + encodeURIComponent(q), { timeout: 30000 }); CINE.far = [...(CINE.far || []), ...extra]; if (!extra.length) toast('Aucun cinéma à ce nom'); draw(); } catch (x) { toast(x.message); }
      b.disabled = false;
    };
    draw();
    if (!CINE.lyon) loadLyon().then(draw);
  });
}

// ---------- Cinéma : séances (AlloCiné : un cinéma et un jour à la fois) ----------
async function loadFilm(id) {
  const c = (CINE.films[id] ||= {});
  if (c.busy || (c.at && Date.now() - c.at < 18e5) || c.error) return;
  c.busy = true;
  try { c.film = await api('/cine/film/' + id, { timeout: 15000 }); c.at = Date.now(); CINE.reg[id] = { ...CINE.reg[id], ...c.film }; } catch (e) { c.error = e.message; setTimeout(() => { c.error = null; }, 60000); }
  c.busy = false;
  if (location.hash === '#film/' + id) render(false);
}
async function loadDay(days, day, path, again) {
  const d = days[day];
  if (!again && d && (d.busy || d.error || Date.now() - d.got < 18e5)) return;
  days[day] = { ...d, busy: true, error: null };
  try { days[day] = { ...(await api(path + 'jour=' + day + (again ? '&frais=1' : ''), { timeout: 60000 })), got: Date.now() }; } catch (e) { days[day] = d?.got ? { ...d, busy: false, got: Date.now(), stale: true } : { error: e.message }; }
  redraw();
}
const mySalles = () => favSalles().filter(isSalle).slice(0, 8);
const useMine = () => CINE.mine && mySalles().length > 0;
// Programme d'un cinéma ; les films pas encore reliés à leur fiche le sont aux passages suivants
async function loadSalle(id, day, again) {
  const days = (CINE.salles[id] ||= {});
  await loadDay(days, day, `/cine/cinema/${encodeURIComponent(id)}?`, again);
  for (let i = 0, d; i < 3 && (d = days[day])?.pending && !d.more; i++) {
    d.more = true;
    try { days[day] = { ...(await api(`/cine/cinema/${encodeURIComponent(id)}?jour=${day}`, { timeout: 60000 })), got: Date.now() }; } catch { break; }
    redraw();
  }
  const d = days[day];
  d?.films?.forEach((f) => f.seances.forEach((x) => { x.cinema = d.cinema; }));
  return d;
}
// Les cinémas où chercher un film : les miens, ou ceux de Lyon par vagues de dix, les plus proches d'abord
const vague = (hash) => (CINE.vagues ||= {})[hash] || 10;
function sallesPour(hash = location.hash) {
  if (useMine()) return mySalles();
  const l = [...new Map([...mySalles(), ...(CINE.lyon || [])].map((c) => [c.id, c])).values()].sort(bySalle);
  return l.slice(0, vague(hash));
}
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
// Un cinéma après l'autre, sans se presser quand AlloCiné est interrogé ; on s'arrête en quittant la page
async function loadSeances(id, day, again) {
  const hash = location.hash, key = hash + '|' + day + '|' + useMine(), here = () => location.hash === hash && cineShown() === day && key === hash + '|' + day + '|' + useMine();
  if ((CINE.run === key || CINE.halt > Date.now()) && !again) return;
  const todo = sallesPour(hash).filter((c) => { const d = CINE.salles[c.id]?.[day]; return again || !d || (!d.busy && !d.error && Date.now() - d.got >= 18e5); });
  if (!todo.length) return;
  CINE.run = key;
  for (const c of todo) {
    if (CINE.run !== key || !here()) break;
    const d = await loadSalle(c.id, day, again);
    if (d?.error && /minute|quart|demain/.test(d.error)) { CINE.halt = Date.now() + 30000; break; }
    if (d?.live && todo.length > 2) await pause(2500);
  }
  if (CINE.run === key) CINE.run = null;
  redraw();
}
// Séances du film ce jour-là, dans les programmes déjà lus
function seancesDe(id, day, hash = location.hash) {
  const salles = sallesPour(hash), got = salles.map((c) => CINE.salles[c.id]?.[day]), ok = got.filter((d) => d?.films);
  return {
    total: salles.length, lus: ok.length, error: got.find((d) => d?.error)?.error, at: Math.min(...ok.map((d) => d.at)), busy: got.some((d) => d?.busy), stale: ok.some((d) => d.stale), partial: ok.some((d) => d.partial),
    seances: ok.flatMap((d) => d.films.filter((f) => f.id === +id).flatMap((f) => f.seances.map((x) => ({ ...x, cinema: d.cinema })))).sort((a, b) => a.start.localeCompare(b.start)),
  };
}
// Prochain jour d'un film : jour après jour dans mes cinémas, une semaine par appui
async function cherchePlusTard(id, day) {
  const hash = location.hash, salles = mySalles().length ? mySalles() : sallesPour(hash).slice(0, 2), k = hash + '|' + day, from = CINE.next[k]?.until || day;
  let d = from, vides = new Map();
  for (let i = 0; i < 7; i++) {
    d = pDay(d, 1);
    if (d > pDay(cineNow(), 60)) return { none: true };
    for (const c of salles) {
      if (vides.get(c.id) > d) continue;
      CINE.next[k] = { busy: true, until: from };
      const p = await loadSalle(c.id, d);
      if (location.hash !== hash) return null;
      if (p?.error) throw new Error(p.error);
      if (p?.films?.some((f) => f.id === +id)) return { hit: d };
      if (p?.films && !p.films.length) vides.set(c.id, p.next || '9999');
      if (p?.live) await pause(1500);
    }
    const min = [...vides.values()].sort()[0];
    if (vides.size === salles.length && min > pDay(d, 1)) { if (min === '9999') return { none: true }; d = pDay(min, -1); }
  }
  return { until: d };
}
// Aujourd'hui, ou demain quand les dernières séances sont passées
function salleNow(id) {
  const t = cineNow(), a = CINE.salles[id]?.[t];
  loadSalle(id, t);
  if (a?.films && !a.films.some((f) => f.seances.some((s) => s.start > nowStr()))) { const n = pDay(t, 1); loadSalle(id, n); return { day: n, data: CINE.salles[id][n] }; }
  return { day: t, data: CINE.salles[id]?.[t] };
}
const cineShown = () => { const d = CINE.days[location.hash]; return d && d >= cineNow() ? d : cineNow(); };
const seanceId = (id, s) => ('cine-' + String(id).replace(/[^\w-]/g, '') + '-' + String(s.cinema?.id ?? s.cinema?.name ?? '').replace(/[^\w-]/g, '') + '-' + s.start.replace(/\D/g, '') + '-' + s.version.replace(/\W/g, '')).slice(0, 100);
const verOk = (s) => !CINE.ver || (CINE.ver === 'VF' ? /^VF/ : /^VO/).test(s.version || '');
function daysHtml(has) {
  const day = cineShown(), days = Array.from({ length: 14 }, (_, i) => pDay(cineNow(), i));
  if (!days.includes(day)) days.push(day);
  return rail('days', days.map((d) => `<button type="button" data-cine-day="${d}" class="${d === day ? 'on' : ''}${has && !has.has(d) ? ' none' : ''}"><small>${esc(d === cineNow() ? 'Auj.' : dFmt(d, { weekday: 'short' }).replace('.', ''))}</small><b>${+d.slice(8)}</b><small>${esc(dFmt(d, { month: 'short' }).replace('.', ''))}</small></button>`).join(''), 'film-days');
}
const filtersHtml = (mine) => `<div class="pills wrap">${mine && mySalles().length ? `<button type="button" class="pill ${CINE.mine ? 'on' : ''}" data-mine="1">Mes cinémas</button><button type="button" class="pill ${CINE.mine ? '' : 'on'}" data-mine="0">Tout Lyon</button>` : ''}${['VF', 'VO'].map((v) => `<button type="button" class="pill ${CINE.ver === v ? 'on' : ''}" data-ver="${v}" aria-pressed="${CINE.ver === v}">${v}</button>`).join('')}</div>`;
// Un créneau : l'heure en grand, puis version, salle et format
function slotsHtml(f, list) {
  return `<div class="slots">${list.map((s) => {
    const i = CINE.slots.push({ f, s }) - 1;
    return `<button type="button" data-seance="${i}" class="${persoItem(seanceId(f.id || f.key, s)) ? 'on' : ''}"><b>${hhmm(s.start)}</b>${s.end ? `<small>fin ${hhmm(s.end)}</small>` : ''}<small class="tags">${esc([s.label, s.version, ...(s.formats || [])].filter(Boolean).join(' · '))}</small>${s.room ? `<small>Salle ${esc(s.room)}</small>` : ''}</button>`;
  }).join('')}</div>`;
}
const cineAgo = (t) => { const m = Math.max(0, Math.round((Date.now() - t) / 6e4)); return m < 2 ? 'à l’instant' : m < 60 ? `il y a ${m} min` : m < 1440 ? `il y a ${Math.round(m / 60)} h` : `il y a ${Math.round(m / 1440)} j`; };
const freshHtml = (d) => (d?.at ? `<div class="cine-fresh"><span>Horaires vérifiés ${cineAgo(d.at)}</span>${Date.now() - d.at > 18e5 ? `<button type="button" id="cine-fresh" ${d.busy ? 'disabled' : ''}>${d.busy ? 'Actualisation…' : 'Actualiser'}</button>` : ''}</div>` : '');
const noticeHtml = (d) => (d.stale ? '<p class="note">Horaires enregistrés plus tôt : la mise à jour est momentanément indisponible.</p>' : '') + (d.partial ? '<p class="note">Liste incomplète : toutes les séances n’ont pas pu être lues.</p>' : '');
// Journée vide : un bouton mène directement au prochain jour qui a une séance
function emptyDayHtml(what, filtered, extra = '') {
  const n = CINE.next[location.hash + '|' + cineShown()];
  return `<div class="card no-seance">${icon('calendar')}<b>${what}</b>${n?.none ? '<p>Aucune séance annoncée pour l’instant dans les deux mois suivants.</p>' : n?.until && !n.busy ? `<p>Rien trouvé ${mySalles().length ? 'dans tes cinémas ' : ''}jusqu’au ${esc(dFmt(n.until, { day: 'numeric', month: 'long' }))}.</p>` : n?.error ? `<p>${esc(n.error)}</p>` : ''}
    ${n?.none ? '' : `<button type="button" class="btn" id="cine-next" ${n?.busy ? 'disabled' : ''}>${n?.busy ? 'Recherche…' : n?.until ? 'Continuer la recherche' : 'Voir le prochain jour de séance'}</button>`}${filtered ? '<button type="button" class="btn secondary" id="cine-nofilter">Retirer le filtre de version</button>' : ''}${extra}</div>`;
}
function bindNext(cherche) {
  const clear = $('#cine-nofilter', view), btn = $('#cine-next', view);
  if (clear) clear.onclick = () => { CINE.ver = ''; render(false); };
  view.querySelectorAll('[data-jump]').forEach((b) => (b.onclick = () => { CINE.days[location.hash] = b.dataset.jump; view.querySelectorAll('[data-rail="days"]').forEach((x) => delete x.dataset.key); delete CINE.scroll[location.hash + '|days']; haptic('success'); render(false); }));
  if (btn) btn.onclick = async () => {
    const hash = location.hash, day = cineShown(), k = hash + '|' + day;
    CINE.next[k] = { ...CINE.next[k], error: null, busy: true }; render(false);
    try {
      const r = await cherche(day), hit = r?.hit;
      CINE.next[k] = hit || !r ? null : r;
      if (hit) { if (location.hash === hash) keepRails(); CINE.days[hash] = hit; delete CINE.scroll[hash + '|days']; view.querySelectorAll('[data-rail="days"]').forEach((x) => delete x.dataset.key); if (location.hash === hash) { haptic('success'); toast(dayCap(hit)); } }
    } catch (e) { CINE.next[k] = { error: e.message }; }
    if (location.hash === hash) render(false);
  };
}

// ---------- Cinéma : fiche d'un film ----------
function seancesHtml(f) {
  if (!S.cine?.seances) return '<p class="note">Les séances ne sont pas disponibles.</p>';
  const day = cineShown(), mine = useMine(), se = seancesDe(f.id, day), running = CINE.run || se.busy;
  const strip = daysHtml() + filtersHtml(true) + (se.lus ? noticeHtml(se) : '');
  const reste = mine ? 0 : (CINE.lyon || []).length - se.total;
  const progress = (running && se.lus < se.total ? `<p class="note">Lecture des programmes : ${se.lus} cinéma${se.lus > 1 ? 's' : ''} sur ${se.total}…</p>` : '')
    + (se.error && !running ? `<p class="note">${esc(se.error)}</p><button type="button" class="btn secondary" id="cine-retry">Réessayer</button>` : '')
    + (!running && !se.error && reste > 0 ? `<button type="button" class="perso-add" id="cine-plus">${icon('plus')}Chercher dans ${Math.min(10, reste)} cinémas de plus</button>` : '');
  if (!se.lus && !se.error) return strip + '<div class="card ghost-block"></div><div class="card ghost-block"></div>' + progress;
  if (!se.lus) return strip + progress;
  const open = se.seances.filter((s) => s.start > nowStr()), list = open.filter(verOk);
  if (!open.length && running && se.lus < se.total) return strip + '<div class="card ghost-block"></div>' + progress;
  if (!open.length) {
    const where = !mine ? `dans les ${se.lus} cinémas lus` : mySalles().length === 1 ? 'à ' + esc(mySalles()[0].name) : 'dans tes cinémas';
    return strip + emptyDayHtml(`Aucune séance ${day === cineNow() ? 'aujourd’hui' : 'ce jour-là'} ${where}`, false, mine ? '<button type="button" class="btn secondary" data-mine="0">Chercher dans tout Lyon</button>' : '') + progress + freshHtml(se);
  }
  const groups = new Map();
  for (const s of list) { const k = s.cinema?.id ?? s.cinema?.name; (groups.get(k) || groups.set(k, []).get(k)).push(s); (CINE.seen ||= {})[k] = s.cinema; }
  return `${strip}
    ${[...groups.values()].sort((a, b) => bySalle(a[0].cinema, b[0].cinema)).map((l) => {
    const c = l[0].cinema || {};
    return `<div class="card cine ${isFavSalle(c.id) ? 'mine' : ''}"><div class="cine-top"><a href="#salle/${esc(c.id)}" data-go-day="${day}"><b>${esc(c.name)}</b><small>${esc([distLabel(c), c.address].filter(Boolean).join(' · '))}</small></a><button type="button" class="fav-inline ${isFavSalle(c.id) ? 'on' : ''}" data-salle-fav="${esc(c.id)}" aria-label="${isFavSalle(c.id) ? 'Retirer de mes cinémas' : 'Ajouter à mes cinémas'}">${icon('heart')}</button></div>${slotsHtml(f, l)}</div>`;
  }).join('') || emptyDayHtml('Aucune séance dans cette version', true)}${progress}${freshHtml(se)}
    ${groups.size && !mine ? `<button type="button" class="perso-add" id="cine-near">${icon('pin')}${CINE.pos ? 'Distances depuis ta position' : 'Trier depuis ma position'}</button>` : ''}`;
}
function vFilm(id) {
  keepRails();
  loadFilm(id);
  if (S.cine?.seances) { loadLyon(); loadSeances(id, cineShown()); }
  CINE.slots = [];
  const c = CINE.films[id] || {}, f = c.film || CINE.reg[id] || (S.favoris || []).find((x) => x.id === +id);
  const top = `<div class="hero-bar"><button type="button" class="glass" id="film-back" aria-label="Retour">${icon('chevron-left')}</button>${f ? `<span><button type="button" class="glass" id="film-share" aria-label="Partager">${icon('share')}</button><button type="button" class="glass fav ${isFav(id) ? 'on' : ''}" data-fav="${esc(id)}" aria-label="${isFav(id) ? 'Retirer des favoris' : 'Ajouter aux favoris'}">${icon('heart')}</button></span>` : ''}</div>`;
  if (!f) return `<div class="film-hero empty-hero">${top}</div><p class="note">${c.error ? esc(c.error) : 'Chargement…'}</p>`;
  CINE.reg[id] ||= f;
  const soon = f.release > cineNow(), dur = f.runtime ? `${Math.floor(f.runtime / 60)} h ${String(f.runtime % 60).padStart(2, '0')}` : '';
  const facts = [soon ? 'Sortie le ' + relLabel(f.release) : f.year, dur, f.note ? String(f.note).replace('.', ',') + ' / 10' : ''].filter(Boolean);
  return `<div class="film-hero">${f.back ? `<img class="bg" src="${tmdbImg(f.back, 1280)}" alt="">` : f.poster ? `<img class="bg blur" src="${tmdbImg(f.poster, 342)}" alt="">` : ''}<span class="shade"></span>${top}
    <div class="hero-in"><span class="pic">${posterImg(f, 500)}</span><div class="hero-t"><h1>${esc(f.title)}</h1><div class="facts">${facts.map((x) => `<span>${esc(x)}</span>`).join('')}</div>${f.director ? `<div class="sub">De ${esc(f.director)}</div>` : ''}</div></div></div>
    ${f.genres?.length ? `<div class="pills wrap genres">${f.genres.map((g) => `<span class="pill">${esc(g)}</span>`).join('')}</div>` : ''}
    <div class="film-acts"><button type="button" class="btn" id="film-go">${icon('ticket')}Voir les séances</button>${f.trailer ? `<button type="button" class="btn secondary" id="film-trailer">${icon('film')}Bande-annonce</button>` : `<button type="button" class="btn secondary" data-fav="${esc(id)}">${icon('heart')}${isFav(id) ? 'Dans tes favoris' : 'Favori'}</button>`}</div>
    ${f.tagline ? `<p class="film-tag">${esc(f.tagline)}</p>` : ''}${f.overview ? `<p class="film-text ${CINE.more[id] ? '' : 'cut'}">${esc(f.overview)}</p>${f.overview.length > 180 ? `<button type="button" class="more" id="film-more">${CINE.more[id] ? 'Réduire' : 'Lire la suite'}</button>` : ''}` : ''}
    <div class="section-title" id="film-seances">Séances à Lyon</div>${c.error && !c.film ? `<p class="note">${esc(c.error)}</p>` : seancesHtml(f)}
    ${f.cast?.length ? railTitle('Distribution', 'cast') + rail('cast', f.cast.map((x) => `<div class="face">${x.photo ? `<img src="${tmdbImg(x.photo, 185)}" alt="" loading="lazy" draggable="false">` : `<span class="no-poster">${icon('user')}</span>`}<b>${esc(x.name)}</b><small>${esc(x.role)}</small></div>`).join('')) : ''}`;
}
// La vidéo n'est chargée qu'à l'ouverture, et retirée à la fermeture de la feuille
function trailerSheet(f) {
  openSheet(`<h2 class="detail-title">${esc(f.title)}</h2><div class="trailer"><iframe src="https://www.youtube-nocookie.com/embed/${esc(f.trailer)}?autoplay=1&playsinline=1&rel=0&hl=fr" title="Bande-annonce" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div><a class="btn secondary" href="https://www.youtube.com/watch?v=${esc(f.trailer)}" target="_blank" rel="noopener">${icon('external')}Ouvrir dans YouTube</a>`, (sh) => {
    const fr = $('iframe', sh), t = setInterval(() => { if (sh.hidden || !sh.contains(fr)) { clearInterval(t); fr.remove(); } }, 300);
  });
}
const goBack = () => { if (history.length > 1) history.back(); else location.hash = '#films'; };
// La position ne sert qu'à trier sur l'appareil : elle n'est jamais envoyée
const bindNear = () => { const b = $('#cine-near', view); if (b) b.onclick = () => navigator.geolocation?.getCurrentPosition((p) => { CINE.pos = { lat: p.coords.latitude, lon: p.coords.longitude }; render(false); }, () => toast('Position indisponible : distances depuis le centre de Lyon'), { timeout: 8000, maximumAge: 6e5 }); };
function bindFilm(id) {
  const f = CINE.reg[id], on = (k, fn) => { const el = $('#' + k, view); if (el) el.onclick = fn; };
  bindRails(); bindNear(); bindNext((day) => cherchePlusTard(id, day));
  on('film-back', goBack);
  on('film-go', () => $('#film-seances')?.scrollIntoView({ behavior: 'smooth' }));
  on('film-more', () => { CINE.more[id] = !CINE.more[id]; render(false); });
  on('film-share', () => { const url = 'https://www.themoviedb.org/movie/' + id; navigator.share ? navigator.share({ title: f.title, url }).catch(() => {}) : (copyNow(url), toast('Lien copié')); });
  const redo = () => { CINE.halt = 0; sallesPour().forEach((c) => { const d = CINE.salles[c.id]?.[cineShown()]; if (d?.error) delete CINE.salles[c.id][cineShown()]; }); loadSeances(id, cineShown()); render(false); };
  on('cine-retry', redo); on('cine-fresh', () => { loadSeances(id, cineShown(), true); render(false); });
  on('cine-plus', () => { CINE.vagues = { ...CINE.vagues, [location.hash]: vague(location.hash) + 10 }; haptic('light'); loadSeances(id, cineShown()); render(false); });
  on('film-trailer', () => trailerSheet(CINE.films[id]?.film || f));
  view.querySelectorAll('[data-go-day]').forEach((a) => a.addEventListener('click', () => { CINE.days[a.getAttribute('href')] = a.dataset.goDay; }));
}

// ---------- Cinéma : programme d'une salle ----------
function vSalle(id) {
  keepRails();
  if (S.cine?.seances && isSalle({ id })) loadSalle(id, cineShown());
  CINE.slots = [];
  const day = cineShown(), p = CINE.salles[id]?.[day], c = salleInfo(id) || p?.cinema;
  const open = (p?.films || []).map((f) => ({ ...f, seances: f.seances.filter((s) => s.start > nowStr()).map((s) => ({ ...s, cinema: p.cinema })) })).filter((f) => f.seances.length);
  const list = open.map((f) => ({ ...f, seances: f.seances.filter(verOk) })).filter((f) => f.seances.length);
  list.forEach((f) => { if (f.id) CINE.reg[f.id] = { ...f, ...CINE.reg[f.id], poster: CINE.reg[f.id]?.poster || f.poster }; });
  const body = !S.cine?.seances ? '<p class="note">Les séances ne sont pas disponibles.</p>' : p?.error ? `<p class="note">${esc(p.error)}</p><button class="btn secondary" id="cine-retry">Réessayer</button>` : !p?.films ? '<div class="card ghost-block"></div><div class="card ghost-block"></div>'
    : !open.length ? emptyDayHtml(day === cineNow() ? 'Plus aucune séance aujourd’hui' : 'Aucune séance ce jour-là') + noticeHtml(p)
      : filtersHtml(false) + noticeHtml(p) + (list.map((f) => {
        const r = f.id ? CINE.reg[f.id] : f, dur = f.runtime ? `${Math.floor(f.runtime / 60)} h ${String(f.runtime % 60).padStart(2, '0')}` : '', tag = f.id ? 'a' : 'div', href = f.id ? `href="#film/${f.id}" data-go-day="${day}"` : '';
        return `<div class="card prog"><${tag} class="pic" ${href}>${posterImg(r)}</${tag}><div class="prog-in"><div class="cine-top"><${tag} ${href}><b>${esc(f.title)}</b><small>${esc([dur, f.genres.slice(0, 2).join(', ')].filter(Boolean).join(' · '))}</small>${f.director ? `<small>De ${esc(f.director)}</small>` : ''}</${tag}>${f.id ? `<button type="button" class="fav-inline ${isFav(f.id) ? 'on' : ''}" data-fav="${f.id}" aria-label="${isFav(f.id) ? 'Retirer des favoris' : 'Ajouter aux favoris'}">${icon('heart')}</button>` : ''}</div>${slotsHtml(f, f.seances)}</div></div>`;
      }).join('') || emptyDayHtml('Aucune séance dans cette version', true)) + freshHtml(p);
  return `<button type="button" class="back" id="film-back">${icon('chevron-left')}Retour</button>
    <div class="salle-head"><div><h1>${esc(c?.name || 'Cinéma')}</h1><div class="sub">${esc([c?.address, c && distLabel(c)].filter(Boolean).join(' · '))}</div></div></div>
    ${c ? `<div class="film-acts"><button type="button" class="btn ${isFavSalle(id) ? 'secondary' : ''}" data-salle-fav="${esc(id)}">${icon('heart', isFavSalle(id) ? 'full' : '')}${isFavSalle(id) ? 'Dans mes cinémas' : 'Ajouter'}</button>${c.lat ? `<a class="btn secondary" href="https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(c.name + ', ' + c.address)}" target="_blank" rel="noopener">${icon('pin')}Itinéraire</a>` : ''}</div>` : ''}
    <div class="section-title">À l’affiche</div>${daysHtml()}${body}`;
}
function bindSalle(id) {
  bindRails(); bindNext(async (day) => { const r = await api(`/cine/cinema/${encodeURIComponent(id)}/prochains?jour=${day}`, { timeout: 60000 }); return r.jours[0] ? { hit: r.jours[0].day } : { none: true }; });
  $('#film-back', view).onclick = goBack;
  for (const k of ['#cine-retry', '#cine-fresh']) { const r = $(k, view); if (r) r.onclick = () => { loadSalle(id, cineShown(), true); render(false); }; }
  view.querySelectorAll('[data-go-day]').forEach((a) => a.addEventListener('click', () => { CINE.days[a.getAttribute('href')] = a.dataset.goDay; }));
}
function seanceItem(f, s) {
  const id = f.id || f.key;
  return { id: seanceId(id, s), kind: 'cine', title: f.title, place: s.cinema?.name || '', address: s.cinema?.address || '', note: '', start: s.start, end: s.end || s.start, day: s.day, cine: { film: f.id || 0, version: s.version, room: s.room, runtime: s.runtime, url: s.url, page: s.page } };
}
const PATHE_PAGES = [[/bellecour/i, 'cinema-pathe-bellecour'], [/vaise/i, 'cinema-pathe-vaise'], [/carr[ée][ -]+de[ -]+soie/i, 'cinema-pathe-carre-de-soie']];
const isPathe = (it) => /path[ée]/i.test(it.place || '');
function bookUrl(it) {
  if (it.cine?.url) return it.cine.url;
  if (!isPathe(it)) return it.cine?.page || null;
  const p = PATHE_PAGES.find(([re]) => re.test(it.place));
  return 'https://www.pathe.fr/cinemas/' + (p ? p[1] : 'ville/lyon');
}
// Séance (dans l'agenda ou non) : détail, agenda, réservation, billet
function cineSheet(it, st = {}) {
  it = persoItem(it.id) || it;
  const saved = !!persoItem(it.id), pathe = isPathe(it), url = bookUrl(it), past = it.start < nowStr();
  const free = pathe && !past ? ticketsFor(S.tickets, persoItems(), it.id, it.start.slice(0, 10)) : [];
  const mine = it.ticket && (S.tickets || []).find((t) => t.code === it.ticket);
  const code = mine?.code || (it.ticket ? null : st.code === '' ? null : (free.find((t) => t.code === st.code) || free[0])?.code);
  const t = code && (S.tickets || []).find((x) => x.code === code);
  const clash = persoClash({ ...it, uid: it.id + '@' + it.day }, persoAround(it.day)), night = it.start.slice(0, 10) !== it.day;
  openSheet(`<div class="detail-top"><span class="chip">${icon('film')}Séance</span>${saved ? `<span class="chip ok">${icon('check')}Dans l’agenda</span>` : ''}</div>
    <h2 class="detail-title">${esc(it.title)}</h2>
    <div class="list" style="margin-top:14px">
      ${infoRow('calendar', night ? 'Séance de nuit, rangée au ' + longDay(it.day) : 'Date', `${dayCap(it.start.slice(0, 10))} · ${hhmm(it.start)}${it.end > it.start ? '–' + hhmm(it.end) : ''}`)}
      ${it.cine?.runtime ? infoRow('clock', 'Durée du film', `${it.cine.runtime} min, hors bandes-annonces`) : ''}
      ${infoRow('pin', 'Cinéma', esc(it.place) + (it.address ? `<div class="s" style="white-space:normal">${esc(it.address)}</div>` : ''))}
      ${it.cine?.version || it.cine?.room ? infoRow('film', 'Version', esc([it.cine.version, it.cine.room && 'salle ' + it.cine.room].filter(Boolean).join(' · '))) : ''}
      ${clash.length ? infoRow('clock', 'Chevauchement', clash.map((x) => `${esc(x.title)} (${hhmm(x.start)})`).join('<br>')) : ''}
    </div>
    ${it.ticket && !mine ? `<p class="note">Billet ${esc(it.ticket)} associé, déjà marqué comme utilisé.</p>` : ''}
    ${pathe && !past && !it.ticket && free.length ? `<label class="field" style="margin-top:14px"><span>Billet à utiliser</span><select id="c-ticket">${free.map((x) => `<option value="${esc(x.code)}" ${x.code === code ? 'selected' : ''}>${esc(x.kind)} · ${untilLabel(x.until).toLowerCase()}</option>`).join('')}<option value="" ${code ? '' : 'selected'}>Sans billet</option></select></label>` : ''}
    ${t ? `<div class="card cine-code"><div><small>Code</small><b>${esc(t.code)}</b></div>${t.pin ? `<div><small>PIN</small><b>${esc(t.pin)}</b></div>` : ''}<button type="button" id="c-copy">Copier</button></div>` : ''}
    <div style="margin-top:16px">
      ${st.booked && t ? `<div class="callout">${icon('ticket')}<div><b>Réservation terminée ?</b><div>Si le billet a été accepté, marque-le comme utilisé. Sinon, il reste disponible.</div></div></div>` : ''}
      ${!past && url ? `<a class="btn" id="c-book" href="${esc(url)}" target="_blank" rel="noopener">${icon('external')}${t ? 'Copier le code et réserver' : 'Réserver'}</a>${!it.cine?.url ? '<p class="note">Ouvre la page du cinéma : choisis-y le film et l’horaire.</p>' : ''}${t && !saved ? '<p class="note">La séance sera ajoutée à ton agenda avec ce billet.</p>' : ''}` : ''}
      ${saved ? `${mine ? `<button class="btn secondary" data-ticket="${esc(mine.code)}">Afficher le QR code</button><button class="btn secondary" id="c-used">Marquer le billet comme utilisé</button><button class="btn secondary" id="c-unlink">Dissocier le billet</button>` : ''}<button class="btn danger" id="c-del">Retirer de mon agenda</button>` : '<button class="btn secondary" id="c-add">Ajouter à mon agenda</button>'}
    </div>`, (sh) => {
    const sel = $('#c-ticket', sh);
    if (sel) sel.onchange = () => cineSheet(it, { ...st, code: sel.value });
    if (t) $('#c-copy', sh).onclick = () => { copyNow(t.code); haptic('success'); toast('Code copié'); };
    $('#c-add', sh)?.addEventListener('click', () => { persoSave(it); haptic('success'); toast('Ajouté à ton agenda'); cineSheet(it, st); });
    const book = $('#c-book', sh);
    if (book) book.addEventListener('click', () => { // le lien s'ouvre tout seul ; ici, seulement la copie et l'association
      if (!t) return;
      copyNow(t.code);
      toast('Code copié', 4000);
      if (it.ticket !== t.code) persoSave({ ...it, ticket: t.code });
      setTimeout(() => { if (!$('#sheet').hidden && sh.contains(book)) cineSheet(it, { booked: true }); }, 600);
    });
    $('#c-unlink', sh)?.addEventListener('click', () => { const { ticket: _, ...n } = it; persoSave(n); toast('Billet disponible'); cineSheet(n); });
    if ($('#c-used', sh)) sureBtn($('#c-used', sh), 'Confirmer : billet utilisé', () => {
      S.tickets = S.tickets.filter((x) => x.code !== it.ticket);
      persoKeep();
      api('/tickets/used', { method: 'POST', json: { code: it.ticket } }).catch((e) => { toast(e.message); refresh(); });
      haptic('success'); toast('Billet marqué comme utilisé'); cineSheet(it);
    });
    if ($('#c-del', sh)) sureBtn($('#c-del', sh), 'Confirmer : retirer la séance', () => { closeSheet(); persoDelete(it.id); toast('Séance retirée'); });
  });
}
