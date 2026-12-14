// Rapprocher un film TMDB des titres publiés par les cinémas (ressorties, versions longues, marathons), et durée du cache.
export const plat = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/œ/g, 'oe').replace(/æ/g, 'ae').replace(/&/g, ' et ').replace(/[^a-z0-9]+/g, ' ').trim();
// Mentions ajoutées par les cinémas, qui ne changent pas le film
const BRUIT = new Set('version versions longue long restauree restaure restauration remasterisee remasterise remaster remastered extended edition speciale special director directors cut final reprise ressortie rediffusion anniversaire ans years anniversary imax 4k 2k 3d 2d 4dx dolby atmos vf vo vost vostf vostfr vfst hd numerique cine club cineclub seance evenement exceptionnelle exceptionnel culte classique classiques retro soiree nuit projection partie part episode chapitre volume vol film le la les un une des de du d l s et the a of and en au aux'.split(' '));
const ROMAIN = { i: '1', ii: '2', iii: '3', iv: '4', v: '5', vi: '6', vii: '7', viii: '8', ix: '9' };
const LOT = /\b(trilogie|trilogy|integrale|marathon|saga)\b/;
const mots = (t) => plat(t).split(' ').map((x) => ROMAIN[x] || x).filter((x) => x && !BRUIT.has(x));
const NUM = /^\d{1,2}$/;
const ANNEE = /^(19|20)\d\d$/;
// Titre débarrassé de ce qui est entre parenthèses et des mentions de fin
export const netTitre = (t) => String(t || '').replace(/[([][^)\]]*[)\]]/g, ' ').replace(/\s[-–|]\s*(version|vo|vf|vost\w*|4k|imax|reprise|ressortie|cin[ée].?club|restaur\S*|\d+\s*ans).*$/i, ' ').replace(/\b(version (longue|restaur\S*|int[ée]grale)|4k|vostf?r?|imax|director.?s cut|\d+(e|ème|th)? anni\S*)\b/gi, ' ').replace(/\s+/g, ' ').replace(/[\s:–-]+$/, '').trim();
const parts = (t) => String(t || '').split(/\s*[:–—]\s*|\s+-\s+/).filter(Boolean);
// Même suite de mots utiles ; un numéro d'épisode en plus est toléré s'il reste le sous-titre (« 1 - La Communauté de l'anneau »)
function pareil(a, b) {
  const A = mots(a), B = mots(b).filter((x) => !ANNEE.test(x) || A.includes(x));
  if (!A.length || !B.length) return plat(a) === plat(b) && !!plat(a);
  if (A.join(' ') === B.join(' ')) return true;
  const n = (l) => l.filter((x) => !NUM.test(x));
  return A.length >= 3 && n(A).length >= 3 && n(A).join(' ') === n(B).join(' ') && (A.filter((x) => NUM.test(x)).join() === '' || B.filter((x) => NUM.test(x)).join() === '') && parts(a).length > 1;
}
/* true : c'est ce film ; texte : séance groupée (trilogie, marathon) qui le contient ; false sinon.
   Un titre que l'API a déjà relié à un autre film TMDB n'est repris que si le titre publié par le cinéma est clairement le nôtre. */
export function memeFilm(film, m) {
  const ours = [film.title, film.original].filter(Boolean), raw = [m.rawTitle, m.title, m.originalTitle].filter(Boolean);
  if (m.tmdbId && m.tmdbId !== film.id) {
    const direct = [m.title, m.originalTitle].some((t) => t && ours.some((o) => pareil(o, t)));
    return !direct && !!m.rawTitle && ours.some((o) => parts(o).length > 1 && pareil(o, m.rawTitle));
  }
  if (ours.some((o) => raw.some((t) => pareil(o, t) || pareil(o, netTitre(t))))) return true;
  // Sous-titre seul : « La Communauté de l'anneau »
  for (const o of ours) { const sub = parts(o).slice(1).join(' '); if (mots(sub).length >= 2 && raw.some((t) => pareil(sub, t) || pareil(sub, netTitre(t)))) return true; }
  for (const o of ours) { const head = parts(o)[0]; if (parts(o).length > 1 && mots(head).length >= 2) { const t = raw.find((x) => LOT.test(plat(x)) && mots(head).every((w) => mots(x).includes(w))); if (t) return m.title || t; } }
  return false;
}
/* Durée de vie du cache, en secondes. La semaine de cinéma va du mercredi au mardi ; sa grille sort surtout du lundi au mercredi.
   Semaine en cours : la grille est complète, un jour suffit. Au-delà : incomplète, on reprend plus souvent, surtout quand les grilles sortent. */
export function fraicheur(day, now) {
  const dow = new Date(now.slice(0, 10) + 'T00:00Z').getUTCDay(), reste = (2 - dow + 7) % 7; // jours avant mardi inclus
  const fin = new Date(Date.parse(now.slice(0, 10) + 'T00:00Z') + reste * 864e5).toISOString().slice(0, 10);
  if (day && day <= fin) return 24 * 3600;
  return (dow >= 1 && dow <= 3 ? 6 : 14) * 3600;
}
