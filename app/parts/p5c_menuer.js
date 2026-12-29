/* ---------------- Menuer (flere retter til én anledning) ----------------
 * En menu samler retterne til fx nytaarsaften: hvad der serveres, i hvilken
 * raekkefoelge, til hvor mange - og én faelles indkoebsliste.
 *
 * kind `festmenu` ( `menu` er optaget af madplanens uge-skabeloner):
 *   { title, date, servings, note, extra, shopAt,
 *     retter: [{ id, del, recipeId, text, servings, wine }] }
 * `text` er ogsaa opskriftens titel, da den blev valgt - saa menuen stadig kan
 * laeses, hvis opskriften slettes. */
const MENU_DELE = [
  { id: 'snacks',   label: 'Velkomst & snacks', ico: '🥂' },
  { id: 'forret',   label: 'Forret',            ico: '🍤' },
  { id: 'mellem',   label: 'Mellemret',         ico: '🥣' },
  { id: 'hoved',    label: 'Hovedret',          ico: '🍖' },
  { id: 'tilbehor', label: 'Tilbehør',          ico: '🥗' },
  { id: 'dessert',  label: 'Dessert',           ico: '🍰' },
  { id: 'natmad',   label: 'Ost & natmad',      ico: '🧀' },
  { id: 'drikke',   label: 'Drikkevarer',       ico: '🍷' }
];
const menuDel = id => MENU_DELE.find(d => d.id === id) || MENU_DELE[3];
const festmenuById = id => K('festmenu').find(m => m.id === id) || null;
const menuPers = m => m.servings || app().defaultServings;

/* gaet delen ud fra opskriftens kategori - den kan altid flyttes bagefter */
function menuDelFor(r) {
  const c = normName(r && r.category);
  if (/dessert|kage/.test(c)) return 'dessert';
  if (/forret|suppe/.test(c)) return 'forret';
  if (/tilbehør|salat/.test(c)) return 'tilbehor';
  if (/drik/.test(c)) return 'drikke';
  return 'hoved';
}
function nyMenuRet(spec) {
  const r = spec.recipeId ? recipeById(spec.recipeId) : null;
  return {
    id: uid(), del: spec.del || menuDelFor(r), recipeId: spec.recipeId || '',
    text: r ? r.title : (spec.text || ''), servings: spec.servings || null, wine: spec.wine || ''
  };
}
const menuRetNavn = x => {
  const r = x.recipeId ? recipeById(x.recipeId) : null;
  return (r && r.title) || x.text || '(uden titel)';
};
function menuFaktor(m, x, r) {
  return (x.servings || menuPers(m)) / (r.servings || app().defaultServings || 1);
}

/* ---------- den faelles liste ----------
 * linjer: [{ text, ret }] -> [{ text, retter: [navne] }]. Ens varer laegges
 * sammen paa tvaers af retterne, ogsaa g/kg og ml/cl/dl/l. En vare, der kun
 * findes ét sted, beholder sin tekst uroert. Ren funktion (tests/menuer). */
const MENU_MAAL = { g: ['v', 1], kg: ['v', 1000], ml: ['r', 1], cl: ['r', 10], dl: ['r', 100], l: ['r', 1000] };
/* Skalering giver 17,75 æg og 5,63 dl fløde. Rund OP til noget, man kan koebe;
 * smaa maengder (½ citron, 1,5 dl) er skrevet saadan med vilje og roeres ikke. */
