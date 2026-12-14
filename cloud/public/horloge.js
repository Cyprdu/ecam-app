// Horloge de nuit (ECAM › tout en bas) : plein écran, paysage, noir OLED (#000 : pixels éteints), heure « 20.18 ».
// L'écran reste allumé, les boutons disparaissent après 10 s, une icône signale l'iPhone non branché,
// et avant le réveil (alarmes de cours ECAM) : petit compte à rebours la dernière heure, puis aube les 20 dernières minutes.
// Chargé avant app.js : n'utilise ses fonctions (store, NATIVE, alarmPlan…) qu'à l'ouverture.

const CLOCK_DEFAULT = { color: '#ff3b1f', alpha: 0.4, screen: 0, font: 'system', weight: 800, size: 0.8, sep: '.', pad: false, dawn: true, countdown: true, plug: true, shift: true };
const CLOCK_COLORS = [['#ff3b1f', 'Rouge'], ['#ff8a1f', 'Ambre'], ['#ffc46b', 'Blanc chaud'], ['#ffffff', 'Blanc'], ['#8e8e93', 'Gris'], ['#4cd964', 'Vert']];
const CLOCK_FONTS = {
  system: ['Système', '-apple-system, system-ui, sans-serif'],
  rounded: ['Arrondie', 'ui-rounded, "SF Pro Rounded", -apple-system, sans-serif'],
  condensed: ['Étroite', '"Avenir Next Condensed", "Helvetica Neue", sans-serif'],
  mono: ['Machine', 'ui-monospace, Menlo, monospace'],
  serif: ['Classique', 'ui-serif, "New York", Georgia, serif'],
};
const CLOCK_DAWN = 20, CLOCK_COUNT = 60, CLOCK_AFTER = 30; // minutes : aube avant l'alarme, compte à rebours, aube gardée après
const clockSet = () => { try { return { ...CLOCK_DEFAULT, ...JSON.parse(store.get('clock') || '{}') }; } catch { return { ...CLOCK_DEFAULT }; } };
let CLK = null;

// Prochaine alarme ECAM réellement programmée (la première qui sonne : 5 min avant, avec ta sonnerie)
function clockAlarm() {
  if (typeof ALARM === 'undefined' || !ALARM.on || alarmState.status !== 'authorized') return null;
  const at = [...alarmPlan(2).filter((a) => !a.off).map((a) => shiftMin(a.at, -5)), ...(S.alarmes || []).map((a) => a.at)]
    .filter((x) => x > shiftMin(nowStr(), -CLOCK_AFTER)).sort()[0];
  return at ? new Date(at + ':00') : null;
}
// Noir → rouge profond → orange → jaune soleil
function dawnColor(p) {
  const stops = [[0, [0, 0, 0]], [0.35, [48, 8, 0]], [0.7, [170, 66, 10]], [1, [255, 196, 102]]];
  let i = 1;
  while (i < stops.length - 1 && p > stops[i][0]) i++;
  const [a, ca] = stops[i - 1], [b, cb] = stops[i], t = Math.min(1, Math.max(0, (p - a) / (b - a)));
  return `rgb(${ca.map((v, k) => Math.round(v + (cb[k] - v) * t)).join(',')})`;
}

