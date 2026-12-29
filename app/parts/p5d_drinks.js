/* ---------------- Drinks ----------------
 * Siden viser KUN drinks. Til en fest kan man udvaelge nogle af dem og slaa
 * »Vis kun de udvalgte« til - saa er resten vaek fra siden, til man selv
 * viser alle igen.
 *
 * Udvalget er ét faelles item: kind `drinksvalg`, id DRINKS_ID,
 *   { ids: [opskrift-id], kunUdvalgte }
 * Det ligger paa serveren og ikke i browseren: man vaelger paa sin telefon og
 * viser det paa en tablet i stuen. */
const DRINKS_ID = 'drinks-udvalg';
const DRINK_RE = /\b(drinks?|cocktails?|mocktails?)\b/;
/* En kategori, man selv har sat, afgoer det. Uden kategori spoerges maerkerne;
 * titlen er bevidst ikke med ("Drinksnitter" og "Cocktailpølser" er mad). */
function erDrink(r) {
  if (!r) return false;
  if (/^drik|drink|cocktail|mocktail/.test(normName(r.category))) return true;
  return (r.tags || []).some(t => DRINK_RE.test(normName(t)));
}
const drinksValg = () => K('drinksvalg').find(x => x.id === DRINKS_ID) || { ids: [], kunUdvalgte: false };
/* rene funktioner (tests/drinks): slettede opskrifter taeller ikke med */
function drinksVist(alle, valg, q) {
  const valgt = new Set(valg.ids || []);
  const soeg = normName(q);
  return alle.filter(r => valg.kunUdvalgte ? valgt.has(r.id) : !soeg ||
    normName([r.title, (r.tags || []).join(' '), (r.ingredients || []).join(' ')].join(' ')).includes(soeg));
}
const drinksUdvalgte = (alle, valg) => alle.filter(r => (valg.ids || []).includes(r.id));

async function gemDrinksValg(patch) {
  const valg = Object.assign({ createdAt: new Date().toISOString() }, drinksValg(), patch, { id: DRINKS_ID, kind: 'drinksvalg' });
  const gemt = saveItem(valg, true);       // S.items er opdateret med det samme
  render();
  await gemt;
}
/* Udvalget kan vaere rettet paa en anden enhed siden login. Hoejst hvert 10.
 * sekund, og et svar, der er aeldre end det, vi selv har rettet imens, vinder ikke. */
async function hentDrinksValg() {
  if (Date.now() - (S._drinksHentet || 0) < 10000) return;
  S._drinksHentet = Date.now();
  let ny;
  try { ny = ((await api('/api/items?kind=drinksvalg')).items || []).find(x => x.id === DRINKS_ID); }
  catch (e) { return; /* uden net: vis det, vi har */ }
  if (!ny || String(ny.updatedAt || '') <= String(drinksValg().updatedAt || '')) return;
  S.items = S.items.filter(x => x.id !== DRINKS_ID).concat(ny);
  reindex();
  if (S.view === 'drinks') render();
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && S.me && S.view === 'drinks') hentDrinksValg();
});

