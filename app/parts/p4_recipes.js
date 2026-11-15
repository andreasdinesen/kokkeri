/* ---------------- Opskrifter ---------------- */

/* Hvor mange kort der tegnes ad gangen (resten hentes med "Vis flere"
 * eller naar bunden kommer i syne). */
const REC_SIDE = 60;

const cmpTekst = (a, b) => String(a || '').localeCompare(String(b || ''), 'da');
const nyestFoerst = (a, b) => cmpTekst(b.createdAt, a.createdAt);
const SORTERINGER = {
  nyeste:  { navn: '🕒 Nyeste først', fn: nyestFoerst },
  stjerner:{ navn: '★ Flest stjerner', fn: (a, b) => (b.rating || 0) - (a.rating || 0) || nyestFoerst(a, b) },
  faerrest:{ navn: '☆ Færrest stjerner', fn: (a, b) => (a.rating || 0) - (b.rating || 0) || nyestFoerst(a, b) },
  titel:   { navn: '🔤 Titel A–Å', fn: (a, b) => cmpTekst(a.title, b.title) },
  tid:     { navn: '⏱ Korteste tid', fn: (a, b) => (recipeTotalMin(a) || 1e9) - (recipeTotalMin(b) || 1e9) || nyestFoerst(a, b) },
  /* Opskrifter uden kogebog/forfatter havner sidst - ikke foerst, som tom streng ville */
  bog:     { navn: '📚 Kogebog A–Å', fn: (a, b) => (!a.book - !b.book) || cmpTekst(a.book, b.book) || bogSideTal(a) - bogSideTal(b) || cmpTekst(a.title, b.title) },
  forfatter:{ navn: '✍️ Forfatter A–Å', fn: (a, b) => (!a.bookAuthor - !b.bookAuthor) || cmpTekst(a.bookAuthor, b.bookAuthor) || cmpTekst(a.book, b.book) || bogSideTal(a) - bogSideTal(b) || cmpTekst(a.title, b.title) }
};

function starsHtml(rating) {
  const r = rating || 0;
  return `<span class="stars">${[1, 2, 3, 4, 5].map(i => `<span class="${i <= r ? '' : 'off'}">★</span>`).join('')}</span>`;
}

/* Klikbare stjerner - bruges baade paa kortet og paa detaljesiden, saa en
 * opskrift kan vurderes uden at aabne den. `data-ratefor` baerer opskriftens id. */
function starsPickHtml(r) {
  return `<span class="stars pick" data-ratefor="${r.id}" title="Giv stjerner">${
    [1, 2, 3, 4, 5].map(i => `<span data-star="${i}" class="${i <= (r.rating || 0) ? '' : 'off'}">★</span>`).join('')
  }</span>`;
}
async function bindStarPickers() {
  $$('[data-ratefor] [data-star]').forEach(s => s.onclick = async e => {
    e.stopPropagation();                     // ellers aabner kortet opskriften
    const id = s.parentElement.dataset.ratefor;
    const r = recipeById(id);
    if (!r) return;
    const v = +s.dataset.star;
    r.rating = r.rating === v ? 0 : v;       // klik paa samme stjerne rydder
    await saveItem(r, true);
    render();
  });
}

function recipeCardHtml(r, medKatVaelger) {
  const time = recipeTotalMin(r);
  /* Bogen vises kun, naar man sorterer eller filtrerer paa den - ellers fylder
   * den paa hvert eneste kort */
  const f = S.recFilter || {};
  const visBog = r.book && (f.sort === 'bog' || f.sort === 'forfatter' || f.bog);
  const cats = app().categories || [];
  const src = imageSrcOrRemote(r);
  return `<div class="reccard" data-rec="${r.id}">
    <div class="recimg">${src ? `<img src="${esc(src)}" alt="" loading="lazy">` : '🍽️'}</div>
    <div class="recbody">
      <div class="rectitle">${r.favorite ? '⭐ ' : ''}${r.toTry ? '🔖 ' : ''}${r.shareToken ? '🔗 ' : ''}${esc(r.title || '(uden titel)')}</div>
      <div class="recmeta">
        ${r.category ? `<span>${esc(r.category)}</span>` : ''}
        ${time ? `<span>⏱ ${fmtMin(time)}</span>` : ''}
        ${starsPickHtml(r)}
      </div>
      ${visBog ? `<div class="recmeta small muted">📚 ${esc(bogTekst(r, f.sort === 'forfatter'))}</div>` : ''}
      ${medKatVaelger ? `<select class="katpick" data-katfor="${r.id}" title="Sæt kategori">
        <option value="">Vælg kategori …</option>
        ${cats.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}
      </select>` : ''}
    </div>
  </div>`;
}
function bindRecipeCards() {
  $$('.reccard[data-rec]').forEach(c => c.onclick = () => goto('recipeDetail', c.dataset.rec));
}

/* ---------------- filter-panelet ----------------
 * Soegefeltet staar ALTID frit - det er det, man bruger mest. Resten (sortering,
 * vurdering, kilde, favoritter, kategorier) ligger i et foldeligt panel, saa
 * raekken ikke fylder tre linjer paa en telefon, foer man ser en eneste opskrift.
 * Sammendraget paa den lukkede linje viser, hvad der er slaaet til - ellers
 * kunne man sidde med et skjult filter og undre sig over, at halvdelen mangler. */
function aktiveFiltre(f) {
  const ud = [];
  if (f.fav) ud.push('⭐ Favoritter');
  if (f.vilProeve) ud.push('🔖 Skal prøves');
  if (f.delte) ud.push('🔗 Delte');
  if (f.frokost) ud.push('🥪 Frokost');
  if (f.noCat) ud.push('🏷️ Uden kategori');
  else if (f.category) ud.push(f.category);
  if (f.minStars) ud.push('★'.repeat(f.minStars) + ' og op');
  if (f.kilde) ud.push(f.kilde);
  if (f.bog) ud.push((f.bog.startsWith('forf:') ? '✍️ ' : '📚 ') + f.bog.slice(f.bog.indexOf(':') + 1));
  return ud;
}
function filterPanelHtml(f, cats, udenKat) {
  const aktive = aktiveFiltre(f);
  const aaben = S.filterOpen === undefined ? !smalSkaerm() : S.filterOpen;
  const kilder = kildeListeCached();
  const boeger = bogListeCached();
  return `<details class="panelbox filterbox" id="filterBox"${aaben ? ' open' : ''}>
    <summary><span class="ftitel">⚙️ Filtre</span>
      ${aktive.length
        ? aktive.map(a => `<span class="chip on">${esc(a)}</span>`).join('')
        : '<span class="muted small">– viser alle opskrifter</span>'}
      ${f.sort !== 'nyeste' ? `<span class="chip">${esc(SORTERINGER[f.sort].navn)}</span>` : ''}
    </summary>
    <div class="rowflex" style="margin-top:10px">
      <select id="recSort" title="Sortering">
        ${Object.entries(SORTERINGER).map(([k, s]) => `<option value="${k}"${f.sort === k ? ' selected' : ''}>${s.navn}</option>`).join('')}
      </select>
      <select id="recMinStars" title="Vis kun opskrifter med mindst så mange stjerner">
        <option value="0">★ Alle vurderinger</option>
        ${[1, 2, 3, 4, 5].map(i => `<option value="${i}"${f.minStars === i ? ' selected' : ''}>${'★'.repeat(i)} og op</option>`).join('')}
      </select>
      ${kilder.length ? `<select id="recSource" title="Vis kun opskrifter fra ét site">
        <option value="">🌐 Alle kilder</option>
        ${kilder.map(k => `<option value="${esc(k.vaert)}"${f.kilde === k.vaert ? ' selected' : ''}>${esc(k.vaert)} (${k.n})</option>`).join('')}
      </select>` : ''}
      ${boeger.boeger.length ? `<select id="recBook" title="Vis kun opskrifter fra én kogebog eller forfatter">
        <option value="">📚 Alle kogebøger</option>
        <optgroup label="Kogebøger">
          ${boeger.boeger.map(b => `<option value="bog:${esc(b.bog)}"${f.bog === 'bog:' + b.bog ? ' selected' : ''}>${esc(b.bog)} (${b.n})</option>`).join('')}
        </optgroup>
        ${boeger.forfattere.length ? `<optgroup label="Forfattere">
          ${boeger.forfattere.map(a => `<option value="forf:${esc(a.navn)}"${f.bog === 'forf:' + a.navn ? ' selected' : ''}>${esc(a.navn)} (${a.n})</option>`).join('')}
        </optgroup>` : ''}
      </select>` : ''}
      ${aktive.length ? '<button class="btn small" id="recFilterClear">Ryd filtre</button>' : ''}
    </div>
    <div class="rowflex" style="margin-top:10px">
      <span class="chip chipbtn${f.fav ? ' sel' : ''}" id="recFav">⭐ Favoritter</span>
      <span class="chip chipbtn${f.vilProeve ? ' sel' : ''}" id="recTry"
        title="Opskrifter du har sat til side for at prøve en dag">🔖 Skal prøves (${vilProeveAntal()})</span>
      ${delteAntal() || f.delte ? `<span class="chip chipbtn${f.delte ? ' sel' : ''}" id="recShared"
        title="Opskrifter der har et offentligt link">🔗 Delte (${delteAntal()})</span>` : ''}
      <span class="chip chipbtn${f.frokost ? ' sel' : ''}" id="recFrokost"
        title="Frokost, madpakker, sandwich, brunch og lette retter - paa tvaers af kategorier">🥪 Frokost (${frokostAntal()})</span>
      ${cats.map(c => `<span class="chip chipbtn${!f.noCat && f.category === c ? ' sel' : ''}" data-cat="${esc(c)}">${esc(c)}</span>`).join('')}
      ${udenKat ? `<span class="chip chipbtn${f.noCat ? ' sel' : ''}" id="recNoCat"
        title="Opskrifter der mangler en kategori">🏷️ Uden kategori (${udenKat})</span>` : ''}
    </div>
  </details>`;
}

/* Antal opskrifter med et offentligt delings-link. */
function delteAntal() {
  return K('recipe').reduce((a, r) => a + (r.shareToken ? 1 : 0), 0);
}
/* Antal "skal prøves"-opskrifter til chippen. Et rent boolsk opslag - behoever
 * ikke cache som frokost-tallet, der koerer regexper over hele biblioteket. */
function vilProeveAntal() {
  return K('recipe').reduce((a, r) => a + (r.toTry ? 1 : 0), 0);
}
/* Antal frokost-opskrifter. Caches som kilderne - erFrokost koerer over hele
 * biblioteket, og chippen tegnes ved hvert tastetryk i soegefeltet. */
function frokostAntal() {
  const noegle = K('recipe').length;
  if (S._frokostAntal === undefined || S._frokostNoegle !== noegle) {
    S._frokostAntal = K('recipe').reduce((a, r) => a + (erFrokost(r) ? 1 : 0), 0);
    S._frokostNoegle = noegle;
  }
  return S._frokostAntal;
}
/* Boeger og forfattere - caches paa antal opskrifter OG antal med en bog,
 * saa en netop tilfoejet kogebog dukker op uden at antallet af opskrifter
 * aendrer sig (redigering af en eksisterende opskrift). */
function bogListeCached() {
  const noegle = K('recipe').length + ':' + K('recipe').reduce((a, r) => a + (r.book ? 1 : 0) + (r.bookAuthor ? 1 : 0), 0);
  if (!S._boeger || S._boegerNoegle !== noegle) {
    S._boeger = { boeger: bogListe(), forfattere: forfatterListe() };
    S._boegerNoegle = noegle;
  }
  return S._boeger;
}
/* Kilde-listen gaar gennem hele biblioteket - caches som frokost-tallet. */
function kildeListeCached() {
  const noegle = K('recipe').length;
  if (!S._kilder || S._kilderNoegle !== noegle) {
    S._kilder = kildeListe();
    S._kilderNoegle = noegle;
  }
  return S._kilder;
}
/* ---------------- "Hvad kan jeg lave?" ----------------
 * Raavare-chips bygget af biblioteket selv (se raavareListe() i p1b). Tallene
 * caches: 20 grupper x tusindvis af opskrifter maa ikke koeres ved hver render. */
