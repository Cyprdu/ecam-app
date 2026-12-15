// Jarvis : l'app iPhone multi-apps. Son écran d'accueil (natif) ouvre chaque app dans sa propre vue web,
// en injectant window.JARVIS_APP : 'ecam' (l'app ECAM, sans les outils perso), 'budget', 'cinema', 'horloge', 'spirituel'.
// Sur le site (Safari, PC), JARVIS_APP n'existe pas : rien ne change.
// Chargé avant app.js : ici, au chargement, on ne touche qu'à l'adresse ; le reste ne sert qu'à l'affichage.

const JARVIS = window.JARVIS_APP || new URLSearchParams(location.search).get('jarvis') || null; // ?jarvis=budget : aperçu sur ordinateur
const JARVIS_SOLO = !!JARVIS && JARVIS !== 'ecam'; // une seule fonctionnalité : pas d'onglets ECAM
const JARVIS_ROOTS = { ecam: ['', 'agenda', 'devoirs', 'assistant', 'notes', 'ecam'], budget: ['budget'], cinema: ['films'], spirituel: ['spirituel'], horloge: ['horloge'], offres: ['offres'] };
const JARVIS_START = { budget: '#budget', cinema: '#films', spirituel: '#spirituel', horloge: '#horloge', offres: '#offres' };
if (JARVIS) document.documentElement.classList.add('jarvis', 'jarvis-' + JARVIS, ...(JARVIS_SOLO ? ['jarvis-solo'] : []));
if (JARVIS_SOLO && !(JARVIS_ROOTS[JARVIS] || []).includes(location.hash.slice(1).split('/')[0])) history.replaceState(null, '', JARVIS_START[JARVIS] || '#');

let jarvisSheetOpen = false, jarvisWasRoot = null;
const jarvisRoute = () => decodeURIComponent(location.hash.slice(1).split('/')[0] || '');
const jarvisIsRootRoute = (route) => (JARVIS_ROOTS[JARVIS] || []).includes(route);

// La coque autorise « glisser depuis le bord pour revenir à l'accueil » seulement sur une page racine, sans feuille ouverte
function jarvisRoot() {
  if (!JARVIS) return;
  const root = !jarvisSheetOpen && jarvisIsRootRoute(jarvisRoute());
  if (root === jarvisWasRoot) return;
  jarvisWasRoot = root;
  NATIVE?.jarvis?.({ root }).catch(() => {});
}
function jarvisSheet(open) { jarvisSheetOpen = open; jarvisRoot(); }
function jarvisHome() { haptic('selection'); NATIVE?.home?.().catch(() => {}); }

// Après chaque affichage : « ‹ Jarvis » en haut des pages racines ; les liens « ‹ ECAM » d'une app seule restent dans l'app
function jarvisAfter(route) {
  if (!JARVIS) return;
  jarvisRoot();
  jarvisInfo();
  jarvisOffresLink();
  const root = jarvisIsRootRoute(route);
  view.querySelectorAll('a.back[href="#ecam"]').forEach((a) => {
    if (root) a.remove();
    else if (JARVIS_SOLO) { a.href = JARVIS_START[JARVIS]; a.lastChild.textContent = { budget: 'Budget', cinema: 'Cinéma', spirituel: 'Spirituel', horloge: 'Horloge', offres: 'Offres' }[JARVIS]; }
  });
  if (root && !view.querySelector('.jarvis-back')) {
    view.insertAdjacentHTML('afterbegin', `<button type="button" class="back jarvis-back">${icon('chevron-left')}Jarvis</button>`);
    view.querySelector('.jarvis-back').onclick = jarvisHome;
  }
}

// Lien secret des alertes « offres », lu en arrière-plan par la coque pour les notifications (le serveur calcule le même)
async function jarvisOffresLink() {
  if (!NATIVE?.jarvis || !KEY || jarvisOffresLink.done) return;
  jarvisOffresLink.done = true;
  try { NATIVE.jarvis({ offres: (await api('/izia/link')).url }).catch(() => {}); } catch { jarvisOffresLink.done = false; }
}