function rundIndkoeb(qty, enhed) {
  const op = trin => Math.ceil(Math.round(qty / trin * 1000) / 1000) * trin;
  if (enhed === 'g' || enhed === 'ml') return qty < 10 ? qty : qty < 100 ? op(1) : op(5);
  if (enhed === 'kg' || enhed === 'l') return qty;
  if (enhed === 'dl' || enhed === 'cl') return qty < 2 ? qty : op(0.5);
  return qty < 2 ? qty : op(1);
}
function samlMenuVarer(linjer) {
  const grupper = new Map();
  linjer.forEach((l, nr) => {
    const p = parseShopText(l.text);
    const maal = p.qty != null ? MENU_MAAL[p.unit] : null;
    /* "2-3 fed hvidløg" laeses som 2 + "-3 fed ...": et interval kan ikke
     * laegges sammen, saa det staar for sig selv */
    const key = !p.name || /^[-–]/.test(p.name) ? '#' + nr
      : (maal ? maal[0] : p.unit) + '|' + normName(p.name.split(',')[0]);
    (grupper.get(key) || grupper.set(key, []).get(key)).push({ l, p, maal });
  });
  const ud = [];
  for (const arr of grupper.values()) {
    const retter = [...new Set(arr.map(x => x.l.ret).filter(Boolean))];
    const medTal = arr.filter(x => x.p.qty != null);
    if (medTal.length < 2) {
      const { l, p } = medTal[0] || arr[0];
      const rund = p.qty == null || /^[-–]/.test(p.name) ? p.qty : rundIndkoeb(p.qty, p.unit);
      /* kun en vare, der FAKTISK rundes, skrives om */
      ud.push({ text: p.qty == null || Math.abs(rund - p.qty) < 0.001 ? l.text
        : fmtQty(rund) + (p.unit ? ' ' + p.unit : '') + ' ' + p.name, retter });
      continue;
    }
    const navn = arr.every(x => normName(x.p.name) === normName(arr[0].p.name))
      ? arr[0].p.name : arr[0].p.name.split(',')[0];
    let enhed = medTal[0].p.unit;
    let sum;
    if (medTal.every(x => x.p.unit === enhed)) sum = medTal.reduce((a, x) => a + x.p.qty, 0);
    else {
      const basis = medTal.reduce((a, x) => a + x.p.qty * x.maal[1], 0);
      enhed = medTal[0].maal[0] === 'v' ? (basis >= 1000 ? 'kg' : 'g')
        : basis >= 1000 ? 'l' : basis >= 100 ? 'dl' : 'ml';
      sum = basis / MENU_MAAL[enhed][1];
    }
    ud.push({ text: fmtQty(rundIndkoeb(sum, enhed)) + (enhed ? ' ' + enhed : '') + ' ' + navn, retter });
  }
  return ud;
}
/* menuens varer, sorteret efter butikkens afdelinger */
function menuVarer(m) {
  const linjer = [];
  for (const x of m.retter || []) {
    const r = x.recipeId ? recipeById(x.recipeId) : null;
    if (!r) continue;
    for (const l of r.ingredients || []) {
      if (/^##/.test(l) || !String(l).trim()) continue;
      linjer.push({ text: scaleIngredient(l, menuFaktor(m, x, r)), ret: r.title });
    }
  }
  for (const l of String(m.extra || '').split('\n')) if (l.trim()) linjer.push({ text: l.trim(), ret: 'Andet til menuen' });
  return samlMenuVarer(linjer)
    .map(v => Object.assign(v, { section: guessSection(v.text) || 'Andet', forraad: inPantry(v.text) }))
    .sort((a, b) => SHOP_SECTIONS.indexOf(a.section) - SHOP_SECTIONS.indexOf(b.section));
}
const menuMangler = m => (m.retter || []).map(x => x.recipeId && recipeById(x.recipeId)).filter(r => r && r.partial);

/* Listen har kun kort-felterne ved login; uden ingredienserne ville
 * indkoebslisten mangle varer uden at sige det. */
async function hentMenuRetter(m) {
  for (const r of menuMangler(m)) await ensureFull(r);
  return !menuMangler(m).length;
}

/* ---------- oversigten ---------- */
const menuDato = m => m.date ? `${WEEKDAYS_DA[ugedagNr(m.date)]} ${fmtDate(m.date)}` : 'Uden dato';
RENDER.menus = () => {
  const idag = isoDate();
  const alle = K('festmenu');
  const kommende = alle.filter(m => !m.date || m.date >= idag)
    .sort((a, b) => String(a.date || '9999').localeCompare(String(b.date || '9999')));
  const tidligere = alle.filter(m => m.date && m.date < idag).sort((a, b) => b.date.localeCompare(a.date));
  const kort = m => {
    const billeder = (m.retter || []).map(x => imageSrcOrRemote(x.recipeId && recipeById(x.recipeId))).filter(Boolean).slice(0, 3);
    return `<a class="menukort" href="${esc(stiForSide('menuDetail', m.id) || '#')}" data-menu="${m.id}">
      <span class="menubilleder">${billeder.length
        ? billeder.map(b => `<img src="${esc(b)}" alt="" loading="lazy">`).join('') : '<span class="tom">🥂</span>'}</span>
      <span class="menukorttekst"><b>${esc(m.title)}</b>
        <span class="small muted">${menuDato(m)} · ${menuPers(m)} pers.</span>
        <span class="small">${esc((m.retter || []).map(menuRetNavn).join(' · ')) || '<span class="muted">Ingen retter endnu</span>'}</span></span>
    </a>`;
  };
  return pageHead('Menuer', 'Saml flere opskrifter til én aften – med fælles indkøbsliste',
      '<button class="btn primary" id="menuNy">+ Ny menu</button>') +
    (alle.length ? '' : `<div class="panelbox center" style="padding:40px">
      <div style="font-size:40px">🥂</div>
      <h2 style="margin-top:8px">Nytårsaften, fødselsdag eller gæster på lørdag?</h2>
      <p class="muted">Lav en menu, vælg retterne, og få én samlet indkøbsliste til det antal, I bliver.</p></div>`) +
    (kommende.length ? `<div class="menugrid">${kommende.map(kort).join('')}</div>` : '') +
    (tidligere.length ? `<h2>Tidligere menuer</h2><div class="menugrid">${tidligere.map(kort).join('')}</div>` : '');
};
RENDER.menus_bind = () => {
  $('#menuNy').onclick = () => festmenuModal(null);
  $$('[data-menu]').forEach(a => a.onclick = e => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;   // ny fane
    e.preventDefault();
    goto('menuDetail', a.dataset.menu);
  });
};

