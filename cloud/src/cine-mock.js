// Réponses simulées, uniquement en local (CINE_MOCK=1) : jamais activées sur le site déployé.
const shift = (d, n) => new Date(Date.parse(d + 'T00:00Z') + n * 864e5).toISOString().slice(0, 10);
const FILMS = Array.from({ length: 12 }, (_, i) => ({
  id: i + 1, title: ['Film simulé A', 'Film simulé B', 'Un titre simulé vraiment très long pour vérifier la mise en page'][i] || 'Film simulé ' + (i + 1), original_title: 'Mock ' + (i + 1),
  release_date: i > 8 ? '2027-0' + (i - 7) + '-12' : `202${6 - (i % 4)}-0${1 + (i % 9)}-08`, poster_path: null, backdrop_path: null, runtime: 95 + i * 5, popularity: 9, vote_average: 7.3, vote_count: 200,
  overview: 'Synopsis simulé, assez long pour occuper plusieurs lignes sur un téléphone. '.repeat(4), genres: [{ name: 'Drame' }, { name: 'Aventure' }],
  credits: { crew: [{ job: 'Director', name: 'Réalisatrice simulée' }], cast: ['Une', 'Deux', 'Trois', 'Quatre', 'Cinq'].map((n) => ({ name: 'Actrice ' + n, character: 'Rôle ' + n, profile_path: null })) },
  videos: { results: [{ site: 'YouTube', type: 'Trailer', key: 'simulation1' }] },
}));
export function mockTmdb(path, params) {
  const id = /^\/movie\/(\d+)$/.exec(path)?.[1];
  if (id) { const f = FILMS.find((x) => x.id === +id); if (!f) throw Object.assign(new Error('Film introuvable'), { status: 404 }); return f; }
  if (params.page > 1) return { results: [] };
  const up = path.endsWith('upcoming');
  return { results: FILMS.filter((f) => (params.query ? f.title.toLowerCase().includes(params.query.toLowerCase()) : up === (f.id > 9))) };
}
// Même format que la réponse d'AlloCiné (une page)
export function mockProgramme(id, day) {
  const n = Math.round((Date.parse(day) - Date.parse(new Date().toISOString().slice(0, 10))) / 864e5), num = +id.slice(1), out = [];
  for (const f of FILMS.slice(0, 8)) {
    if ((f.id + num) % 3 < 1 || (f.id === 2 && n !== 6) || n === 3) continue;
    const st = (h, i, v) => ({ internalId: f.id * 1e4 + n * 100 + i, startsAt: (h < '03' ? shift(day, 1) : day) + 'T' + h + ':00', diffusionVersion: v, tags: v === 'ORIGINAL' ? ['Localization.Subtitle.French'] : ['Format.Projection.Digital'], experience: i === 1 ? ['IMAX'] : null, data: { ticketing: [{ urls: ['https://example.com/reserver'], type: 'DESKTOP', provider: 'default' }] } });
    out.push({ movie: { internalId: 900 + f.id, title: f.title, originalTitle: f.original_title, runtime: '1h 40min', genres: [{ translate: 'Drame' }], data: { productionYear: +f.release_date.slice(0, 4) }, releases: [], credits: [] }, showtimes: { multiple: [st('14:00', 0, 'LOCAL')], original_st: [st('21:45', 1, 'ORIGINAL'), st('00:01', 2, 'ORIGINAL')] } });
  }
  return { error: !out.length, nextDate: out.length ? null : shift(day, 1), results: out, pagination: { totalPages: out.length ? 1 : 0 } };
}
