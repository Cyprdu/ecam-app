// Offres d'alternance iziA (serveur : src/izia.js) : liste classée par proximité, filtres, connexion du compte.
const OFFRES_SITE = 'https://ecam-lasalle.izia.fr/app/offers';
const OFFRES_FILTERS = [['', 'Toutes'], ['new', 'Nouvelles'], ['lyon', 'Lyon · Bourg'], ['Cyber', 'Cyber'], ['industriel', 'Industriel'], ['Réseaux', 'Réseaux'], ['fav', 'Favoris']];
let offres = null, offresErr = '', offresFilter = '', offresBusy = false;
const offreLink = (o) => OFFRES_SITE + '?companyApplicationSuggestionId=' + encodeURIComponent(o.id);
const offreNew = (o) => Date.now() - Date.parse(o.found) < 3 * 864e5;
const offreMatch = (o) => !offresFilter || (offresFilter === 'new' ? offreNew(o) : offresFilter === 'lyon' ? !!o.zone : offresFilter === 'fav' ? o.fav : o.tags.some((t) => t.toLowerCase().includes(offresFilter.toLowerCase())));
const offreAgo = (iso) => { const m = Math.round((Date.now() - Date.parse(iso)) / 6e4); return m < 2 ? 'à l’instant' : m < 60 ? `il y a ${m} min` : m < 1440 ? `il y a ${Math.round(m / 60)} h` : `il y a ${Math.round(m / 1440)} j`; };

async function loadOffres(path = '/izia', opts) {
  offresBusy = true;
  try { offres = await api(path, opts); offresErr = ''; } catch (e) { offresErr = e.message; }
  offresBusy = false;
  if (location.hash.startsWith('#offres')) render(false);
}

function vOffres(id) {
  const head = (sub) => `<div class="head"><div><h1>Offres</h1><div class="sub">${sub}</div></div></div>`;
  if (!offres) return head('Alternance iziA') + `<div class="empty">${offresErr ? esc(offresErr) : 'Chargement…'}</div>`;
  if (!offres.connected) return head('Alternance iziA') + `
    <form class="card" id="of-login" style="padding:16px">
      <p style="margin:0 0 6px;font-weight:600">Connecte ton compte iziA</p>
      <p class="note" style="margin:0 0 14px">Les offres sont vérifiées toutes les 20 minutes. Les plus proches de ta formation sont mises en favoris sur iziA et tu reçois une notification.</p>
      <label class="field"><span>E-mail iziA</span><input id="of-user" type="email" autocomplete="username" autocapitalize="off" spellcheck="false" required></label>
      <label class="field"><span>Mot de passe</span><input id="of-pass" type="password" autocomplete="current-password" required></label>
      <button class="btn" id="of-go">${icon('lock')}Connecter</button>
      <p class="note">Chiffré et stocké uniquement sur ton serveur Cloudflare. Jamais réaffiché.</p>
    </form>`;
  const all = offres.offers || [], list = all.filter(offreMatch), one = id && all.find((o) => String(o.id) === id);
  const row = (o) => `<a class="row plain offre" href="${esc(offreLink(o))}" target="_blank" rel="noopener">
      <div class="grow"><div class="t">${esc(o.title || 'Offre')}</div>
      <div class="s">${esc([o.company, o.city, o.stage ? 'Stage' : 'Alternance'].filter(Boolean).join(' · '))}</div>
      <div class="offre-tags">${offreNew(o) ? '<span class="chip accent">Nouvelle</span>' : ''}${o.tags.map((t) => `<span class="chip">${esc(t)}</span>`).join('')}${o.applied ? '<span class="chip ok">Candidature</span>' : ''}</div></div>
      ${o.fav ? icon('heart', 'offre-fav') : ''}<span class="offre-score" title="Proximité avec ton profil">${o.score}</span></a>`;
  return head(offres.last ? `Vérifié ${offreAgo(offres.last)}` : 'Première vérification…')
    + (offres.error ? `<div class="card offre-warn">${esc(offres.error)}</div>` : '')
    + (offres.favError ? `<div class="card offre-warn">Favoris non enregistrés sur iziA (${esc(offres.favError)})</div>` : '')
    + (one ? `<div class="list" style="margin-bottom:16px">${row(one)}</div>` : '')
    + `<div class="offre-filters">${OFFRES_FILTERS.map(([k, l]) => `<button type="button" class="chip${offresFilter === k ? ' accent' : ''}" data-of="${k}">${l}</button>`).join('')}</div>`
    + (list.length ? `<div class="list">${list.map(row).join('')}</div>` : `<div class="empty">${all.length ? 'Aucune offre avec ce filtre' : 'Aucune offre proche de ton profil pour l’instant'}</div>`)
    + `<div class="card" style="padding:16px;margin-top:20px">
      <label class="field"><span>Me prévenir pour</span><select id="of-level">${[['large', 'Tout ce qui touche à ma formation'], ['normal', 'Les offres proches (conseillé)'], ['strict', 'Seulement les très proches']].map(([k, l]) => `<option value="${k}"${offres.level === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="offre-check"><input type="checkbox" id="of-lyon"${offres.lyon ? ' checked' : ''}> Seulement Lyon et Bourg-en-Bresse</label>
      <button type="button" class="btn secondary" id="of-notif">${icon('bell')}Activer les notifications</button>
      <button type="button" class="btn secondary" id="of-sync"${offresBusy ? ' disabled' : ''}>${icon('refresh')}${offresBusy ? 'Vérification…' : 'Vérifier maintenant'}</button>
      <button type="button" class="btn danger" id="of-out">Déconnecter iziA</button>
    </div>`;
}

function bindOffres() {
  if (!offres && !offresBusy && !offresErr) loadOffres();
  const login = $('#of-login', view);
  if (login) login.onsubmit = async (e) => {
    e.preventDefault();
    const b = $('#of-go', view), json = { email: $('#of-user', view).value.trim(), password: $('#of-pass', view).value };
    b.disabled = true; toast('Connexion à iziA…', 0);
    try { offres = await api('/izia/creds', { method: 'POST', json }); toast('Compte iziA connecté'); render(false); }
    catch (err) { toast(err.message, 5000); b.disabled = false; }
  };
  view.querySelectorAll('[data-of]').forEach((b) => (b.onclick = () => { offresFilter = b.dataset.of; haptic('selection'); render(false); }));
  const set = (sel, key) => { const el = $(sel, view); if (el) el.onchange = () => loadOffres('/izia/settings', { method: 'POST', json: { [key]: el.type === 'checkbox' ? el.checked : el.value } }); };
  set('#of-level', 'level'); set('#of-lyon', 'lyon');
  const on = (sel, fn) => { const el = $(sel, view); if (el) el.onclick = fn; };
  on('#of-notif', () => (NATIVE ? enableNativeNotifs() : enablePush()));
  on('#of-sync', () => { const p = loadOffres('/izia/sync', { method: 'POST' }); render(false); return p; });
  on('#of-out', async () => { if (!confirm('Supprimer tes identifiants iziA du serveur ?')) return; await api('/izia/creds', { method: 'DELETE' }).catch((e) => toast(e.message)); offres = null; loadOffres(); });
}