/* ---------- én menu ---------- */
function menuRetHtml(m, x, foerste, sidste) {
  const r = x.recipeId ? recipeById(x.recipeId) : null;
  const bil = r ? imageSrcOrRemote(r) : '';
  const tid = r ? recipeTotalMin(r) : null;
  const under = [
    tid ? '⏱ ' + fmtMin(tid) : '',
    x.servings && x.servings !== menuPers(m) ? x.servings + ' pers.' : '',
    x.recipeId && !r ? 'opskriften er slettet' : ''
  ].filter(Boolean).join(' · ');
  return `<div class="menuret" data-ret="${x.id}">
    ${bil ? `<img src="${esc(bil)}" alt="" loading="lazy">` : `<span class="noimg">${menuDel(x.del).ico}</span>`}
    <span class="grow">${r ? `<a href="${esc(stiForSide('recipeDetail', r.id) || '#')}" data-mopen="${r.id}"><b>${esc(r.title)}</b></a>` : `<b>${esc(menuRetNavn(x))}</b>`}
      ${under ? `<span class="small muted">${under}</span>` : ''}
      ${x.wine ? `<span class="small">🍷 ${esc(x.wine)}</span>` : ''}</span>
    <span class="menuknapper">
      <button class="iconbtn" data-mop="${x.id}" title="Flyt op" aria-label="Flyt op" ${foerste ? 'disabled' : ''}>↑</button>
      <button class="iconbtn" data-mned="${x.id}" title="Flyt ned" aria-label="Flyt ned" ${sidste ? 'disabled' : ''}>↓</button>
      <button class="iconbtn" data-mret="${x.id}" title="Redigér retten" aria-label="Redigér retten">✏️</button>
      <button class="iconbtn" data-mfjern="${x.id}" title="Fjern fra menuen" aria-label="Fjern fra menuen">✕</button>
    </span>
  </div>`;
}
function menuListeHtml(m) {
  if (menuMangler(m).length) {
    return S.menuHentFejl === m.id
      ? '<p class="muted">Ingredienserne kunne ikke hentes. <button class="btn small" id="menuIgen">Prøv igen</button></p>'
      : '<p class="muted">Henter ingredienserne …</p>';
  }
  const varer = menuVarer(m);
  if (!varer.length) return '<p class="muted">Listen fyldes, når der er opskrifter på menuen.</p>';
  let sidst = null;
  return `<ul class="shoplist">${varer.map(v => {
    const hoved = v.section !== sidst ? `<li class="shopgroup">${esc(v.section)}</li>` : '';
    sidst = v.section;
    return `${hoved}<li${v.forraad ? ' class="done"' : ''}><span class="shopmain"><span class="txt" style="cursor:default">${esc(v.text)}</span>
      <span class="grp" title="${esc(v.retter.join(', '))}">${v.forraad ? '🏺 i forråd' : esc(v.retter.join(', '))}</span></span></li>`;
  }).join('')}</ul>`;
}
RENDER.menuDetail = () => {
  const m = festmenuById(S.viewArg);
  if (!m) { S.view = 'menus'; S.viewArg = null; return RENDER.menus(); }
  const retter = m.retter || [];
  const varer = menuMangler(m).length ? null : menuVarer(m).filter(v => !v.forraad).length;
  return `<p class="small"><a href="/menuer" id="menuTilbage">← Alle menuer</a></p>` +
    pageHead(m.title, `${menuDato(m)} · ${retter.length} ${retter.length === 1 ? 'ret' : 'retter'}`,
      `<div class="rowflex">
        <span class="servstep"><button class="btn" id="menuMinus" aria-label="Færre personer">−</button>
          <b>${menuPers(m)} pers.</b><button class="btn" id="menuPlus" aria-label="Flere personer">+</button></span>
        <button class="btn" id="menuRediger">✏️ Redigér</button>
        <button class="btn" id="menuPrint" ${retter.length ? '' : 'disabled'}>🖨️ Print menukort</button>
        ${m.date ? `<button class="btn" id="menuPlan" ${retter.length ? '' : 'disabled'}>📅 Læg på madplanen</button>` : ''}
        <button class="btn danger" id="menuSlet">🗑️ Slet</button>
      </div>`) +
    (m.note ? `<p style="white-space:pre-wrap">${esc(m.note)}</p>` : '') + `
  <div class="menusider">
    <div class="panelbox">
      <h2 style="margin-top:0">Menuen</h2>
      ${MENU_DELE.map(d => {
        const her = retter.filter(x => menuDel(x.del).id === d.id);
        return her.length ? `<h3 class="menudel">${d.ico} ${esc(d.label)}</h3>` +
          her.map((x, i) => menuRetHtml(m, x, i === 0, i === her.length - 1)).join('') : '';
      }).join('') || '<p class="muted">Ingen retter endnu.</p>'}
      <div class="rowflex" style="margin-top:14px">
        <button class="btn primary" id="menuTilfoej">🔍 Tilføj opskrift</button>
        <button class="btn" id="menuFritekst">+ Uden opskrift</button>
      </div>
    </div>
    <div class="panelbox">
      <h2 style="margin-top:0">Fælles indkøbsliste${varer ? ` <span class="muted small">– ${varer} varer</span>` : ''}</h2>
      ${varer ? `<div class="rowflex">
        <button class="btn primary" id="menuShop">🛒 Læg på indkøbslisten</button>
        <button class="btn" id="menuShopPrint">🖨️ Print</button></div>
        ${m.shopAt ? `<p class="small muted" style="margin-bottom:0">Sidst lagt på indkøbslisten ${fmtDate(m.shopAt)}.</p>` : ''}` : ''}
      ${menuListeHtml(m)}
    </div>
  </div>`;
};
RENDER.menuDetail_bind = () => {
  const m = festmenuById(S.viewArg);
  if (S.view !== 'menuDetail' || !m) return RENDER.menus_bind();
  const gem = async () => { await saveItem(m, true); render(); };
  const ret = id => m.retter.find(x => x.id === id);

  /* hentes én gang; fejler det, venter vi paa "Prøv igen" i stedet for at koere i ring */
  const hent = () => hentMenuRetter(m).then(ok => {
    S.menuHentFejl = ok ? null : m.id;
    if (S.view === 'menuDetail' && S.viewArg === m.id) render();
  });
  if (menuMangler(m).length && S.menuHentFejl !== m.id) hent();
  if ($('#menuIgen')) $('#menuIgen').onclick = () => { S.menuHentFejl = null; render(); };

  $('#menuTilbage').onclick = e => { e.preventDefault(); goto('menus'); };
  $('#menuMinus').onclick = () => { m.servings = Math.max(1, menuPers(m) - 1); gem(); };
  $('#menuPlus').onclick = () => { m.servings = menuPers(m) + 1; gem(); };
  $('#menuRediger').onclick = () => festmenuModal(m);
  $('#menuPrint').onclick = () => printMenukort(m);
  if ($('#menuPlan')) $('#menuPlan').onclick = () => menuTilMadplan(m);
  $('#menuSlet').onclick = async () => {
    if (!await confirmBox(`Slet menuen "${m.title}"? Opskrifterne røres ikke.`)) return;
    await deleteItem(m);
    goto('menus');
  };
  $('#menuTilfoej').onclick = () => vaelgOpskriftModal('Tilføj til ' + m.title, id => {
    const x = nyMenuRet({ recipeId: id });
    m.retter = (m.retter || []).concat(x);
    S.menuHentFejl = null;
    gem();
    toast(`${x.text} lagt under ${menuDel(x.del).label}`);
  });
  $('#menuFritekst').onclick = () => menuRetModal(m, null);
  if ($('#menuShop')) {
    $('#menuShop').onclick = () => menuTilIndkoeb(m);
    $('#menuShopPrint').onclick = () => printMenuIndkoeb(m);
  }
  $$('[data-mopen]').forEach(a => a.onclick = e => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    /* aabn opskriften i den stoerrelse, menuen skal bruge */
    const x = m.retter.find(y => y.recipeId === a.dataset.mopen);
    S.detailServings = x.servings || menuPers(m);
    goto('recipeDetail', a.dataset.mopen);
  });
  const flyt = (id, retning) => {
    const x = ret(id);
    const her = m.retter.filter(y => menuDel(y.del).id === menuDel(x.del).id);
    const nabo = her[her.indexOf(x) + retning];
    if (!nabo) return;
    const a = m.retter.indexOf(x), b = m.retter.indexOf(nabo);
    m.retter[a] = nabo; m.retter[b] = x;
    gem();
  };
  $$('[data-mop]').forEach(b => b.onclick = () => flyt(b.dataset.mop, -1));
  $$('[data-mned]').forEach(b => b.onclick = () => flyt(b.dataset.mned, 1));
  $$('[data-mret]').forEach(b => b.onclick = () => menuRetModal(m, ret(b.dataset.mret)));
  $$('[data-mfjern]').forEach(b => b.onclick = () => {
    const x = ret(b.dataset.mfjern);
    m.retter = m.retter.filter(y => y !== x);
    gem();
    toast(`${menuRetNavn(x)} fjernet fra menuen`);
  });
};