function raavareListeCached() {
  const noegle = K('recipe').length + '|' + (S.hydrated ? 1 : 0);
  if (!S._raaListe || S._raaListeNoegle !== noegle) {
    S._raaListe = raavareListe();
    S._raaListeNoegle = noegle;
  }
  return S._raaListe;
}
function raavarePanelHtml(valgte, medAlle, antal) {
  const valgtNavne = new Set(S.recFilter.raavarer || []);
  const aaben = valgtNavne.size > 0 || S.raaOpen;
  /* Ingredienserne kommer foerst med, naar hydreringen er faerdig (login henter
   * kun kort-felterne) - ellers ville alle grupper staa med 0. */
  const indhold = !S.hydrated
    ? '<p class="muted small" style="margin:8px 0 0">Henter opskrifternes ingredienser …</p>'
    : `<div class="rowflex" style="margin-top:10px">
        ${raavareListeCached().map(g => `<span class="chip chipbtn${valgtNavne.has(g.navn) ? ' sel' : ''}" data-raa="${esc(g.navn)}">
          ${esc(g.navn)} <span class="muted">${g.n}</span></span>`).join('')}
        ${[...valgtNavne].filter(n => !RAAVARE_GRUPPER.some(g => g[0] === n))
          .map(n => `<span class="chip chipbtn sel" data-raa="${esc(n)}">${esc(n)} ✕</span>`).join('')}
      </div>
      <div class="rowflex" style="margin-top:10px">
        <input id="raaFri" placeholder="anden råvare, fx porrer …" style="max-width:220px">
        <button class="btn small" id="raaAdd">Tilføj</button>
        ${valgtNavne.size ? '<button class="btn small" id="raaRyd">Ryd valg</button>' : ''}
      </div>
      ${valgte.length ? `<p class="small" style="margin:10px 0 0">
        <b>${medAlle}</b> ${medAlle === 1 ? 'opskrift har' : 'opskrifter har'} alle ${valgte.length}
        ${valgte.length === 1 ? 'råvare' : 'råvarer'} · <b>${antal}</b> har mindst én.
        ${medAlle ? '' : ' <span class="muted">Prøv at fjerne en råvare.</span>'}</p>` : ''}`;
  return `<details class="panelbox raabox"${aaben ? ' open' : ''} id="raaBox" style="margin:12px 0 0;padding:12px 14px">
    <summary style="cursor:pointer;font-weight:600">🍳 Hvad kan jeg lave?
      ${valgtNavne.size ? `<span class="chip on">${valgtNavne.size} valgt</span>`
        : '<span class="muted small" style="font-weight:400">– vælg de råvarer du har</span>'}</summary>
    ${indhold}</details>`;
}
function bindRaavarePanel() {
  const box = $('#raaBox');
  if (!box) return;
  box.ontoggle = () => {
    S.raaOpen = box.open;
    /* ingredienserne skal vaere hentet, foer chippene kan taelle rigtigt */
    if (box.open && !S.hydrated) hydrateItems().then(() => { if (S.view === 'recipes') render(); });
  };
  const vaelg = navn => {
    const nu = new Set(S.recFilter.raavarer || []);
    nu.has(navn) ? nu.delete(navn) : nu.add(navn);
    S.recFilter.raavarer = [...nu];
    S.recLimit = REC_SIDE;
    S.raaOpen = true;
    render();
  };
  $$('[data-raa]').forEach(c => c.onclick = () => vaelg(c.dataset.raa));
  const fri = $('#raaFri'), add = $('#raaAdd');
  if (add) {
    const tilfoej = () => {
      const t = fri.value.trim();
      if (t.length < 3) return toast('Skriv mindst 3 bogstaver', true);
      vaelg(t);
    };
    add.onclick = tilfoej;
    fri.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); tilfoej(); } };
  }
  const ryd = $('#raaRyd');
  if (ryd) ryd.onclick = () => { S.recFilter.raavarer = []; S.recLimit = REC_SIDE; render(); };
}

RENDER.recipes = () => {
  const f = S.recFilter;
  const cats = app().categories || [];
  let list = K('recipe').slice();
  if (f.fav) list = list.filter(r => r.favorite);
  if (f.vilProeve) list = list.filter(r => r.toTry);
  if (f.delte) list = list.filter(r => r.shareToken);
  /* noCat er sit eget flag - tom streng kan ikke bruges, da den betyder "intet filter" */
  if (f.noCat) list = list.filter(r => !r.category);
  else if (f.category) list = list.filter(r => r.category === f.category);
  if (f.q) {
    const q = normName(f.q);
    list = list.filter(r =>
      normName(r.title).includes(q) ||
      normName((r.tags || []).join(' ')).includes(q) ||
      normName((r.book || '') + ' ' + (r.bookAuthor || '')).includes(q) ||
      normName((r.ingredients || []).join(' ')).includes(q));
  }
  if (f.minStars) list = list.filter(r => (r.rating || 0) >= f.minStars);
  if (f.kilde) list = list.filter(r => recipeHost(r) === f.kilde);
  if (f.bog) {
    const navn = f.bog.slice(f.bog.indexOf(':') + 1);
    list = f.bog.startsWith('forf:')
      ? list.filter(r => String(r.bookAuthor || '').trim() === navn)
      : list.filter(r => String(r.book || '').trim() === navn);
  }
  if (f.frokost) list = list.filter(erFrokost);
  /* "Hvad kan jeg lave?": behold opskrifter med mindst én af raavarerne, og
   * laeg dem med FLEST traef oeverst - den valgte sortering afgoer inden for
   * hver gruppe. Ingredienserne findes kun paa fuldt hentede opskrifter, saa
   * bindingen nedenfor sikrer, at hydreringen er faerdig, foer man kan vaelge. */
  const raa = valgteRaavarer();
  const traef = new Map();
  if (raa.length) {
    for (const r of list) traef.set(r.id, raavareTraef(r, raa));
    list = list.filter(r => traef.get(r.id) > 0);
  }
  const sorter = SORTERINGER[f.sort] ? SORTERINGER[f.sort].fn : SORTERINGER.nyeste.fn;
  list.sort(raa.length ? (a, b) => (traef.get(b.id) - traef.get(a.id)) || sorter(a, b) : sorter);
  const medAlle = raa.length ? list.filter(r => traef.get(r.id) === raa.length).length : 0;
  const udenKat = K('recipe').filter(r => !r.category).length;
  /* Vis kun et vindue ad gangen: 5000 kort paa én gang er 5000 DOM-noder,
   * og gridet bygges forfra ved hvert tastetryk i soegefeltet. */
  const vist = list.slice(0, S.recLimit || REC_SIDE);

  return pageHead('Opskrifter', `${K('recipe').length} opskrifter i biblioteket`,
      `<button class="btn" id="recNew">➕ Ny opskrift</button>
       <button class="btn" id="recSiteImport">📚 Masse-import</button>
       <button class="btn" id="recScan">📷 Scan</button>
       <button class="btn primary" id="recImport">🌐 Importér fra URL</button>`) + `
  <div class="rowflex">
    <input id="recSearch" placeholder="🔍 Søg i titel, ingredienser og tags…" value="${esc(f.q)}" style="min-width:0;flex:1;max-width:380px">
  </div>
  ${filterPanelHtml(f, cats, udenKat)}
  ${raavarePanelHtml(raa, medAlle, list.length)}
  ${f.noCat ? `<p class="small muted" style="margin:10px 0 0">
    Vælg en kategori direkte på kortet – den gemmes med det samme.</p>` : ''}
  <div id="crawlBanner">${crawlBannerHtml()}</div>
  ${list.length ? `<div class="recgrid">${vist.map(r => recipeCardHtml(r, f.noCat)).join('')}</div>
    ${vist.length < list.length ? `<div class="loadmore">
      <button class="btn" id="recMore">Vis flere (${vist.length} af ${list.length})</button></div>` : ''}`
    : '<p class="muted" style="margin-top:26px">Ingen opskrifter matcher.</p>'}`;
};
RENDER.recipes_bind = () => {
  $('#recNew').onclick = () => recipeModal(null);
  $('#recImport').onclick = importUrlModal;
  $('#recScan').onclick = scanRecipeModal;
  $('#recSiteImport').onclick = siteImportModal;
  bindCrawlBanner();
  /* et nyt filter betyder en ny liste - start vinduet forfra */
  const omTegn = () => { S.recLimit = REC_SIDE; render(); };
  const search = $('#recSearch');
  search.oninput = () => {
    S.recFilter.q = search.value;
    clearTimeout(search._h);
    search._h = setTimeout(() => { const v = search.value; omTegn(); const el = $('#recSearch'); el.focus(); el.setSelectionRange(v.length, v.length); }, 250);
  };
  $('#recSort').onchange = e => { S.recFilter.sort = e.target.value; lsSet('kk_recsort', e.target.value); omTegn(); };
  $('#recMinStars').onchange = e => { S.recFilter.minStars = +e.target.value || 0; lsSet('kk_recminstars', S.recFilter.minStars); omTegn(); };
  const kilde = $('#recSource');
  if (kilde) kilde.onchange = e => { S.recFilter.kilde = e.target.value; omTegn(); };
  const bog = $('#recBook');
  if (bog) bog.onchange = e => { S.recFilter.bog = e.target.value; omTegn(); };
  const fbox = $('#filterBox');
  if (fbox) fbox.ontoggle = () => { S.filterOpen = fbox.open; lsSet('kk_filteropen', fbox.open ? '1' : '0'); };
  const ryd = $('#recFilterClear');
  if (ryd) ryd.onclick = () => {
    Object.assign(S.recFilter, { category: '', noCat: false, fav: false, vilProeve: false, delte: false, minStars: 0, kilde: '', bog: '', frokost: false });
    lsSet('kk_recminstars', 0);
    omTegn();
  };
  $('#recFav').onclick = () => { S.recFilter.fav = !S.recFilter.fav; omTegn(); };
  $('#recTry').onclick = () => { S.recFilter.vilProeve = !S.recFilter.vilProeve; omTegn(); };
  const delte = $('#recShared');
  if (delte) delte.onclick = () => { S.recFilter.delte = !S.recFilter.delte; omTegn(); };
  const frok = $('#recFrokost');
  if (frok) frok.onclick = () => { S.recFilter.frokost = !S.recFilter.frokost; omTegn(); };
  $$('[data-cat]').forEach(c => c.onclick = () => {
    S.recFilter.noCat = false;
    S.recFilter.category = S.recFilter.category === c.dataset.cat ? '' : c.dataset.cat;
    omTegn();
  });
  const noCat = $('#recNoCat');
  if (noCat) noCat.onclick = () => {
    S.recFilter.noCat = !S.recFilter.noCat;
    S.recFilter.category = '';
    omTegn();
  };
  /* "Vis flere" - baade som knap og automatisk naar den kommer i syne */
  const more = $('#recMore');
  if (more) {
    const hentFlere = () => { S.recLimit = (S.recLimit || REC_SIDE) + REC_SIDE; render(); };
    more.onclick = hentFlere;
    if (window.IntersectionObserver) {
      const io = new IntersectionObserver(e => { if (e[0].isIntersecting) { io.disconnect(); hentFlere(); } },
        { rootMargin: '400px' });
      io.observe(more);
    }
  }
  bindStarPickers();
  bindRaavarePanel();
  /* saet kategori direkte fra kortet - ét klik pr. opskrift i stedet for
   * at aabne og gemme hver enkelt */
  $$('[data-katfor]').forEach(sel => {
    sel.onclick = e => e.stopPropagation();      // ellers aabner kortet opskriften
    sel.onchange = async () => {
      const r = recipeById(sel.dataset.katfor);
      if (!r || !sel.value) return;
      r.category = sel.value;
      r.catChecked = true;                        // et bevidst valg - ikke gæt igen
      await saveItem(r, true);
      toast(`${r.title} → ${sel.value}`);
      render();
    };
  });
  bindRecipeCards();
};

/* ---------------- detalje ---------------- */
/* goer tidsangivelser i fremgangsmaaden klikbare -> starter en timer.
 * Forstaar: "45 min" · "1,5 time" (dansk decimalkomma) · "1½ time" ·
 * "1 time og 30 minutter" · "20-30 minutter" (tager den NEDRE graense, saa
 * maden ikke brænder på - man kan altid trykke +1 min).
 * Fælden var et regex paa `(\d+)`: i "1,5 time" fangede det kun "5" og
 * lavede en timer paa 5 TIMER. */