RENDER.drinks = () => {
  const alle = K('recipe').filter(erDrink).sort((a, b) => cmpTekst(a.title, b.title));
  const valg = drinksValg();
  const udvalgte = drinksUdvalgte(alle, valg);
  const kun = !!valg.kunUdvalgte;
  const list = drinksVist(alle, valg, S.drinksQ);
  const vist = list.slice(0, S.drinksLimit || REC_SIDE);
  const pick = r => {
    const paa = (valg.ids || []).includes(r.id);
    return `<button class="btn small drinkvalg${paa ? ' primary' : ''}" data-drink="${r.id}" aria-pressed="${paa}">${paa ? '✓ Udvalgt' : '+ Udvælg'}</button>`;
  };
  if (kun) {
    return pageHead('Aftenens drinks', `${udvalgte.length} ${udvalgte.length === 1 ? 'drink' : 'drinks'} at vælge imellem`,
        '<button class="btn" id="drinksAlle">Vis alle drinks</button>') +
      (vist.length ? `<div class="recgrid drinksfest">${vist.map(r => recipeCardHtml(r)).join('')}</div>`
        : '<p class="muted" style="margin-top:26px">Ingen af de udvalgte drinks findes længere. Vis alle drinks, og vælg nogle nye.</p>') +
      drinksFlereHtml(vist, list);
  }
  return pageHead('Drinks', `${alle.length} drinks${udvalgte.length ? ` · ${udvalgte.length} udvalgt` : ''}`,
      `<button class="btn" id="drinkNy">➕ Ny drink</button>
       ${udvalgte.length ? '<button class="btn" id="drinksRyd">Ryd udvalget</button>' : ''}
       <button class="btn primary" id="drinksKun" ${udvalgte.length ? '' : 'disabled'}>🍸 Vis kun de udvalgte${udvalgte.length ? ` (${udvalgte.length})` : ''}</button>`) +
    (alle.length ? `
  <div class="rowflex" style="margin-top:10px">
    <input id="drinksSoeg" placeholder="🔍 Søg i navn, ingredienser og tags…" value="${esc(S.drinksQ || '')}" style="min-width:0;flex:1;max-width:380px">
  </div>
  <p class="small muted" style="margin:10px 0 0">Skal der være fest? Udvælg de drinks, I kan lave, og vis kun dem.</p>
  ${vist.length ? `<div class="recgrid">${vist.map(r => recipeCardHtml(r, false, pick(r))).join('')}</div>`
    : '<p class="muted" style="margin-top:26px">Ingen drinks matcher.</p>'}
  ${drinksFlereHtml(vist, list)}`
    : `<div class="panelbox center" style="padding:40px">
      <div style="font-size:40px">🍸</div>
      <h2 style="margin-top:8px">Ingen drinks endnu</h2>
      <p class="muted">Her vises opskrifter i kategorien Drikkevarer og opskrifter med tagget »drink« eller »cocktail«.</p></div>`);
};
function drinksFlereHtml(vist, list) {
  return vist.length < list.length ? `<div class="loadmore">
    <button class="btn" id="drinksFlere">Vis flere (${vist.length} af ${list.length})</button></div>` : '';
}
RENDER.drinks_bind = () => {
  hentDrinksValg();
  const paa = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
  const skift = kunUdvalgte => {
    S.drinksQ = ''; S.drinksLimit = REC_SIDE;
    gemDrinksValg({ kunUdvalgte });
    window.scrollTo(0, 0);
  };
  paa('#drinksKun', () => skift(true));
  paa('#drinksAlle', () => skift(false));
  paa('#drinksFlere', () => { S.drinksLimit = (S.drinksLimit || REC_SIDE) + REC_SIDE; render(); });
  paa('#drinksRyd', async () => {
    if (await confirmBox('Ryd udvalget? Opskrifterne røres ikke.', 'Ryd')) gemDrinksValg({ ids: [] });
  });
  paa('#drinkNy', () => {
    const kat = (app().categories || []).find(c => erDrink({ category: c }));
    recipeModal(null, kat ? { category: kat } : { tags: ['drink'] });
  });
  const soeg = $('#drinksSoeg');
  if (soeg) soeg.oninput = () => {
    S.drinksQ = soeg.value;
    clearTimeout(S._drinksT);
    S._drinksT = setTimeout(() => {
      if (S.view !== 'drinks') return;
      S.drinksLimit = REC_SIDE;
      render();
      const el = $('#drinksSoeg');
      if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
    }, 250);
  };
  $$('[data-drink]').forEach(b => b.onclick = e => {
    e.stopPropagation();                     // ellers aabner kortet opskriften
    const id = b.dataset.drink;
    const ids = drinksValg().ids || [];
    gemDrinksValg({ ids: ids.includes(id) ? ids.filter(x => x !== id) : ids.concat(id) });
  });
  bindStarPickers();
  bindRecipeCards();
};