/* ---------- dialoger ---------- */
const madplanRetter = dato => K('planEntry').filter(e => e.date === dato && (e.recipeId ? recipeById(e.recipeId) : e.text));

function festmenuModal(m, prefill) {
  const d = m || Object.assign({ title: '', date: '', servings: app().defaultServings, note: '', extra: '' }, prefill || {});
  openModal(`<h2>${m ? 'Redigér menu' : '🥂 Ny menu'}</h2>
    <label class="fld"><span>Navn</span><input id="fmTitel" maxlength="80" placeholder="fx Nytårsaften" value="${esc(d.title)}"></label>
    <div class="formgrid">
      <label class="fld"><span>Dato (valgfri)</span><input id="fmDato" type="date" value="${esc(d.date || '')}"></label>
      <label class="fld"><span>Personer</span><input id="fmPers" type="number" min="1" max="500" value="${menuPers(d)}"></label>
    </div>
    ${m ? '' : '<label class="chk" id="fmPlanRk" hidden><input type="checkbox" id="fmPlan" checked> <span id="fmPlanTekst"></span></label>'}
    <label class="fld"><span>Note (valgfri)</span><textarea id="fmNote" rows="2" placeholder="fx Anna spiser ikke skaldyr">${esc(d.note || '')}</textarea></label>
    <label class="fld"><span>Andet, der skal købes – én vare pr. linje</span>
      <textarea id="fmExtra" rows="3" placeholder="3 flasker champagne&#10;Bordbomber">${esc(d.extra || '')}</textarea></label>
    <div class="actions"><button class="btn" id="fmLuk">Annullér</button>
      <button class="btn primary" id="fmGem">${m ? 'Gem' : 'Opret menu'}</button></div>`, el => {
    const f = id => el.querySelector(id);
    const planTjek = () => {
      if (m) return;
      const n = f('#fmDato').value ? madplanRetter(f('#fmDato').value).length : 0;
      f('#fmPlanRk').hidden = !n;
      f('#fmPlanTekst').textContent = n === 1 ? 'Tag retten med, der står på madplanen den dag'
        : `Tag de ${n} retter med, der står på madplanen den dag`;
    };
    f('#fmDato').onchange = planTjek;
    planTjek();
    f('#fmTitel').focus();
    f('#fmLuk').onclick = closeModal;
    f('#fmGem').onclick = async () => {
      const title = f('#fmTitel').value.trim();
      if (!title) return toast('Giv menuen et navn', true);
      const felter = {
        title, date: f('#fmDato').value, note: f('#fmNote').value.trim().slice(0, 4000),
        servings: Math.min(500, Math.max(1, parseInt(f('#fmPers').value, 10) || app().defaultServings)),
        extra: f('#fmExtra').value.trim().slice(0, 4000)
      };
      let ny = m;
      if (m) Object.assign(m, felter);
      else {
        ny = Object.assign({ id: uid(), kind: 'festmenu', retter: [], createdAt: new Date().toISOString() }, felter);
        if (felter.date && f('#fmPlan').checked) {
          ny.retter = madplanRetter(felter.date).map(e => nyMenuRet({ recipeId: e.recipeId, text: e.text, servings: e.servings, wine: e.wine }));
        }
      }
      closeModal();
      await saveItem(ny);
      goto('menuDetail', ny.id);
    };
  });
}