const TIMER_FRAC = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3 };
function timeTextToMin(tal, enhed, ekstraMin) {
  const s = String(tal).replace(/\s+/g, '');
  const f = s.match(/^(\d*)([½¼¾⅓⅔])$/);
  const v = f ? (f[1] ? +f[1] : 0) + TIMER_FRAC[f[2]] : num(s);
  const erTime = /^tim/i.test(enhed);
  return Math.round(erTime ? v * 60 + (+ekstraMin || 0) : v);
}
function linkifyTimers(escapedText) {
  const re = /(\d+(?:[.,]\d+)?\s*[½¼¾⅓⅔]?|[½¼¾⅓⅔])\s*(?:[-–]\s*\d+(?:[.,]\d+)?\s*)?(timers|timer|timen|time|minutters|minutter|minut|min)\.?(?![a-zæøåA-ZÆØÅ])(?:\s*(?:og\s+)?(\d+)\s*(?:minutter|minut|min)\.?(?![a-zæøåA-ZÆØÅ]))?/gi;
  return escapedText.replace(re, (m, tal, enhed, ekstraMin) => {
    const mins = timeTextToMin(tal, enhed, ekstraMin);
    if (!mins || mins > 24 * 60) return m;
    return `<span class="inline-timer" data-min="${mins}" title="Start en timer på ${fmtMin(mins)}">⏱ ${m}</span>`;
  });
}
function bindInlineTimers(label) {
  $$('.inline-timer').forEach(el => el.onclick = e => {
    e.stopPropagation();
    startTimer(+el.dataset.min * 60000, label);
    toast(`Timer på ${fmtMin(+el.dataset.min)} startet`);
    renderNav();
  });
}

function ingredientsHtml(r, factor) {
  return (r.ingredients || []).map(line => {
    if (/^##\s*/.test(line)) return `<li style="border:0;font-weight:700;color:var(--amber);padding-top:12px">${esc(line.replace(/^##\s*/, ''))}</li>`;
    return `<li>${esc(scaleIngredient(line, factor))}</li>`;
  }).join('');
}
function instructionsHtml(r) {
  let out = '', open = false;
  for (const step of (r.instructions || [])) {
    if (/^##\s*/.test(step)) {
      out += `<li class="stepsec">${esc(step.replace(/^##\s*/, ''))}</li>`;
    } else {
      out += `<li>${linkifyTimers(esc(step))}</li>`;
      open = true;
    }
  }
  return out || (open ? '' : '<li class="muted">Ingen fremgangsmåde</li>');
}

RENDER.recipeDetail = () => {
  const r = recipeById(S.viewArg);
  if (!r) { S.view = 'recipes'; S.viewArg = null; return RENDER.recipes(); }
  /* Listen har kun kort-felterne - hent resten, foer opskriften kan vises. */
  if (r.partial) { ensureFull(r).then(() => { if (S.view === 'recipeDetail') render(); }); return '<p class="muted">Henter opskriften …</p>'; }
  const base = r.servings || app().defaultServings;
  if (S.detailFor !== r.id) { S.detailFor = r.id; S.detailServings = base; }
  if (!S.detailServings) S.detailServings = base;
  const factor = S.detailServings / base;

  return `<div class="toprow"><div class="grow">
      <p class="small" style="margin:0 0 6px"><a href="#" id="backToList">← Opskrifter</a></p>
      <h1>${esc(r.title)}</h1>
      <p class="sub">${r.category ? esc(r.category) + ' · ' : ''}${(r.tags || []).map(t => `<span class="chip">${esc(t)}</span>`).join(' ')}</p>
    </div>
    <div class="rowflex">
      <button class="iconbtn" id="favBtn" title="Favorit" style="font-size:22px">${r.favorite ? '⭐' : '☆'}</button>
      <button class="iconbtn" id="tryBtn" title="${r.toTry ? 'Står på “Skal prøves” – klik for at tage den af' : 'Sæt på “Skal prøves”'}"
        style="font-size:22px${r.toTry ? '' : ';opacity:.35'}">🔖</button>
      <button class="btn" id="cookBtn">👨‍🍳 Kogetilstand</button>
      <button class="btn" id="shopBtn">🛒 Til indkøbsliste</button>
      <button class="btn" id="planBtn">📅 Til madplan</button>
      <button class="btn" id="printBtn">🖨️ Print</button>
      <button class="btn" id="editBtn">✏️ Redigér</button>
      ${r.original ? '<button class="btn" id="origBtn" title="Opskriften er rettet – se originalen eller ændringerne">📜 Original</button>' : ''}
    </div></div>

  <div class="rowflex" style="margin:6px 0 14px">
    ${r.prepMin ? `<span class="timechip">🔪 Forberedelse: ${fmtMin(r.prepMin)}</span>` : ''}
    ${r.cookMin ? `<span class="timechip">🍳 Tilberedning: ${fmtMin(r.cookMin)}</span>` : ''}
    ${recipeTotalMin(r) ? `<span class="timechip">⏱ I alt: ${fmtMin(recipeTotalMin(r))}</span>` : ''}
    ${r.nutrition ? `<span class="timechip" title="Pr. portion${r.nutrition.estimated ? ' (AI-estimat)' : ''}">🔥 ${r.nutrition.kcal} kcal · ${r.nutrition.protein} g protein · ${r.nutrition.carbs} g kulhydrat · ${r.nutrition.fat} g fedt</span>` : ''}
    ${starsPickHtml(r)}
  </div>
  <div class="rowflex" style="margin:0 0 14px">
    <button class="btn small" id="shareBtn">${r.shareToken ? '🔗 Deles – vis link' : '🔗 Del med et link'}</button>
    <button class="btn small" id="copyRichBtn" title="Til en mail, Word, Pages eller OneNote – med billede. Apple Notes tager kun teksten.">📋 Kopiér opskriften</button>
    ${S.settings.aiKeySet ? `<button class="btn small" id="nutriBtn">🥗 ${r.nutrition ? 'Genberegn ernæring' : 'Estimér ernæring'} (AI)</button>` : ''}
    ${S.settings.cellariusSet ? '<button class="btn small" id="wineBtn" title="Forslag fra din vinkælder i Cellarius">🍷 Vinforslag</button>' : ''}
    ${hasImperial(r) ? '<button class="btn small" id="metricBtn">🌍 Omregn til metrisk (cups → dl …)</button>' : ''}
  </div>

  <div class="recdetail">
    <div>
      ${imageSrcOrRemote(r) ? `<div class="recphoto"><img src="${esc(imageSrcOrRemote(r))}" alt=""></div>` : ''}
      ${r.description ? `<p class="muted" style="margin-top:12px">${esc(r.description)}</p>` : ''}
      <h2>Ingredienser</h2>
      <div class="rowflex" style="margin-bottom:4px">
        <span class="servstep">
          <button class="btn" id="servMinus">−</button>
          <strong>${S.detailServings} ${/portion|person/i.test(r.yieldText || '') || !r.yieldText ? 'portioner' : esc(r.yieldText.replace(/\d+\s*/, ''))}</strong>
          <button class="btn" id="servPlus">+</button>
        </span>
        ${factor !== 1 ? '<span class="chip on">skaleret</span>' : ''}
      </div>
      <ul class="ings">${ingredientsHtml(r, factor)}</ul>
      ${r.book ? `<p class="small">📚 <a href="#" id="detBook" title="Vis alle opskrifter fra bogen">${esc(r.book)}</a>${r.bookPage ? ', s. ' + esc(r.bookPage) : ''}${r.bookAuthor ? ' · ' + esc(r.bookAuthor) : ''}</p>` : ''}
      ${r.url ? `<p class="small">Kilde: <a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(new URL(r.url).hostname)} ↗</a></p>` : ''}
    </div>
    <div>
      <h2 style="margin-top:0">Fremgangsmåde</h2>
      <ol class="steps">${instructionsHtml(r)}</ol>
      ${r.notes ? `<h2>Noter</h2><p style="white-space:pre-wrap">${esc(r.notes)}</p>` : ''}
      <p class="small muted" style="margin-top:22px">Tip: klik på et minuttal i fremgangsmåden for at starte en timer.</p>
    </div>
  </div>`;
};
RENDER.recipeDetail_bind = () => {
  const r = recipeById(S.viewArg);
  if (!r || r.partial) return;             // venter stadig paa resten af opskriften
  $('#backToList').onclick = e => { e.preventDefault(); S.detailServings = null; goto('recipes'); };
  $('#editBtn').onclick = () => recipeModal(r);
  const orig = $('#origBtn');
  if (orig) orig.onclick = () => originalModal(r);
  $('#cookBtn').onclick = () => openCookMode(r);
  $('#printBtn').onclick = () => printRecipe(r);
  const detBook = $('#detBook');
  if (detBook) detBook.onclick = e => {
    e.preventDefault();
    S.recFilter.bog = 'bog:' + String(r.book).trim();
    S.recFilter.sort = 'bog';
    S.detailServings = null;
    goto('recipes');
  };
  $('#favBtn').onclick = async () => { r.favorite = !r.favorite; await saveItem(r, true); render(); };
  $('#tryBtn').onclick = async () => {
    r.toTry = !r.toTry;
    await saveItem(r, true);
    toast(r.toTry ? '🔖 Sat på “Skal prøves”' : 'Taget af “Skal prøves”');
    render();
  };
  $('#shopBtn').onclick = () => addRecipeToShopping(r, S.detailServings / (r.servings || app().defaultServings));
  $('#planBtn').onclick = () => planEntryModal(null, { recipeId: r.id });
  $('#servMinus').onclick = () => { S.detailServings = Math.max(1, S.detailServings - 1); render(); };
  $('#servPlus').onclick = () => { S.detailServings = S.detailServings + 1; render(); };
  bindStarPickers();
  $('#shareBtn').onclick = () => shareRecipeModal(r);
  $('#copyRichBtn').onclick = () => kopierOpskrift(r, S.detailServings / (r.servings || app().defaultServings));
  const nutri = $('#nutriBtn');
  if (nutri) nutri.onclick = () => aiEstimateNutrition(r, nutri);
  const wine = $('#wineBtn');
  if (wine) wine.onclick = () => wineModal(r);
  const metric = $('#metricBtn');
  if (metric) metric.onclick = async () => {
    if (!await confirmBox('Omregn alle amerikanske mål (cups, oz, lbs, °F …) til metrisk i denne opskrift? Ændringen gemmes.', 'Omregn')) return;
    const foer = originalUdsnit(r);
    convertRecipeToMetric(r);
    huskOriginal(r, foer);
    await saveItem(r);
    render();
  };
  bindInlineTimers(r.title);
};

/* ---------------- vinforslag fra Cellarius ----------------
 * Serveren slaar opskriften op og sender kun retten (titel, kategori,
 * ingrediensnavne) til Cellarius' egen madparring. Svaret er flasker, der
 * ligger i kaelderen nu. Etiketterne er Cellarius' egne koder - samme ord som
 * i Cellarius, saa "Læst som" betyder det samme begge steder. */
const VIN_MAD = { beef: 'okse', lamb: 'lam', game: 'vildt', pork: 'svin', veal: 'kalv', poultry: 'fjerkræ',
  cured_meat: 'pålæg', rich_fish: 'fed fisk', lean_fish: 'hvid fisk', shellfish: 'skaldyr', pasta: 'pasta',
  mushrooms: 'svampe', vegetarian: 'grønt', spicy: 'stærkt', soft_cheese: 'blød ost', hard_cheese: 'lagret ost',
  blue_cheese: 'blåskimmel', goat_cheese: 'gedeost', appetizer: 'snacks', sweet_dessert: 'dessert',
  fruit_dessert: 'frugtdessert', chocolate: 'chokolade' };
const VIN_GRUND = { food_match: 'passer til retten', by_colour: 'gættet ud fra farven', body_fits: 'fylden passer',
  easy_to_reach: 'lige ved hånden', hard_to_reach: 'svær at nå',
  in_window: 'i sit drikkevindue', drink_soon: 'bør drikkes snart', too_young: 'stadig for ung' };