function openClock() {
  if (CLK) return;
  const el = document.createElement('div');
  el.id = 'clock';
  el.innerHTML = `<div class="clk-in"><div class="clk-time" aria-live="off"></div>
    <svg class="clk-plug" viewBox="0 0 24 24" aria-label="iPhone non branché" style="display:none"><path d="M13 2 4 14h7l-1 8 9-12h-7l1-8z"/><path d="M3 3l18 18"/></svg>
    <div class="clk-count" hidden></div>
    <div class="clk-ui"><button type="button" class="clk-btn" data-clk="back" aria-label="Retour">${icon('chevron-left')}</button><button type="button" class="clk-btn" data-clk="set" aria-label="Réglages de l’horloge">${icon('settings')}</button></div>
    <div class="clk-panel" hidden></div></div>`;
  document.body.append(el);
  CLK = { el, timers: [], charging: null, lock: null, test: 0, level: null };
  document.documentElement.classList.add('clock-open');
  nativeTabs({ hidden: true });
  NATIVE?.clock?.({ on: true }).then((b) => { if (b?.known) CLK && (CLK.charging = b.charging); clockTick(); }).catch(() => {});
  CLK.listener = NATIVE?.addListener?.('battery', (b) => { if (CLK && b?.known) { CLK.charging = b.charging; clockTick(); } });
  // Navigateur (sans l'app iPhone) : l'écran reste allumé grâce au Wake Lock, s'il existe
  const lock = () => navigator.wakeLock?.request('screen').then((l) => { if (CLK) CLK.lock = l; }).catch(() => {});
  if (!NATIVE?.clock) lock();
  CLK.onVis = () => { if (!document.hidden && CLK) { if (!NATIVE?.clock) lock(); CLK.level = null; clockTick(); } };
  document.addEventListener('visibilitychange', CLK.onVis);
  el.addEventListener('pointerdown', clockWake);
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-clk]');
    if (b?.dataset.clk === 'back') closeClock();
    else if (b?.dataset.clk === 'set') clockPanel();
  });
  clockApply();
  clockWake();
  // Mise à jour à chaque changement de seconde (affichage et aube), sans dérive
  const loop = () => { clockTick(); CLK && (CLK.tick = setTimeout(loop, 1000 - (Date.now() % 1000) + 20)); };
  loop();
}
function closeClock() {
  if (!CLK) return;
  clearTimeout(CLK.tick); clearTimeout(CLK.hide);
  document.removeEventListener('visibilitychange', CLK.onVis);
  CLK.listener?.then?.((l) => l.remove()).catch?.(() => {});
  CLK.lock?.release?.().catch(() => {});
  NATIVE?.clock?.({ on: false }).catch(() => {});
  NATIVE?.brightness?.({ max: false }).catch(() => {}); // luminosité d'avant
  CLK.el.remove(); CLK = null;
  document.documentElement.classList.remove('clock-open');
  nativeTabs({ hidden: !KEY });
  render(false);
  if (JARVIS === 'horloge') jarvisHome(); // app Horloge de Jarvis : fermer l'horloge = revenir à l'accueil
}
// Boutons visibles 10 s après le dernier toucher (toujours visibles pendant les réglages)
function clockWake() {
  if (!CLK) return;
  CLK.el.classList.remove('idle');
  clearTimeout(CLK.hide);
  CLK.hide = setTimeout(() => { if (CLK && CLK.el.querySelector('.clk-panel').hidden) CLK.el.classList.add('idle'); }, 10000);
}
function clockApply() {
  if (!CLK) return;
  const c = clockSet(), st = CLK.el.style;
  st.setProperty('--clk-color', c.color);
  st.setProperty('--clk-alpha', c.alpha);
  st.setProperty('--clk-font', (CLOCK_FONTS[c.font] || CLOCK_FONTS.system)[1]);
  st.setProperty('--clk-weight', c.weight);
  st.setProperty('--clk-size', c.size);
  CLK.level = null;
  clockTick();
}
function clockTick() {
  if (!CLK) return;
  const c = clockSet(), d = new Date(), el = CLK.el;
  const h = String(d.getHours()), m = String(d.getMinutes()).padStart(2, '0');
  const txt = (c.pad ? h.padStart(2, '0') : h) + c.sep + m;
  const t = el.querySelector('.clk-time');
  if (t.textContent !== txt) {
    t.textContent = txt;
    // Écran OLED : l'heure se décale de quelques pixels chaque minute pour ne pas marquer l'écran
    const r = (n) => Math.round((Math.random() * 2 - 1) * n);
    t.style.transform = c.shift ? `translate(${r(10)}px, ${r(8)}px)` : '';
  }
  el.querySelector('.clk-plug').style.display = c.plug && CLK.charging === false ? '' : 'none'; // .hidden ne marche pas sur un <svg>
  // Réveil : compte à rebours la dernière heure, aube les 20 dernières minutes (ou « Tester l'aube »)
  const alarm = clockAlarm(), left = alarm ? (alarm - d) / 6e4 : null;
  const cnt = el.querySelector('.clk-count');
  const showCount = c.countdown && left != null && left > 0 && left <= CLOCK_COUNT;
  cnt.hidden = !showCount;
  if (showCount) { const n = Math.ceil(left); cnt.textContent = n >= 60 ? '1 h 00' : n + ' min'; }
  let p = 0;
  if (CLK.test) p = Math.min(1, (Date.now() - CLK.test) / 15000);
  else if (c.dawn && left != null && left <= CLOCK_DAWN && left > -CLOCK_AFTER) p = left <= 0 ? 1 : 1 - left / CLOCK_DAWN;
  if (CLK.test && Date.now() - CLK.test > 20000) { CLK.test = 0; p = 0; }
  el.style.background = p > 0 ? dawnColor(p * p) : '#000';
  el.style.setProperty('--clk-dawn', p);
  // Luminosité de l'écran : celle choisie, puis remontée progressive pendant l'aube (au plus toutes les 5 s)
  const level = Math.round((c.screen + (1 - c.screen) * Math.pow(p, 1.5)) * 100) / 100;
  if (NATIVE?.brightness && level !== CLK.level && (!CLK.levelAt || Date.now() - CLK.levelAt > 5000 || CLK.level == null)) {
    CLK.level = level; CLK.levelAt = Date.now();
    NATIVE.brightness({ level }).catch(() => {});
  }
}