function menuRetModal(m, x) {
  const d = x || { del: 'snacks', text: '', servings: null, wine: '', recipeId: '' };
  const harOpskrift = !!d.recipeId;
  openModal(`<h2>${x ? 'Redigér ret' : 'Tilføj uden opskrift'}</h2>
    ${harOpskrift ? `<p><b>${esc(menuRetNavn(d))}</b></p>`
      : `<label class="fld"><span>Hvad serveres?</span><input id="mrTekst" maxlength="120" placeholder="fx Kransekage fra bageren" value="${esc(d.text)}"></label>`}
    <div class="formgrid">
      <label class="fld"><span>Del af menuen</span><select id="mrDel">
        ${MENU_DELE.map(k => `<option value="${k.id}"${menuDel(d.del).id === k.id ? ' selected' : ''}>${k.ico} ${esc(k.label)}</option>`).join('')}</select></label>
      ${harOpskrift ? `<label class="fld"><span>Personer (tom = hele menuen)</span>
        <input id="mrPers" type="number" min="1" max="500" placeholder="${menuPers(m)}" value="${d.servings || ''}"></label>` : ''}
    </div>
    <label class="fld"><span>🍷 Vin eller drikke til (valgfrit)</span>
      <input id="mrVin" maxlength="120" autocomplete="off" value="${esc(d.wine || '')}"
        placeholder="${S.settings.cellariusSet ? 'Søg i vinkælderen – eller skriv selv' : ''}"></label>
    ${S.settings.cellariusSet ? '<div id="mrVinListe" class="vinvalg" hidden></div>' : ''}
    <div class="actions"><button class="btn" id="mrLuk">Annullér</button>
      <button class="btn primary" id="mrGem">${x ? 'Gem' : 'Tilføj'}</button></div>`, el => {
    const f = id => el.querySelector(id);
    if (S.settings.cellariusSet) vinVaelger(f('#mrVin'), f('#mrVinListe'));
    if (!harOpskrift) f('#mrTekst').focus();
    f('#mrLuk').onclick = closeModal;
    f('#mrGem').onclick = async () => {
      const text = harOpskrift ? d.text : f('#mrTekst').value.trim();
      if (!harOpskrift && !text) return toast('Skriv, hvad der serveres', true);
      const felter = { del: f('#mrDel').value, wine: f('#mrVin').value.trim(), text };
      if (harOpskrift) felter.servings = Math.min(500, Math.max(0, parseInt(f('#mrPers').value, 10) || 0)) || null;
      if (x) Object.assign(x, felter);
      else m.retter = (m.retter || []).concat(Object.assign(nyMenuRet(felter), felter));
      closeModal();
      await saveItem(m, true);
      render();
    };
  });
}