function wineModal(r) {
  const vis = (indhold) => openModal(`<h2>🍷 Vin til "${esc(r.title)}"</h2>${indhold}
    <div class="rowflex" style="justify-content:flex-end;margin-top:14px"><button class="btn" id="wineClose">Luk</button></div>`,
  m => { m.querySelector('#wineClose').onclick = closeModal; });
  vis('<p class="muted">Spørger vinkælderen …</p>');
  api('/api/cellarius/pairings', { body: { recipeId: r.id, limit: 4 } }).then(d => {
    if (!$('#wineClose')) return;          // vinduet er lukket i mellemtiden
    const laest = d.foods.map(f => VIN_MAD[f] || f).join(', ');
    let html = '';
    const ai = d.source === 'ai';
    if (d.empty) {
      html = '<p>Der ligger ingen flasker i kælderen endnu.</p>';
    } else if (!d.foods.length && !d.suggestions.length) {
      html = '<p>Cellarius kunne ikke læse retten. Prøv at give opskriften en kategori, eller nævn hovedingrediensen i titlen.</p>';
    } else {
      if (d.foods.length) html = `<p class="small muted">Læst som: ${esc(laest)}</p>`;
      html += !d.suggestions.length ? '<p>Intet i kælderen passer til den ret lige nu.</p>'
        : '<ol class="winelist">' + d.suggestions.map(v => {
            /* v52: flaskelisten har pladserne med, saa ogsaa AI-reserven viser dem */
            const om = [v.places.length ? v.places.slice(0, 2).join(', ') : 'mangler plads',
              v.bottles === 1 ? 'sidste flaske' : v.bottles + ' flasker',
              ...v.reasons.map(g => VIN_GRUND[g] || g)].filter(Boolean).map(esc).join(' · ');
            return `<li>
            <strong>${esc(v.producer)}</strong> ${esc(v.name)}${v.vintage ? ' ' + esc(String(v.vintage)) : ''}
            ${v.why ? `<div class="small">${esc(v.why)}</div>` : ''}
            <div class="small muted">${om}</div>
          </li>`; }).join('') + '</ol>';
    }
    if (ai && !d.empty) html += '<p class="small muted">Valgt af Kokkeris AI ud fra flaskerne i kælderen – Cellarius giver ikke selv forslag til en nøgle.</p>';
    html += `<p class="small"><a href="${esc(d.cellarUrl)}" target="_blank" rel="noopener">Åbn Cellarius ↗</a></p>`;
    vis(html);
  }).catch(e => { if ($('#wineClose')) vis(`<p class="warn">${esc(e.message)}</p>`); });
}

/* ---------------- deling med offentligt link ---------------- */
function shareRecipeModal(r) {
  const draw = () => {
    const link = r.shareToken ? location.origin + '/del/' + r.shareToken : '';
    openModal(`<h2>🔗 Del "${esc(r.title)}"</h2>
      ${r.shareToken ? `
        <p class="small muted">Alle med linket kan se opskriften – uden login. Slå delingen fra igen når som helst.</p>
        <div class="rowflex">
          <input id="shareUrl" readonly value="${esc(link)}" style="flex:1;min-width:260px">
          <button class="btn small" id="shareCopy">Kopiér</button>
        </div>
        <div class="actions">
          <button class="btn danger" id="shareOff" style="margin-right:auto">Slå deling fra</button>
          <button class="btn" id="shareClose">Luk</button>
        </div>`
      : `<p class="small muted">Lav et offentligt link, så familie og venner kan se opskriften uden login.</p>
        <div class="actions">
          <button class="btn" id="shareClose">Annullér</button>
          <button class="btn primary" id="shareOn">Lav link</button>
        </div>`}`, m => {
      m.querySelector('#shareClose').onclick = () => { closeModal(); render(); };
      const on = m.querySelector('#shareOn');
      if (on) on.onclick = async () => {
        r.shareToken = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
        await saveItem(r, true);
        draw();
      };
      const off = m.querySelector('#shareOff');
      if (off) off.onclick = async () => {
        delete r.shareToken;
        await saveItem(r, true);
        toast('Delingen er slået fra');
        closeModal();
        render();
      };
      const copy = m.querySelector('#shareCopy');
      if (copy) copy.onclick = () => {
        m.querySelector('#shareUrl').select();
        navigator.clipboard.writeText(link).then(() => toast('Link kopieret'));
      };
    });
  };
  draw();
}

/* ---------------- ernaering (AI-estimat pr. portion) ---------------- */
async function aiEstimateNutrition(r, btn) {
  btn.disabled = true;
  btn.textContent = '🥗 Beregner …';
  try {
    const sys = `Du estimerer næringsindhold for madopskrifter. Svar KUN med ét JSON-objekt, ingen forklaring:
{"kcal": tal, "protein": tal, "carbs": tal, "fat": tal} – alle PR. PORTION, afrundet til hele tal.`;
    const res = await api('/api/ai', {
      body: {
        system: sys,
        messages: [{ role: 'user', content: `Opskrift: ${r.title}\nPortioner: ${r.servings || app().defaultServings}\nIngredienser:\n${(r.ingredients || []).join('\n')}` }],
        maxTokens: 512
      }
    });
    const j = parseAiJson(res.text, false);
    if (!j) throw new Error('AI-svaret kunne ikke læses.' + aiSvarUddrag(res.text));
    if (typeof j.kcal !== 'number') throw new Error('AI gav ikke et brugbart estimat');
    r.nutrition = {
      kcal: Math.round(j.kcal), protein: Math.round(j.protein || 0),
      carbs: Math.round(j.carbs || 0), fat: Math.round(j.fat || 0), estimated: true
    };
    await saveItem(r, true);
    toast('Ernæring estimeret (pr. portion)');
    render();
  } catch (e) {
    toast('Kunne ikke estimere: ' + e.message, true);
    btn.disabled = false;
    btn.textContent = '🥗 Estimér ernæring (AI)';
  }
}