// Résumé pour l'écran d'accueil (widgets « Prochain cours », « Budget », pastille des devoirs)
function jarvisInfo() {
  if (!NATIVE?.jarvis || !KEY) return;
  try {
    const now = nowStr();
    const next = S.events.filter((e) => COURSE_TYPE.test(e.type || '') && (e.end || e.start) > now).sort((a, b) => a.start.localeCompare(b.start))[0];
    const set = budgetSettings();
    const b = set?.monthly ? budgetNow() : null;
    const info = {
      next: next ? { subject: next.subject, type: next.type || '', start: next.start, end: next.end || '', room: next.room || '' } : null,
      budget: b ? { left: euro(Math.abs(b.todayLeft)), over: b.todayLeft < 0, status: b.status } : null,
      devoirs: upcoming(2).length,
      tickets: (S.tickets || []).length,
      saint: saintOf(todayStr()).saint,
    };
    const sig = JSON.stringify(info);
    if (sig === jarvisInfo.last) return;
    jarvisInfo.last = sig;
    NATIVE.jarvis({ info: sig }).catch(() => {});
  } catch (e) { console.warn('jarvisInfo', e); }
}

// ---------- Spirituel (app à part dans Jarvis) ----------
function vSpirituel() {
  const day = todayStr(), done = S.bible?.done ?? Math.max(0, bibleDue(day) - 1), s = saintOf(day); // comme bibleDone() (pas encore défini au 1er affichage)
  return '<div class="head"><div><h1>Spirituel</h1><div class="sub">' + esc(dayCap(day)) + '</div></div></div>'
    + (s.saint ? '<div class="card spirit-saint"><span class="k">' + icon('heart') + 'Fête du jour</span><b>' + esc(s.saint) + '</b></div>' : '')
    + '<div class="list" style="margin-top:16px">'
    + '<button type="button" class="row" id="sp-aelf"><span class="lead">' + icon('sun') + '</span><div class="grow"><div class="t">Lectures du jour</div><div class="s">Messe d’aujourd’hui (AELF)</div></div>' + icon('chevron-right', 'chev') + '</button>'
    + '<button type="button" class="row" id="sp-plan"><span class="lead">' + icon('book') + '</span><div class="grow"><div class="t">Lire la Bible' + (BIBLE_PLAN[done] ? ' : ' + esc(BIBLE_PLAN[done]) : '') + '</div><div class="s">Plan de lecture · ' + bibleState(done) + '</div></div>' + icon('chevron-right', 'chev') + '</button>'
    + '</div>';
}
function bindSpirituel() {
  const day = todayStr();
  // « Retour » de ces feuilles : on revient à cette page, pas à l'ancienne feuille « Spirituel »
  const solo = () => { const b = $('#sp-back'); if (b) b.onclick = closeSheet; };
  $('#sp-aelf').onclick = () => { haptic('selection'); lecturesSheet(day); solo(); };
  $('#sp-plan').onclick = () => { haptic('selection'); bibleSheet(day); solo(); };
}

// ---------- Horloge (app à part dans Jarvis) : s'ouvre directement, la fermer revient à l'accueil ----------
function vHorloge() {
  return '<div class="head"><div><h1>Horloge</h1><div class="sub">Plein écran noir, réveil en douceur</div></div></div>'
    + '<button type="button" class="btn" data-open-clock>' + icon('clock') + 'Ouvrir l’horloge de nuit</button>';
}
if (JARVIS === 'horloge') addEventListener('load', () => setTimeout(() => { if (KEY && typeof CLK !== 'undefined' && !CLK) openClock(); }, 60));

// La coque prévient quand l'app revient au premier plan depuis l'accueil
window.jarvisShown = () => {
  if (!JARVIS) return;
  if (JARVIS === 'horloge' && KEY && !CLK) openClock();
  else if (JARVIS === 'offres' && KEY) loadOffres();
  else refresh();
};