/* ---------- ud af menuen ---------- */

/* Varerne lander SAMLET paa indkoebslisten med menuens navn som gruppe og
 * `menuId`. Laegges menuen paa igen (flere gaester, en ny ret), erstattes de
 * varer, der stadig er aabne - ellers stod alt der to gange. Det, der allerede
 * er krydset af i samme maengde, kommer ikke tilbage. Derfor laegges varerne
 * heller ikke automatisk sammen med resten af listen; det goer knappen dér. */
async function menuTilIndkoeb(m) {
  if (!await hentMenuRetter(m)) return;      // ensureFull har sagt hvorfor
  const alle = menuVarer(m);
  const mine = K('shopItem').filter(i => i.menuId === m.id);
  const koebt = new Set(mine.filter(i => i.done).map(i => normName(i.text)));
  const nu = new Date().toISOString();
  const items = alle.filter(v => !v.forraad && !koebt.has(normName(v.text))).map(v => ({
    id: uid(), kind: 'shopItem', text: v.text, group: m.title, menuId: m.id,
    section: guessSection(v.text), done: false, createdAt: nu
  }));
  const valgt = await hutiFiltrerIndkoeb(items);
  if (!valgt) return;
  const gamle = mine.filter(i => !i.done).map(i => Object.assign(i, { deleted: true }));
  try {
    if (valgt.length || gamle.length) await saveBulk([...gamle, ...valgt]);
  } catch (e) { return toast('Kunne ikke gemme: ' + e.message, true); }
  m.shopAt = isoDate();
  await saveItem(m, true);
  const forraad = alle.filter(v => v.forraad).length;
  toast(`${valgt.length} varer ${gamle.length ? 'opdateret på' : 'føjet til'} listen` +
    (forraad ? ` · ${forraad} i forråd` : '') + (koebt.size ? ` · ${koebt.size} allerede krydset af` : '') +
    (valgt.hutiSprunget ? ` · ${valgt.hutiSprunget} har I i huti` : ''));
  goto('shopping');
}