/* ---------------- print ---------------- */
function printRecipe(r) {
  const factor = (S.detailServings || r.servings || 1) / (r.servings || S.detailServings || 1);
  printSheet(`${printLogoHtml()}
    <h1>${esc(r.title)}</h1>
    <p style="text-align:center">${r.category ? esc(r.category) + ' · ' : ''}${S.detailServings || r.servings || ''} portioner
      ${recipeTotalMin(r) ? ' · ' + fmtMin(recipeTotalMin(r)) : ''}</p>
    <h2>Ingredienser</h2>
    <ul>${(r.ingredients || []).map(l => `<li>${esc(scaleIngredient(l, factor))}</li>`).join('')}</ul>
    <h2>Fremgangsmåde</h2>
    <ol>${(r.instructions || []).map(s => /^##/.test(s) ? `</ol><h2>${esc(s.replace(/^##\s*/, ''))}</h2><ol>` : `<li>${esc(s)}</li>`).join('')}</ol>
    ${r.book ? `<p class="pdate">Fra ${esc(bogTekst(r))}</p>` : ''}
    ${r.url ? `<p class="pdate">Kilde: ${esc(r.url)}</p>` : ''}`, r.title);
}

/* ---------------- kopiér som rig tekst (RUNE-ERFARINGER 9e) ----------------
 * Opskriften som HTML + ren tekst paa udklipsholderen, saa den kan saettes ind
 * i en mail, Word, Pages eller OneNote med billede, ingrediensliste og
 * nummererede trin.
 *
 * Billedet: /api/image/<id> ligger bag login, og en adresse bag login viser
 * INTET hos modtageren. Derfor hentes det og lægges ind som data:-adresse -
 * KUN som attribut i HTML'en, aldrig i den rene tekst (en halv megabyte
 * base64 i et tekstfelt er en mur, ikke en opskrift). Et billede, der endnu
 * kun findes som ekstern https-adresse (masse-importen), bruges som det er.
 * Grænsen, en webside ikke kan komme uden om: Apple Notes viser ikke
 * data:-billeder (et blåt »?«). Tekst og formatering kommer med dér, billedet
 * må ind for sig.
 *
 * Bygges af de strukturerede felter - ikke af markdown - saa der er intet
 * renderer-loft paa adressens laengde at ramme. */
function opskriftSomRigTekst(r, factor, billede) {
  const f = factor || 1;
  const portioner = Math.round((r.servings || app().defaultServings) * f * 10) / 10;
  const meta = [r.category, portioner ? portioner + ' portioner' : '',
    recipeTotalMin(r) ? fmtMin(recipeTotalMin(r)) : ''].filter(Boolean).join(' · ');
  const kilde = /^https?:\/\//i.test(r.url || '') ? r.url : '';
  const bog = bogTekst(r);
  const bil = /^(data:image\/|https:\/\/)/i.test(billede || '') ? billede : '';

  /* "## Overskrift" deler begge lister i afsnit */
  const afsnit = (linjer) => {
    const ud = [{ navn: '', linjer: [] }];
    for (const l of linjer || []) {
      if (/^##\s*/.test(l)) ud.push({ navn: l.replace(/^##\s*/, ''), linjer: [] });
      else if (String(l).trim()) ud[ud.length - 1].linjer.push(l);
    }
    return ud.filter(a => a.navn || a.linjer.length);
  };
  const ings = afsnit(r.ingredients).map(a => ({ navn: a.navn, linjer: a.linjer.map(l => scaleIngredient(l, f)) }));
  const trin = afsnit(r.instructions);

  const html = ['<meta charset="utf-8">',
    `<h1>${esc(r.title || 'Opskrift')}</h1>`,
    meta ? `<p><i>${esc(meta)}</i></p>` : '',
    bil ? `<p><img src="${esc(bil)}" alt="${esc(r.title || '')}" style="max-width:480px;width:100%;height:auto"></p>` : '',
    r.description ? `<p>${esc(r.description)}</p>` : '',
    '<h2>Ingredienser</h2>',
    ...ings.map(a => (a.navn ? `<h3>${esc(a.navn)}</h3>` : '') +
      (a.linjer.length ? `<ul>${a.linjer.map(l => `<li>${esc(l)}</li>`).join('')}</ul>` : '')),
    '<h2>Fremgangsmåde</h2>',
    ...trin.map(a => (a.navn ? `<h3>${esc(a.navn)}</h3>` : '') +
      (a.linjer.length ? `<ol>${a.linjer.map(l => `<li>${esc(l)}</li>`).join('')}</ol>` : '')),
    bog ? `<p>Fra ${esc(bog)}</p>` : '',
    kilde ? `<p>Kilde: <a href="${esc(kilde)}">${esc(kilde)}</a></p>` : ''
  ].filter(Boolean).join('\n');

  const tekst = [r.title || 'Opskrift', meta, '',
    ...(r.description ? [r.description, ''] : []),
    'INGREDIENSER',
    ...ings.flatMap(a => [...(a.navn ? [a.navn + ':'] : []), ...a.linjer.map(l => '- ' + l)]),
    '', 'FREMGANGSMÅDE',
    ...trin.flatMap(a => [...(a.navn ? [a.navn + ':'] : []), ...a.linjer.map((l, i) => (i + 1) + '. ' + l)]),
    ...(bog ? ['', 'Fra ' + bog] : []),
    ...(kilde ? ['', 'Kilde: ' + kilde] : [])
  ].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n').trim() + '\n';
  return { html, tekst };
}

/* data:-adresse til HTML'en - eller '' (saa kommer opskriften uden billede) */
async function opskriftBilledeTilKopi(r) {
  const intern = imageSrc(r);
  if (!intern) return /^(data:image\/|https:\/\/)/i.test(r.image || '') ? r.image : '';
  try {
    const res = await fetch(intern);
    if (!res.ok) return '';
    const blob = await res.blob();
    return await new Promise((ok, nej) => {
      const fr = new FileReader();
      fr.onload = () => ok(String(fr.result || ''));
      fr.onerror = () => nej(fr.error);
      fr.readAsDataURL(blob);
    });
  } catch (e) { return ''; }
}

/* Kaldes DIREKTE fra klikket. Safari kraever, at ClipboardItem oprettes inde
 * i klik-haendelsen (Sagu v24) - derfor faar den LOEFTER om blobs, og
 * billedet hentes, mens den venter. Over ren http (panelets IP:port) findes
 * navigator.clipboard slet ikke; saa bærer copy-haendelsen, som ogsaa tager
 * over, hvis tilladelsen naegtes. */
function kopierOpskrift(r, factor) {
  const indhold = opskriftBilledeTilKopi(r).then(b => opskriftSomRigTekst(r, factor, b));
  const faerdig = () => indhold.then(x => toast(/<img /.test(x.html)
    ? 'Opskriften er kopieret. Apple Notes tager kun teksten – billedet må ind for sig'
    : 'Opskriften er kopieret'));
  const reserve = () => indhold.then(x => {
    if (!kopierViaHaendelse(x.html, x.tekst)) throw new Error('afvist');
  }).then(faerdig).catch(() => toast('Kunne ikke kopiere – browseren tillod det ikke', true));
  let item = null;
  if (navigator.clipboard && navigator.clipboard.write && typeof ClipboardItem !== 'undefined') {
    try {
      item = new ClipboardItem({
        'text/html': indhold.then(x => new Blob([x.html], { type: 'text/html' })),
        'text/plain': indhold.then(x => new Blob([x.tekst], { type: 'text/plain' }))
      });
    } catch (e) { item = null; }
  }
  if (!item) return reserve();
  return navigator.clipboard.write([item]).then(faerdig, reserve);
}

/* copy-haendelsen kraever en markering, ellers fyrer den aldrig - derfor det
 * tomme, skjulte tekstfelt. */
function kopierViaHaendelse(html, tekst) {
  const ta = document.createElement('textarea');
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
  ta.value = ' ';
  document.body.appendChild(ta);
  let sat = false;
  const lyt = e => {
    e.preventDefault();
    e.clipboardData.setData('text/html', html);
    e.clipboardData.setData('text/plain', tekst);
    sat = true;
  };
  document.addEventListener('copy', lyt);
  try {
    ta.select();
    document.execCommand('copy');
  } catch (e) { sat = false; }
  document.removeEventListener('copy', lyt);
  ta.remove();
  return sat;
}

/* ---------------- kogebog (book / bookAuthor / bookPage) ----------------
 * Ingen egen kind: listen over boeger og forfattere udledes af opskrifterne
 * selv - samme tanke som kildeListe(). Saa kan den aldrig komme ud af trit
 * med biblioteket (slettede opskrifter, gendannet backup). */
function bogSideTal(r) {
  const m = /\d+/.exec(String((r && r.bookPage) || ''));
  return m ? +m[0] : 1e9;
}
/* "Det Vilde Køkken, s. 310 · Forfatter" - til detalje, print og kopi */
function bogTekst(r, medForfatter) {
  if (!r || !r.book) return '';
  return r.book + (r.bookPage ? ', s. ' + r.bookPage : '') +
    (medForfatter !== false && r.bookAuthor ? ' · ' + r.bookAuthor : '');
}
/* Boeger med forfatter (den hyppigste) og antal, flest opskrifter foerst */
function bogListe() {
  const pr = new Map();
  for (const r of K('recipe')) {
    const b = String(r.book || '').trim();
    if (!b) continue;
    const x = pr.get(b) || { bog: b, n: 0, forf: new Map() };
    x.n++;
    const a = String(r.bookAuthor || '').trim();
    if (a) x.forf.set(a, (x.forf.get(a) || 0) + 1);
    pr.set(b, x);
  }
  return [...pr.values()].map(x => ({
    bog: x.bog, n: x.n,
    forfatter: [...x.forf.entries()].sort((a, b) => b[1] - a[1]).map(e => e[0])[0] || ''
  })).sort((a, b) => b.n - a.n || cmpTekst(a.bog, b.bog));
}
function forfatterListe() {
  const pr = new Map();
  for (const r of K('recipe')) {
    const a = String(r.bookAuthor || '').trim();
    if (a) pr.set(a, (pr.get(a) || 0) + 1);
  }
  return [...pr.entries()].map(([navn, n]) => ({ navn, n })).sort((a, b) => cmpTekst(a.navn, b.navn));
}

/* ---------------- kogebog-felterne ----------------
 * Bruges baade i opskrifts-modalen og i scan-dialogen. Bogen vaelges fra en
 * datalist over de boeger, der allerede er i biblioteket - eller skrives ind.
 * Vaelger man en kendt bog, og forfatterfeltet er tomt, udfyldes forfatteren. */
function bogFelterHtml(px, d) {
  const b = bogListeCached();
  return `<div class="formgrid" style="grid-template-columns:2fr 2fr 1fr">
      <label class="fld"><span>📚 Kogebog</span><input id="${px}Book" list="${px}BookList" autocomplete="off"
        placeholder="Vælg eller skriv bogens titel" value="${esc(d.book || '')}"></label>
      <label class="fld"><span>Forfatter</span><input id="${px}Author" list="${px}AuthorList" autocomplete="off"
        value="${esc(d.bookAuthor || '')}"></label>
      <label class="fld"><span>Side</span><input id="${px}Page" inputmode="numeric" autocomplete="off"
        value="${esc(d.bookPage || '')}"></label>
    </div>
    <datalist id="${px}BookList">${b.boeger.map(x => `<option value="${esc(x.bog)}">${x.forfatter ? esc(x.forfatter) : ''}</option>`).join('')}</datalist>
    <datalist id="${px}AuthorList">${b.forfattere.map(x => `<option value="${esc(x.navn)}">`).join('')}</datalist>`;
}
function bindBogFelter(m, px) {
  const bog = m.querySelector('#' + px + 'Book');
  const forf = m.querySelector('#' + px + 'Author');
  const udfyld = () => {
    const kendt = bogListeCached().boeger.find(x => x.bog === bog.value.trim());
    if (kendt && kendt.forfatter && !forf.value.trim()) forf.value = kendt.forfatter;
  };
  bog.addEventListener('change', udfyld);
  bog.addEventListener('input', udfyld);
}
function laesBogFelter(m, px) {
  return {
    book: m.querySelector('#' + px + 'Book').value.trim().slice(0, 200),
    bookAuthor: m.querySelector('#' + px + 'Author').value.trim().slice(0, 200),
    bookPage: m.querySelector('#' + px + 'Page').value.trim().slice(0, 20)
  };
}

/* ---------------- redigerings-modal ---------------- */
function recipeModal(r, prefill) {
  const isNew = !r;
  const d = r || Object.assign({
    id: uid(), kind: 'recipe', title: '', description: '', image: '', url: '',
    ingredients: [], instructions: [], prepMin: null, cookMin: null, totalMin: null,
    servings: app().defaultServings, yieldText: '', category: '', tags: [], rating: 0,
    favorite: false, toTry: false, notes: '', createdAt: new Date().toISOString()
  }, prefill || {});
  const cats = app().categories || [];

  openModal(`<h2>${isNew ? 'Ny opskrift' : 'Redigér opskrift'}</h2>
    <div class="formgrid" style="grid-template-columns:2fr 1fr">
      <label class="fld"><span>Titel</span><input id="rmTitle" value="${esc(d.title)}"></label>
      <label class="fld"><span>Kategori</span><select id="rmCat">
        <option value="">–</option>${cats.map(c => `<option${c === d.category ? ' selected' : ''}>${esc(c)}</option>`).join('')}
      </select></label>
    </div>
    <label class="fld"><span>Kort beskrivelse</span><textarea id="rmDesc" rows="2">${esc(d.description)}</textarea></label>
    <div class="formgrid">
      <label class="fld"><span>Portioner</span><input id="rmServ" type="number" min="1" value="${d.servings || ''}"></label>
      <label class="fld"><span>Forberedelse (min)</span><input id="rmPrep" type="number" min="0" value="${d.prepMin || ''}"></label>
      <label class="fld"><span>Tilberedning (min)</span><input id="rmCook" type="number" min="0" value="${d.cookMin || ''}"></label>
      <label class="fld"><span>Tags (komma-adskilt)</span><input id="rmTags" value="${esc((d.tags || []).join(', '))}"></label>
    </div>
    <label class="fld"><span>Ingredienser – én pr. linje ("## Overskrift" laver en gruppe)</span>
      <textarea id="rmIngs" rows="8">${esc((d.ingredients || []).join('\n'))}</textarea></label>
    <label class="fld"><span>Fremgangsmåde – ét trin pr. linje ("## Overskrift" laver en sektion)</span>
      <textarea id="rmSteps" rows="8">${esc((d.instructions || []).join('\n'))}</textarea></label>
    <label class="fld"><span>Noter (kun til dig selv)</span><textarea id="rmNotes" rows="2">${esc(d.notes || '')}</textarea></label>
    ${bogFelterHtml('rm', d)}
    <div class="formgrid" style="grid-template-columns:2fr 1fr">
      <label class="fld"><span>Kilde-URL</span><input id="rmUrl" value="${esc(d.url || '')}"></label>
      <label class="fld"><span>Billede</span>
        <span class="rowflex">
          <button class="btn small" id="rmImgPick">${hasImage(d) ? 'Skift…' : 'Vælg…'}</button>
          ${hasImage(d) ? '<button class="btn small danger" id="rmImgDel">Fjern</button>' : ''}
          <input id="rmImgFile" type="file" accept="image/*" hidden>
        </span></label>
    </div>
    <div class="actions">
      ${isNew ? '' : '<button class="btn danger" id="rmDelete" style="margin-right:auto">Slet opskrift</button>'}
      <button class="btn" id="rmCancel">Annullér</button>
      <button class="btn primary" id="rmSave">Gem</button>
    </div>`, m => {
    /* nytBillede: null = uroert · '' = fjern · dataURL = erstat.
     * En importeret opskrift kommer med billedet som dataURL i kladden - det
     * skal gemmes som et selvstaendigt billed-item, ikke inde i opskriften. */
    let nytBillede = (typeof d.image === 'string' && d.image.startsWith('data:')) ? d.image : null;
    m.querySelector('#rmImgPick').onclick = () => m.querySelector('#rmImgFile').click();
    m.querySelector('#rmImgFile').onchange = async e => {
      const f = e.target.files[0];
      if (!f) return;
      nytBillede = await blobToScaledDataUrl(f);
      m.querySelector('#rmImgPick').textContent = 'Valgt ✓';
    };
    const del = m.querySelector('#rmImgDel');
    if (del) del.onclick = () => { nytBillede = ''; del.disabled = true; m.querySelector('#rmImgPick').textContent = 'Vælg…'; };
    m.querySelector('#rmCancel').onclick = closeModal;
    bindBogFelter(m, 'rm');
    if (!isNew) m.querySelector('#rmDelete').onclick = async () => {
      if (!await confirmBox(`Slet opskriften "${d.title}"?`)) return;
      closeModal();
      await deleteItem(d);
      S.detailServings = null;
      goto('recipes');
    };
    m.querySelector('#rmSave').onclick = async () => {
      if (!m.querySelector('#rmTitle').value.trim()) return toast('Opskriften skal have en titel', true);
      const foer = isNew ? null : originalUdsnit(d);
      d.title = m.querySelector('#rmTitle').value.trim();
      d.category = m.querySelector('#rmCat').value;
      d.description = m.querySelector('#rmDesc').value.trim();
      d.servings = parseInt(m.querySelector('#rmServ').value, 10) || null;
      d.prepMin = parseInt(m.querySelector('#rmPrep').value, 10) || null;
      d.cookMin = parseInt(m.querySelector('#rmCook').value, 10) || null;
      d.tags = m.querySelector('#rmTags').value.split(',').map(t => t.trim()).filter(Boolean);
      d.ingredients = m.querySelector('#rmIngs').value.split('\n').map(l => l.trim()).filter(Boolean);
      d.instructions = m.querySelector('#rmSteps').value.split('\n').map(l => l.trim()).filter(Boolean);
      d.notes = m.querySelector('#rmNotes').value.trim();
      d.url = m.querySelector('#rmUrl').value.trim();
      Object.assign(d, laesBogFelter(m, 'rm'));
      if (foer) huskOriginal(d, foer);
      closeModal();
      /* billedet gemmes som sit eget item - saa opskriften selv bliver ved med
       * at vaere et par kilobyte og kan sendes med i listen */
      if (nytBillede) await saveRecipeImage(d, nytBillede);
      else if (nytBillede === '') await deleteRecipeImage(d);
      await saveItem(d);
      goto('recipeDetail', d.id);
    };
  }, true);
}

/* ---------------- originalen (v43) ----------------
 * Foerste gang en opskrift rettes, gemmes et oejebliksbillede af indholdet,
 * som det saa ud FOER rettelsen (r.original). Det roeres aldrig igen ved senere
 * rettelser - det er udgangspunktet (fx krondildpandekager -> baalpandekager).
 * Kun indholdsfelterne: favorit, stjerner, tags og bog er ikke "opskriften".
 * HOLD ORIGINAL_FELTER I SYNC med samme liste i app/mcp.js (update_recipe). */
const ORIGINAL_FELTER = ['title', 'description', 'servings', 'prepMin', 'cookMin', 'ingredients', 'instructions', 'notes'];

function originalUdsnit(r) {
  const o = {};
  for (const k of ORIGINAL_FELTER) {
    const v = r[k];
    o[k] = Array.isArray(v) ? v.slice() : (v == null ? (k === 'ingredients' || k === 'instructions' ? [] : '') : v);
  }
  return o;
}
const originalNoegle = o => JSON.stringify(ORIGINAL_FELTER.map(k => {
  const v = o[k];
  return Array.isArray(v) ? v.map(l => String(l).trim()) : String(v == null ? '' : v).trim();
}));
function huskOriginal(r, foer) {
  if (r.original || !foer) return;
  if (originalNoegle(foer) === originalNoegle(originalUdsnit(r))) return;   // intet indhold aendret
  r.original = Object.assign(foer, { savedAt: new Date().toISOString() });
}

/* Linje-diff (laengste faelles delfoelge). Opskrifter er korte, saa n*m er fint.
 * -> [{ t: ' '|'-'|'+', l }] */
function linjeDiff(a, b) {
  a = (a || []).map(String); b = (b || []).map(String);
  const n = a.length, m = b.length;
  const L = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    L[i][j] = a[i].trim() === b[j].trim() ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  }
  const ud = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i].trim() === b[j].trim()) { ud.push({ t: ' ', l: b[j] }); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) ud.push({ t: '-', l: a[i++] });
    else ud.push({ t: '+', l: b[j++] });
  }
  while (i < n) ud.push({ t: '-', l: a[i++] });
  while (j < m) ud.push({ t: '+', l: b[j++] });
  return ud;
}
function diffListeHtml(diff) {
  if (!diff.some(d => d.t !== ' ')) return '<p class="small muted">Uændret.</p>';
  return `<ul class="difliste">${diff.map(d => `<li class="dif${d.t === '-' ? ' ud' : d.t === '+' ? ' ind' : ''}">
    <span class="difmark">${d.t === '-' ? '−' : d.t === '+' ? '+' : ''}</span>${esc(String(d.l).replace(/^##\s*/, ''))}</li>`).join('')}</ul>`;
}

function aendringerHtml(o, r) {
  const felt = (navn, fra, til, fmt) => {
    const f = fmt || (v => v == null || v === '' ? '–' : String(v));
    return String(fra == null ? '' : fra).trim() === String(til == null ? '' : til).trim() ? ''
      : `<p class="difelt"><strong>${navn}:</strong> <span class="dif ud">${esc(f(fra))}</span> → <span class="dif ind">${esc(f(til))}</span></p>`;
  };
  const min = v => (v ? fmtMin(v) : '–');
  const felter = felt('Titel', o.title, r.title) + felt('Portioner', o.servings, r.servings)
    + felt('Forberedelse', o.prepMin, r.prepMin, min) + felt('Tilberedning', o.cookMin, r.cookMin, min)
    + felt('Beskrivelse', o.description, r.description);
  const noter = String(o.notes || '').trim() === String(r.notes || '').trim() ? ''
    : `<h3>Noter</h3>${diffListeHtml(linjeDiff(String(o.notes || '').split('\n').filter(Boolean), String(r.notes || '').split('\n').filter(Boolean)))}`;
  return `${felter}
    <h3>Ingredienser</h3>${diffListeHtml(linjeDiff(o.ingredients, r.ingredients))}
    <h3>Fremgangsmåde</h3>${diffListeHtml(linjeDiff(o.instructions, r.instructions))}
    ${noter}`;
}

function originalVisningHtml(o) {
  /* Samme opstilling som opskriftssiden - bare uden skalering og timer-links. */
  const ings = (o.ingredients || []).map(l => /^##/.test(l)
    ? `<li style="border:0;font-weight:700;color:var(--amber);padding-top:12px">${esc(l.replace(/^##\s*/, ''))}</li>`
    : `<li>${esc(l)}</li>`).join('');
  const steps = (o.instructions || []).map(l => /^##/.test(l)
    ? `<li class="stepsec">${esc(l.replace(/^##\s*/, ''))}</li>` : `<li>${esc(l)}</li>`).join('');
  return `<h3 style="margin-top:4px">${esc(o.title || '')}</h3>
    <p class="small muted">${[o.servings ? o.servings + ' portioner' : '', o.prepMin ? 'forberedelse ' + fmtMin(o.prepMin) : '',
      o.cookMin ? 'tilberedning ' + fmtMin(o.cookMin) : ''].filter(Boolean).join(' · ')}</p>
    ${o.description ? `<p class="muted">${esc(o.description)}</p>` : ''}
    <h3>Ingredienser</h3><ul class="ings">${ings || '<li class="muted">–</li>'}</ul>
    <h3>Fremgangsmåde</h3><ol class="steps">${steps || '<li class="muted">–</li>'}</ol>
    ${o.notes ? `<h3>Noter</h3><p style="white-space:pre-wrap">${esc(o.notes)}</p>` : ''}`;
}

function originalModal(r, fane) {
  const o = r.original;
  if (!o) return;
  const aktiv = fane === 'original' ? 'original' : 'aendringer';
  openModal(`<h2>📜 Originalen</h2>
    <p class="small muted" style="margin:0">Sådan så opskriften ud, før den blev rettet første gang
      (${esc(fmtDate(o.savedAt))}). Senere rettelser rører ikke originalen.</p>
    <div class="faner" role="tablist">
      <button class="fanebtn${aktiv === 'aendringer' ? ' on' : ''}" data-ofane="aendringer" role="tab">Ændringer</button>
      <button class="fanebtn${aktiv === 'original' ? ' on' : ''}" data-ofane="original" role="tab">Original</button>
    </div>
    <div class="origindhold">${aktiv === 'original' ? originalVisningHtml(o) : aendringerHtml(o, r)}</div>
    <div class="actions">
      <button class="btn danger" id="origGendan" style="margin-right:auto" title="Erstat den nuværende udgave med originalen">↩︎ Gendan originalen</button>
      <button class="btn" id="origGlem" title="Den nuværende udgave bliver den nye original">Glem originalen</button>
      <button class="btn primary" id="origLuk">Luk</button>
    </div>`, m => {
    m.querySelectorAll('[data-ofane]').forEach(b => b.onclick = () => originalModal(r, b.dataset.ofane));
    m.querySelector('#origLuk').onclick = closeModal;
    m.querySelector('#origGendan').onclick = async () => {
      if (!await confirmBox(`Gendan originalen af "${r.title}"? Dine rettelser forsvinder.`, 'Gendan')) return;
      for (const k of ORIGINAL_FELTER) r[k] = Array.isArray(o[k]) ? o[k].slice() : (o[k] === '' && /Min$|servings/.test(k) ? null : o[k]);
      delete r.original;
      S.detailServings = null;
      await saveItem(r);
      render();
    };
    m.querySelector('#origGlem').onclick = async () => {
      if (!await confirmBox('Glem originalen? Den nuværende udgave bliver udgangspunktet næste gang du retter.', 'Glem')) return;
      delete r.original;
      await saveItem(r);
      render();
    };
  }, true);
}

/* ---------------- billeder: skaler til dataURL saa alt gemmes lokalt ---------------- */
/* opts.png = behold PNG (bevarer gennemsigtighed - JPEG goer transparent til SORT,
 * hvilket oedelaegger logoer). Fotos gemmes som JPEG for pladsens skyld. */
function blobToScaledDataUrl(blob, maxDim, opts) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const max = maxDim || 720;
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const cv = document.createElement('canvas');
      cv.width = Math.round(img.width * scale);
      cv.height = Math.round(img.height * scale);
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      let url;
      if (opts && opts.png) {
        url = cv.toDataURL('image/png');
        /* PNG kan ikke kvalitets-skrues ned - skalér i stedet, hvis den er for stor */
        let w = cv.width, h = cv.height;
        while (url.length > 160000 && w > 64) {
          w = Math.round(w * 0.8); h = Math.round(h * 0.8);
          cv.width = w; cv.height = h;
          cv.getContext('2d').drawImage(img, 0, 0, w, h);
          url = cv.toDataURL('image/png');
        }
      } else {
        let q = 0.82;
        url = cv.toDataURL('image/jpeg', q);
        while (url.length > 160000 && q > 0.4) { q -= 0.12; url = cv.toDataURL('image/jpeg', q); }
      }
      URL.revokeObjectURL(img.src);
      resolve(url);
    };
    img.onerror = () => { URL.revokeObjectURL(img.src); reject(new Error('Kunne ikke læse billedet')); };
    img.src = URL.createObjectURL(blob);
  });
}
async function fetchImageAsDataUrl(url) {
  if (!url) return '';
  try {
    const r = await fetch('/api/fetch-image?url=' + encodeURIComponent(url));
    if (!r.ok) return '';
    return await blobToScaledDataUrl(await r.blob());
  } catch (e) { return ''; }
}

/* ---------------- import fra URL ---------------- */
/* Sidens egen adresse i indsat HTML: canonical først, så og:url. */
function kildeUrlFraHtml(html) {
  const m = String(html).match(/<link[^>]+rel\s*=\s*["']canonical["'][^>]*>/i) ||
            String(html).match(/<meta[^>]+property\s*=\s*["']og:url["'][^>]*>/i);
  if (!m) return '';
  const v = m[0].match(/(?:href|content)\s*=\s*["'](https?:\/\/[^"']+)["']/i);
  return v ? v[1] : '';
}

function importUrlModal() {
  openModal(`<h2>🌐 Importér opskrift</h2>
    <p class="muted small">Indsæt et link til en opskrift – fx fra Valdemarsro, Arla, Madens Verden
    eller de fleste andre opskriftsider. Kokkeri trækker selv titel, ingredienser, fremgangsmåde,
    tider og billede ud og gemmer linket, så du altid kan gå tilbage til originalen.</p>
    <label class="fld"><span>URL</span><input id="impUrl" placeholder="https://…" autocomplete="off"></label>
    <details style="margin-top:12px" id="impPasteBox">
      <summary class="small muted" style="cursor:pointer">Siden kræver login eller afviser Kokkeri? Eller står opskriften i dine noter? Indsæt indholdet her</summary>
      <p class="small muted" style="margin:8px 0 6px">
        <b>Side bag login eller med bot-værn:</b> åbn opskriften i din browser (logget ind), vis sidens kilde
        (<span class="kbd">⌘⌥U</span> / <span class="kbd">Ctrl+U</span>), kopiér det hele og indsæt her –
        så bruges din egen adgang, og Kokkeri parser HTML'en præcis som ved et link.
        Alternativt: markér al tekst på siden (<span class="kbd">⌘A</span>, <span class="kbd">⌘C</span>) og indsæt.<br>
        <b>Fra noter:</b> indsæt bare opskrift-teksten${S.settings.aiKeySet ? ' – AI\'en strukturerer den' : ' (kræver AI-nøgle under Indstillinger)'}.
      </p>
      <textarea id="impPaste" rows="7" style="width:100%" placeholder="Indsæt HTML eller opskrift-tekst her …"></textarea>
    </details>
    <p class="small muted" style="margin:10px 0 0">📷 Står opskriften i en kogebog eller på et stykke papir?
      <a href="#" id="impScan">Scan den med kameraet</a>.</p>
    <p class="small muted" id="impStatus" style="min-height:18px"></p>
    <div class="actions">
      <button class="btn" id="impCancel">Annullér</button>
      <button class="btn primary" id="impGo">Hent opskrift</button>
    </div>`, m => {
    const status = m.querySelector('#impStatus');
    const input = m.querySelector('#impUrl');
    const paste = m.querySelector('#impPaste');
    input.focus();
    m.querySelector('#impCancel').onclick = closeModal;
    m.querySelector('#impScan').onclick = e => { e.preventDefault(); closeModal(); scanRecipeModal(); };

    /* faelles afslutning: recipe-objekt eller AI-fallback paa raa tekst */
    const finish = async (res, url) => {
      if (res.recipe) {
        status.textContent = 'Fandt opskriften – henter billede …';
        const image = await fetchImageAsDataUrl(res.recipe.image);
        closeModal();
        openImportedRecipe(res.recipe, image);
        return true;
      }
      if (res.pageText) {
        if (!S.settings.aiKeySet) {
          status.innerHTML = 'Ingen maskinlæsbar opskrift (JSON-LD/microdata). Med en AI-nøgle under <b>Indstillinger</b> kan Kokkeri i stedet læse indholdet med AI.';
          return false;
        }
        status.textContent = 'Ingen maskinlæsbar opskrift – prøver med AI (kan tage ~20 sek.) …';
        const rec = await aiExtractRecipe(res.pageText, url, res.pageTitle);
        const image = await fetchImageAsDataUrl(rec.image || res.pageImage);
        closeModal();
        openImportedRecipe(Object.assign(rec, { url }), image);
        return true;
      }
      status.textContent = 'Kunne ikke finde en opskrift.';
      return false;
    };

    /* HTML/tekst indsat i URL-feltet: et <input> sluger linjeskiftene, og hele siden
     * ville blive sendt som ?url= (for lang -> »HTTP 400«). Flyt den over i
     * indsæt-feltet i stedet - med linjeskiftene intakte. */
    const tilIndsaet = tekst => {
      paste.value = tekst;
      input.value = '';
      const d = m.querySelector('#impPasteBox');
      if (d) d.open = true;
      status.textContent = 'Det ligner sidens indhold, ikke et link – det er lagt i indsæt-feltet. Tryk »Hent opskrift«.';
    };
    const ikkeEtLink = t => /[\s<>]/.test(t.trim()) || t.length > 2000;
    input.addEventListener('paste', e => {
      const t = (e.clipboardData && e.clipboardData.getData('text')) || '';
      if (t.trim() && ikkeEtLink(t)) { e.preventDefault(); tilIndsaet(t); }
    });

    const go = async () => {
      if (input.value.trim() && ikkeEtLink(input.value)) tilIndsaet(input.value);
      let url = input.value.trim();
      if (url && !/^https?:\/\//i.test(url)) url = 'https://' + url;
      const raw = paste.value.trim();
      /* intet link angivet: tag sidens egen adresse fra den indsatte HTML, så
       * opskriften stadig får sit kilde-link */
      if (!url && raw) url = kildeUrlFraHtml(raw);
      if (!url && !raw) return;
      const btn = m.querySelector('#impGo');
      btn.disabled = true;
      try {
        if (raw) {
          /* indsat indhold vinder over URL'en (som saa kun bruges som kilde-link) */
          const looksHtml = /<\/(div|p|html|body|head|script|li|span|h\d|article)>/i.test(raw) || /<html[\s>]/i.test(raw);
          if (looksHtml) {
            status.textContent = 'Analyserer HTML …';
            if (!await finish(await api('/api/parse-recipe', { body: { html: raw, url } }), url)) btn.disabled = false;
          } else {
            if (!S.settings.aiKeySet) {
              status.innerHTML = 'Ren tekst kræver en AI-nøgle under <b>Indstillinger</b> – eller indsæt sidens HTML i stedet.';
              btn.disabled = false;
              return;
            }
            status.textContent = 'AI\'en strukturerer teksten (kan tage ~20 sek.) …';
            const rec = await aiExtractRecipe(raw.slice(0, 30000), url, '');
            const image = await fetchImageAsDataUrl(rec.image);
            closeModal();
            openImportedRecipe(Object.assign(rec, { url }), image);
          }
        } else {
          status.textContent = 'Henter siden …';
          if (!await finish(await api('/api/fetch-recipe?url=' + encodeURIComponent(url)), url)) btn.disabled = false;
        }
      } catch (e) {
        status.textContent = 'Fejl: ' + e.message;
        btn.disabled = false;
        /* siden afviser servere: fold indsæt-feltet ud, så næste skridt er lige dér */
        if (e.svar && e.svar.pasteHint) {
          const d = m.querySelector('#impPasteBox');
          if (d) { d.open = true; const t = m.querySelector('#impPaste'); if (t) t.focus(); }
        }
      }
    };
    m.querySelector('#impGo').onclick = go;
    input.onkeydown = e => { if (e.key === 'Enter') go(); };
  });
}

function openImportedRecipe(rec, image) {
  /* gaet en kategori ud fra sidens kategori-tekst, tags og titel */
  const catGuess = guessCategory({
    sourceCategory: rec.category || '', title: rec.title || '',
    tags: rec.keywords ? String(rec.keywords).split(',') : []
  });
  recipeModal(null, {
    title: rec.title || '',
    description: rec.description || '',
    image: image || '',
    url: rec.url || '',
    ingredients: rec.ingredients || [],
    instructions: rec.instructions || [],
    prepMin: rec.prepMin || null,
    cookMin: rec.cookMin || null,
    totalMin: rec.totalMin || null,
    servings: rec.servings || app().defaultServings,
    yieldText: rec.yieldText || '',
    category: catGuess,
    notes: rec.notes || '',
    book: rec.book || '', bookAuthor: rec.bookAuthor || '', bookPage: rec.bookPage || '',
    tags: (rec.keywords ? String(rec.keywords).split(',').map(t => t.trim()).filter(Boolean).slice(0, 6) : [])
  });
  toast('Opskriften er hentet – tjek den igennem og tryk Gem');
}

/* ---------------- scan en opskrift fra foto (kogebog, papir, skaerm) ----------------
 * Billederne skaleres i browseren og sendes til /api/ai, som haenger dem paa
 * beskeden i udbyderens format. Kraever en AI-model, der kan se billeder
 * (Claude kan; paa egen server skal modellen vaere en vision-model). */
const SCAN_MAKS = 4;

/* Til tekstlaesning skal der vaere oploesning nok - 1600 px paa den lange led
 * (Claude skalerer selv ned til ~1568). Ikke det lille 160 KB-loft fra
 * blobToScaledDataUrl: smaa bogstaver bliver graat mos ved q=0.4. */
function blobToScanJpeg(blob) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
      const cv = document.createElement('canvas');
      cv.width = Math.round(img.width * scale);
      cv.height = Math.round(img.height * scale);
      const ctx = cv.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, cv.width, cv.height);
      ctx.drawImage(img, 0, 0, cv.width, cv.height);
      URL.revokeObjectURL(img.src);
      resolve(cv.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(img.src); reject(new Error('Kunne ikke læse billedet (' + (blob.name || 'ukendt format') + ')')); };
    img.src = URL.createObjectURL(blob);
  });
}

/* Den kogebog, der sidst blev scannet fra - man scanner tit flere sider i traek */
function scanSidsteBog() {
  try { const j = JSON.parse(lsGet('kk_scanbog') || '{}'); return { book: j.book || '', bookAuthor: j.bookAuthor || '' }; }
  catch (e) { return {}; }
}

function scanRecipeModal() {
  const fotos = []; // { full: dataURL til AI'en, blob: originalen }
  let retBillede = -1; // indeks paa det foto, der skal vaere opskriftens billede
  openModal(`<h2>📷 Scan opskrift</h2>
    <p class="muted small">Tag et billede af opskriften – fra en kogebog, et udklip eller en håndskrevet seddel.
    Fylder den to sider, så tag et billede af hver (op til ${SCAN_MAKS}). AI'en læser titel, ingredienser
    og fremgangsmåde, og du kan rette det hele, før du gemmer.</p>
    ${S.settings.aiKeySet ? '' : `<p class="small" style="color:var(--red)">Scanning kræver AI – sæt en Claude-nøgle
      (eller en egen AI-server med en vision-model) op under <b>Indstillinger</b>.</p>`}
    <div class="rowflex" style="gap:8px;flex-wrap:wrap">
      <label class="btn primary">📷 Tag billede
        <input type="file" id="scanCam" accept="image/*" capture="environment" hidden></label>
      <label class="btn">🖼️ Vælg billeder
        <input type="file" id="scanFiles" accept="image/*" multiple hidden></label>
    </div>
    <div id="scanThumbs" style="display:flex;gap:10px;flex-wrap:wrap;margin-top:12px"></div>
    <div style="margin-top:12px">${bogFelterHtml('scan', scanSidsteBog())}</div>
    <p class="small muted" style="margin:-4px 0 0">Bogen huskes til næste scanning. Lader du siden stå tom, prøver AI'en at læse sidetallet.</p>
    <p class="small muted" id="scanHint" style="margin:6px 0 0"></p>
    <p class="small muted" id="scanStatus" style="min-height:18px"></p>
    <div class="actions">
      <button class="btn" id="scanCancel">Annullér</button>
      <button class="btn primary" id="scanGo" disabled>Læs opskriften</button>
    </div>`, m => {
    const status = m.querySelector('#scanStatus');
    const btn = m.querySelector('#scanGo');
    m.querySelector('#scanCancel').onclick = closeModal;
    bindBogFelter(m, 'scan');

    const tegn = () => {
      m.querySelector('#scanThumbs').innerHTML = fotos.map((f, i) => `
        <div style="position:relative;width:96px">
          <img src="${f.full}" alt="" style="width:96px;height:120px;object-fit:cover;border-radius:8px;
            outline:${i === retBillede ? '3px solid var(--accent)' : '1px solid var(--border)'}">
          <button class="btn small" data-scandel="${i}" title="Fjern" style="position:absolute;top:4px;right:4px;padding:0 6px">✕</button>
          <label class="small" style="display:flex;gap:4px;align-items:center;margin-top:4px;cursor:pointer">
            <input type="radio" name="scanRet" data-scanret="${i}" ${i === retBillede ? 'checked' : ''}> Rettens billede</label>
        </div>`).join('');
      m.querySelector('#scanHint').textContent = fotos.length
        ? 'Viser et af billederne den færdige ret, så markér det som "Rettens billede" – ellers får opskriften intet billede.'
        : '';
      m.querySelectorAll('[data-scandel]').forEach(b => b.onclick = () => {
        const i = +b.dataset.scandel;
        fotos.splice(i, 1);
        if (retBillede === i) retBillede = -1; else if (retBillede > i) retBillede--;
        tegn();
      });
      m.querySelectorAll('[data-scanret]').forEach(r => r.onchange = () => { retBillede = +r.dataset.scanret; tegn(); });
      btn.disabled = !fotos.length || !S.settings.aiKeySet;
    };

    const tilfoej = async input => {
      const filer = Array.from(input.files || []);
      input.value = ''; // samme fil kan vaelges igen
      for (const f of filer) {
        if (fotos.length >= SCAN_MAKS) { toast('Højst ' + SCAN_MAKS + ' billeder ad gangen', true); break; }
        try { fotos.push({ full: await blobToScanJpeg(f), blob: f }); }
        catch (e) { toast(e.message, true); }
      }
      tegn();
    };
    m.querySelector('#scanCam').onchange = e => tilfoej(e.target);
    m.querySelector('#scanFiles').onchange = e => tilfoej(e.target);

    btn.onclick = async () => {
      btn.disabled = true;
      status.textContent = 'AI\'en læser opskriften (kan tage 20–40 sek.) …';
      try {
        const rec = await aiExtractRecipeFromImages(fotos.map(f => f.full));
        const bog = laesBogFelter(m, 'scan');
        lsSet('kk_scanbog', JSON.stringify({ book: bog.book, bookAuthor: bog.bookAuthor }));
        Object.assign(rec, { book: bog.book, bookAuthor: bog.bookAuthor, bookPage: bog.bookPage || rec.page || '' });
        let image = '';
        const valgt = retBillede >= 0 ? retBillede : rec.dishPhoto;
        if (valgt != null && fotos[valgt]) image = await blobToScaledDataUrl(fotos[valgt].blob);
        closeModal();
        openImportedRecipe(rec, image);
      } catch (e) {
        status.textContent = 'Fejl: ' + e.message;
        btn.disabled = false;
      }
    };
    tegn();
  });
}

async function aiExtractRecipeFromImages(dataUrls) {
  const sys = `Du læser madopskrifter fra fotos (kogebogssider, udklip, håndskrevne sedler). Svar KUN med ét JSON-objekt, ingen forklaring, ingen markdown-hegn.
Format: {"title": str, "description": str, "servings": tal|null, "prepMin": tal|null, "cookMin": tal|null,
"ingredients": [str, ...], "instructions": [str, ...], "category": str, "notes": str, "page": str, "dishPhoto": tal|null}
Gengiv teksten trofast - opfind ikke mængder, trin eller ingredienser, der ikke står der. Har titlen en undertitel ("med krebs"), så tag den med i titlen.
Ingredienser: én pr. linje med mængde først (fx "2 dl hvedemel"). Er de delt i grupper (fx "Pandekager", "Tilbehør"), så indled hver gruppe med en linje "## Gruppenavn".
Fremgangsmåde: ét trin pr. afsnit, uden numre.
notes: andet nyttigt fra siden, som ikke er ingredienser - fx "Udstyr: lille pande, gryde". Tom streng hvis intet. Sidetallet skal IKKE i notes.
page: sidetallet trykt på siden (fx "310"; to sider: "310-311"). Tom streng hvis det ikke kan ses.
dishPhoto: billederne er nummereret fra 0. Er et af dem (helt eller overvejende) et foto af den færdige ret, så angiv dets nummer - ellers null.
Behold sproget (oversæt IKKE). Er der ingen opskrift på billederne, svar {"error": "ingen opskrift fundet på billedet"}.`;
  const r = await api('/api/ai', {
    body: {
      system: sys,
      messages: [{ role: 'user', content: dataUrls.length > 1
        ? `Her er ${dataUrls.length} billeder af samme opskrift (i rækkefølge). Læs opskriften.`
        : 'Læs opskriften på billedet.' }],
      images: dataUrls.map(u => {
        const m = /^data:([^;]+);base64,(.*)$/.exec(u);
        return { mediaType: m[1], data: m[2] };
      }),
      maxTokens: 4096
    }
  });
  const j = parseAiJson(r.text, false);
  if (!j) throw new Error('AI-svaret kunne ikke læses som en opskrift.' + aiSvarUddrag(r.text));
  if (j.error) throw new Error(j.error);
  if (!j.title || !Array.isArray(j.ingredients)) throw new Error('AI\'en fandt ingen opskrift på billedet');
  const n = Number.isInteger(j.dishPhoto) && j.dishPhoto >= 0 && j.dishPhoto < dataUrls.length ? j.dishPhoto : null;
  return {
    title: j.title, description: j.description || '', servings: j.servings || null,
    prepMin: j.prepMin || null, cookMin: j.cookMin || null,
    ingredients: j.ingredients.map(String), instructions: (j.instructions || []).map(String),
    category: j.category || '', notes: j.notes ? String(j.notes) : '',
    page: j.page ? String(j.page).replace(/^s(ide)?\.?\s*/i, '').slice(0, 20) : '', dishPhoto: n, url: ''
  };
}

/* AI-fallback: udtraek opskrift af raa sidetekst (eller chat-svar) */
async function aiExtractRecipe(text, sourceUrl, pageTitle) {
  const sys = `Du udtrækker madopskrifter af rå tekst. Svar KUN med ét JSON-objekt, ingen forklaring, ingen markdown-hegn.
Format: {"title": str, "description": str, "servings": tal|null, "prepMin": tal|null, "cookMin": tal|null,
"ingredients": [str, ...], "instructions": [str, ...], "category": str}
Ingredienser: én pr. linje med mængde først (fx "500 g hakket oksekød"). Brug "## Overskrift" som linje for grupper/sektioner.
Fremgangsmåde: ét trin pr. streng, uden numre. Behold dansk sprog (oversæt IKKE en udenlandsk opskrift).
Findes der ingen opskrift i teksten, svar {"error": "ingen opskrift fundet"}.`;
  const r = await api('/api/ai', {
    body: {
      system: sys,
      messages: [{ role: 'user', content: (pageTitle ? 'Sidens titel: ' + pageTitle + '\n\n' : '') + text }],
      maxTokens: 4096
    }
  });
  const j = parseAiJson(r.text, false);
  if (!j) throw new Error('AI-svaret kunne ikke læses som en opskrift.' + aiSvarUddrag(r.text));
  if (j.error) throw new Error(j.error);
  if (!j.title || !Array.isArray(j.ingredients)) throw new Error('AI fandt ingen opskrift på siden');
  return {
    title: j.title, description: j.description || '', servings: j.servings || null,
    prepMin: j.prepMin || null, cookMin: j.cookMin || null,
    ingredients: j.ingredients.map(String), instructions: (j.instructions || []).map(String),
    category: j.category || '', url: sourceUrl || ''
  };
}

/* ---------------- indkoebsliste fra opskrift ---------------- */
/* springer varer over, der ligger i forraadet, gaetter afdeling og laegger
 * ens varer sammen med det, der allerede staar paa listen */
async function addRecipeToShopping(r, factor, opts) {
  const lines = (r.ingredients || []).filter(l => !/^##/.test(l));
  if (!lines.length) return toast('Opskriften har ingen ingredienser', true);
  let skipped = 0;
  const items = [];
  for (const l of lines) {
    const text = scaleIngredient(l, factor || 1);
    if (inPantry(text)) { skipped++; continue; }
    items.push({
      id: uid(), kind: 'shopItem', text, group: r.title,
      section: guessSection(text), done: false, createdAt: new Date().toISOString()
    });
  }
  /* huti (v55, fra madplanen): det, huti har, vises - brugeren vaelger */
  const valgt = opts && opts.huti ? await hutiFiltrerIndkoeb(items) : items;
  if (!valgt) return;
  const hutiSprunget = valgt.hutiSprunget || 0;
  if (valgt.length) await saveBulk(valgt);
  const merged = await mergeShoppingItems();
  toast(`${valgt.length} varer føjet til listen` +
    (skipped ? ` · ${skipped} sprunget over (i forråd)` : '') +
    (hutiSprunget ? ` · ${hutiSprunget} har I i huti` : '') +
    (merged ? ` · ${merged} lagt sammen` : ''));
  renderNav();
}

/* ---------------- kogetilstand ---------------- */
const CM = { recipe: null, step: 0, wakeWasOn: false, checked: new Set(), factor: 1 };

function openCookMode(r) {
  CM.recipe = r;
  CM.step = 0;
  /* Skaleringen fastfryses: med direkte adresser kan man gaa tilbage til en
   * ANDEN opskrift, mens kogetilstanden staar aaben, og S.detailServings
   * foelger den side, der vises - ikke den, der koges. */
  CM.factor = (S.detailServings || r.servings || 1) / (r.servings || S.detailServings || 1);
  CM.checked = new Set();
  CM.wakeWasOn = S.wakeOn;
  if (!S.wakeOn) setWakeLock(true); // skaermen skal ikke slukke midt i madlavningen
  drawCookMode();
  $('#cookMode').hidden = false;
}
function closeCookMode() {
  $('#cookMode').hidden = true;
  $('#cookMode').innerHTML = '';
  if (!CM.wakeWasOn && S.wakeOn) setWakeLock(false);
  CM.recipe = null;
}
/* aktive timere som stribe oeverst i kogetilstanden.
 * Bruger samme [data-timerid]/.ttime-kontrakt som timer-motoren, saa
 * nedtaellingen opdateres uden at hele kogetilstanden gentegnes. */
function cookTimersHtml() {
  if (!S.timers.length) return '';
  return S.timers.map(t => `
    <button class="cmtimer${t.ringing ? ' ringing' : ''}${t.paused ? ' paused' : ''}" data-timerid="${t.id}"
      data-cmtimer="${t.id}" title="${t.ringing ? 'Klik for at stoppe alarmen' : 'Klik for at pause/fortsætte'}">
      <span>${t.ringing ? '⏰' : t.paused ? '⏸' : '⏱'}</span>
      <span class="tlbl">${esc(t.label)}</span>
      <span class="ttime">${t.ringing ? '0:00' : fmtTimer(timerRemainMs(t))}</span>
    </button>`).join('');
}
function refreshCookTimers() {
  const host = $('#cmTimers');
  if (!host) return;
  host.innerHTML = cookTimersHtml();
  bindCookTimers();
}
function bindCookTimers() {
  $$('[data-cmtimer]').forEach(b => b.onclick = () => {
    const t = S.timers.find(x => x.id === b.dataset.cmtimer);
    if (!t) return;
    if (t.ringing) S.timers = S.timers.filter(x => x.id !== t.id);
    else if (t.paused) { t.endsAt = Date.now() + t.remainMs; t.remainMs = null; t.paused = false; }
    else { t.remainMs = timerRemainMs(t); t.paused = true; }
    saveTimers();
    refreshCookTimers();
    renderNav();
  });
}

function drawCookMode() {
  const r = CM.recipe;
  const steps = (r.instructions || []).filter(s => !/^##/.test(s));
  const factor = CM.factor;
  const step = steps[CM.step] || '';
  $('#cookMode').innerHTML = `
    <div class="cmhead">
      <h2>👨‍🍳 ${esc(r.title)}</h2>
      <button class="chip chipbtn${S.wakeOn ? ' on' : ''}" id="cmWake" style="${S.wakeOn ? '' : 'color:var(--red);border-color:var(--red)'}">
        ${S.wakeOn ? '📱 skærmen holdes tændt' : '📴 skærmen holdes IKKE tændt'}</button>
      <button class="btn" id="cmTimer">⏱️ Timer</button>
      <button class="btn" id="cmClose">✕ Luk</button>
    </div>
    <div class="cmtimers" id="cmTimers">${cookTimersHtml()}</div>
    <div class="cmbody">
      <div class="cmings">
        <h3 style="margin-top:0">Ingredienser <span class="muted small">(kryds af undervejs)</span></h3>
        <ul>${(r.ingredients || []).map((line, i) => {
          if (/^##\s*/.test(line)) return `<li style="border:0;font-weight:700;color:var(--amber);padding-top:12px">${esc(line.replace(/^##\s*/, ''))}</li>`;
          return `<li><label class="chk cmck${CM.checked.has(i) ? ' done' : ''}">
            <input type="checkbox" data-cmck="${i}" ${CM.checked.has(i) ? 'checked' : ''}>
            <span>${esc(scaleIngredient(line, factor))}</span></label></li>`;
        }).join('')}</ul>
      </div>
      <div>
        <div class="cmstepnum">Trin ${CM.step + 1} af ${steps.length}</div>
        <div class="cmstep">${linkifyTimers(esc(step))}</div>
      </div>
    </div>
    <div class="cmfoot">
      <button class="btn" id="cmPrev" ${CM.step === 0 ? 'disabled' : ''}>← Forrige</button>
      <div class="cmprogress">${steps.map((_, i) => i === CM.step ? '●' : '○').join(' ')}</div>
      ${CM.step < steps.length - 1
        ? '<button class="btn primary" id="cmNext">Næste →</button>'
        : '<button class="btn primary" id="cmDone">✓ Færdig</button>'}
    </div>`;
  $('#cmClose').onclick = closeCookMode;
  $('#cmWake').onclick = () => setWakeLock(!S.wakeOn);
  $('#cmTimer').onclick = () => newTimerModal(r.title);
  bindCookTimers();
  $$('[data-cmck]').forEach(cb => cb.onchange = () => {
    const i = +cb.dataset.cmck;
    if (cb.checked) CM.checked.add(i); else CM.checked.delete(i);
    cb.closest('label').classList.toggle('done', cb.checked);
  });
  $('#cmPrev').onclick = () => { if (CM.step > 0) { CM.step--; drawCookMode(); } };
  const next = $('#cmNext');
  if (next) next.onclick = () => { CM.step++; drawCookMode(); };
  const done = $('#cmDone');
  if (done) done.onclick = async () => {
    CM.recipe.timesCooked = (CM.recipe.timesCooked || 0) + 1;
    CM.recipe.lastCooked = isoDate();
    /* nu ER den proevet - saa skal den ikke blive staaende paa oenskelisten */
    const varPaaListen = !!CM.recipe.toTry;
    CM.recipe.toTry = false;
    await saveItem(CM.recipe, true);
    closeCookMode();
    toast(varPaaListen ? 'Velbekomme! 🍽️ Taget af “Skal prøves”' : 'Velbekomme! 🍽️');
    render();
  };
  bindInlineTimers(r.title);
}
document.addEventListener('keydown', e => {
  if ($('#cookMode').hidden || $('#modalHost').innerHTML) return;
  if (e.key === 'ArrowRight') { const b = $('#cmNext'); if (b) b.click(); }
  else if (e.key === 'ArrowLeft') { const b = $('#cmPrev'); if (b && !b.disabled) b.click(); }
  else if (e.key === 'Escape') closeCookMode();
});