function clockPanel() {
  const box = CLK.el.querySelector('.clk-panel'), c = clockSet();
  const save = (k, v) => { store.set('clock', JSON.stringify({ ...clockSet(), [k]: v })); clockApply(); };
  const pills = (k, list) => `<div class="clk-pills">${list.map(([v, l]) => `<button type="button" data-k="${k}" data-v="${esc(v)}" class="${String(c[k]) === String(v) ? 'on' : ''}">${esc(l)}</button>`).join('')}</div>`;
  const toggle = (k, l) => `<label class="clk-tog"><span>${l}</span><input type="checkbox" data-t="${k}" ${c[k] ? 'checked' : ''}></label>`;
  const range = (k, l, min, max, step, show) => `<label class="clk-range"><span>${l}<b data-show="${k}">${show(c[k])}</b></span><input type="range" data-r="${k}" min="${min}" max="${max}" step="${step}" value="${c[k]}"></label>`;
  const pct = (x) => Math.round(x * 100) + ' %';
  const alarm = clockAlarm();
  box.innerHTML = `<div class="clk-head"><b>Réglages</b><button type="button" class="clk-btn" data-close aria-label="Fermer">${icon('x')}</button></div>
    <div class="clk-cols"><div>
      <div class="clk-lab">Couleur</div><div class="clk-pills">${CLOCK_COLORS.map(([v, l]) => `<button type="button" class="dot ${c.color === v ? 'on' : ''}" data-k="color" data-v="${v}" style="--d:${v}" aria-label="${l}"></button>`).join('')}<input type="color" data-c value="${esc(c.color)}" aria-label="Autre couleur"></div>
      ${range('alpha', 'Intensité du texte', 0.05, 1, 0.01, pct)}
      ${NATIVE?.brightness ? range('screen', 'Luminosité de l’écran', 0, 1, 0.01, pct) : ''}
      ${range('size', 'Taille', 0.35, 1, 0.01, pct)}
      <div class="clk-lab">Police</div>${pills('font', Object.entries(CLOCK_FONTS).map(([k, [l]]) => [k, l]))}
      <div class="clk-lab">Graisse</div>${pills('weight', [[400, 'Normale'], [600, 'Demi-grasse'], [800, 'Grasse'], [900, 'Très grasse']])}
      <div class="clk-lab">Séparateur</div>${pills('sep', [['.', '20.18'], [':', '20:18'], [' h ', '20 h 18']])}
    </div><div>
      ${toggle('pad', 'Zéro devant l’heure (07.30)')}
      ${toggle('plug', 'Signaler l’iPhone non branché')}
      ${toggle('countdown', 'Compte à rebours la dernière heure')}
      ${toggle('dawn', 'Aube avant le réveil (20 min)')}
      ${toggle('shift', 'Décaler l’heure de quelques pixels (évite le marquage OLED)')}
      <p class="clk-note">${alarm ? 'Prochain réveil : ' + dayLabel(alarm.toLocaleDateString('sv-SE')).toLowerCase() + ' à ' + String(alarm.getHours()).padStart(2, '0') + ' h ' + String(alarm.getMinutes()).padStart(2, '0') + '.' : 'Aucun réveil de cours activé : simple horloge. Le réveil se règle dans ECAM › Réglages.'}</p>
      <button type="button" class="clk-wide" data-test>Tester l’aube (15 s)</button>
      <button type="button" class="clk-wide" data-reset>Réglages par défaut</button>
    </div></div>`;
  box.hidden = false;
  clockWake();
  box.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.close != null) { box.hidden = true; clockWake(); return; }
    if (b.dataset.test != null) { CLK.test = Date.now(); box.hidden = true; clockWake(); return; }
    if (b.dataset.reset != null) { store.set('clock', '{}'); clockApply(); clockPanel(); return; }
    if (b.dataset.k) { const v = b.dataset.v; save(b.dataset.k, b.dataset.k === 'weight' ? +v : v); haptic('selection'); clockPanel(); }
  };
  box.oninput = (e) => {
    const x = e.target;
    if (x.dataset.r) { save(x.dataset.r, +x.value); const s = box.querySelector(`[data-show="${x.dataset.r}"]`); if (s) s.textContent = pct(+x.value); }
    if (x.dataset.c != null) save('color', x.value);
  };
  box.onchange = (e) => { const x = e.target; if (x.dataset.t) { save(x.dataset.t, x.checked); haptic('selection'); } if (x.dataset.c != null) clockPanel(); };
}

document.addEventListener('click', (e) => { if (e.target.closest('[data-open-clock]')) { haptic('medium'); openClock(); } });