/* kun de retter, der ikke allerede staar paa dagen */
async function menuTilMadplan(m) {
  const paa = K('planEntry').filter(e => e.date === m.date);
  const nye = (m.retter || []).filter(x => !paa.some(e => x.recipeId
    ? e.recipeId === x.recipeId : !e.recipeId && normName(e.text) === normName(x.text)))
    .filter(x => !x.recipeId || recipeById(x.recipeId));
  if (!nye.length) return toast('Alle retterne står allerede på madplanen den dag');
  try {
    await saveBulk(nye.map(x => Object.assign({
      id: uid(), kind: 'planEntry', date: m.date, slot: 'dinner', recipeId: x.recipeId || '',
      text: x.recipeId ? '' : x.text, servings: x.servings || menuPers(m)
    }, x.wine ? { wine: x.wine } : {})));
  } catch (e) { return toast('Kunne ikke gemme: ' + e.message, true); }
  toast(`${nye.length} ${nye.length === 1 ? 'ret' : 'retter'} lagt på madplanen ${fmtDate(m.date)}`);
  S.weekStart = mondayOf(m.date);
  goto('plan');
}

/* fra madplanens dag: aabn dagens menu, eller lav en af dagens retter */
function menuForDag(dato) {
  const m = K('festmenu').find(x => x.date === dato);
  if (m) return goto('menuDetail', m.id);
  const pers = Math.max(0, ...madplanRetter(dato).map(e => e.servings || 0));
  festmenuModal(null, { title: dato.endsWith('-12-31') ? 'Nytårsaften' : dato.endsWith('-12-24') ? 'Juleaften' : '',
    date: dato, servings: pers || app().defaultServings });
}

function printMenukort(m) {
  printSheet(`${printLogoHtml()}<h1>${esc(m.title)}</h1>
    ${m.date ? `<p style="text-align:center">${menuDato(m)}</p>` : ''}
    <div style="text-align:center">${MENU_DELE.map(d => {
      const her = (m.retter || []).filter(x => menuDel(x.del).id === d.id);
      return her.length ? `<h2>${esc(d.label)}</h2>` + her.map(x => `<p style="margin:2mm 0;font-size:14pt">${esc(menuRetNavn(x))}${
        x.wine ? `<br><i style="font-size:11pt">${esc(x.wine)}</i>` : ''}</p>`).join('') : '';
    }).join('')}</div>`, 'Menu-' + m.title);
}
function printMenuIndkoeb(m) {
  let sidst = null;
  const rk = menuVarer(m).filter(v => !v.forraad).map(v => {
    const hoved = v.section !== sidst ? `<h2>${esc(v.section)}</h2>` : '';
    sidst = v.section;
    return `${hoved}<p style="margin:2px 0">☐ ${esc(v.text)} <small>– ${esc(v.retter.join(', '))}</small></p>`;
  }).join('');
  printSheet(`${printLogoHtml()}<h1>Indkøb til ${esc(m.title)}</h1>
    <p style="text-align:center">${menuPers(m)} personer</p>${rk}`, 'Indkoeb-' + m.title);
}
