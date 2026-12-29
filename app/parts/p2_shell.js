/* ---------------- navigation og skal ---------------- */
const VIEWS = [
  { id: 'dash',      ico: '📊', label: 'Overblik' },
  { id: 'recipes',   ico: '📖', label: 'Opskrifter' },
  { id: 'plan',      ico: '📅', label: 'Madplan' },
  { id: 'menus',     ico: '🥂', label: 'Menuer' },
  { id: 'drinks',    ico: '🍸', label: 'Drinks' },
  { id: 'shopping',  ico: '🛒', label: 'Indkøbsliste' },
  { id: 'timers',    ico: '⏱️', label: 'Timere' },
  { id: 'assistant', ico: '✨', label: 'AI-assistent' },
  { id: 'settings',  ico: '⚙️', label: 'Indstillinger' }
];
const RENDER = {}; // id -> funktion

/* Sidebaren er en overlay-menu paa smalle skaerme - graensen SKAL vaere den
 * samme som i style.css (@media max-width: 900px), ellers folder knappen
 * sidebaren sammen paa en iPad, hvor CSS'en tror, den er en overlay. */
const SMAL_SKAERM = 900;
const smalSkaerm = () => matchMedia(`(max-width: ${SMAL_SKAERM}px)`).matches;

function navBadge(id) {
  if (id === 'timers') {
    const n = S.timers.length;
    return n ? `<span class="navbadge">${n}</span>` : '';
  }
  if (id === 'shopping') {
    const n = K('shopItem').filter(i => !i.done).length;
    return n ? `<span class="navbadge">${n}</span>` : '';
  }
  return '';
}

function renderNav() {
  $('#navItems').innerHTML = `<button class="navbtn" id="navSearch">
      <span class="ico">🔍</span><span>Søg</span><span class="hint" style="margin-left:auto"><span class="kbd">⌘K</span></span>
    </button><div class="navsep"></div>` + VIEWS.map(v =>
    `<button class="navbtn${S.view === v.id ? ' active' : ''}" data-view="${v.id}">
       <span class="ico">${v.ico}</span><span>${v.label}</span>${navBadge(v.id)}</button>`).join('');
  $$('#navItems .navbtn[data-view]').forEach(b => b.onclick = () => {
    if (smalSkaerm()) document.body.classList.remove('navopen');
    /* Assistenten er et panel (p8), ikke en side - man bliver, hvor man er. */
    if (b.dataset.view === 'assistant') { visAi(true); return; }
    goto(b.dataset.view);
  });
  $('#navSearch').onclick = openPalette;
  renderNavTimers();
  /* Versionsnummeret er ogsaa UDVEJEN: en service worker kan servere gammel
     kode, og saa er et klik her den hurtigste vej til den nye. Automatikken
     (reg.update i index.html) klarer det normalt - men en udvej skal virke
     praecis dér, hvor automatikken svigtede (doda v39). */
  const vEl = $('#navVersion');
  vEl.textContent = 'Kokkeri v' + APP_VERSION;
  vEl.title = 'Click to clear the cache and load the newest version';
  vEl.style.cursor = 'pointer';
  vEl.onclick = async () => {
    try {
      if (navigator.serviceWorker && navigator.serviceWorker.controller) {
        const alle = await navigator.serviceWorker.getRegistrations();
        for (const r of alle) await r.update();
      }
      if (window.caches) await Promise.all((await caches.keys()).map((n) => caches.delete(n)));
    } catch { /* uden cache-api er der ikke noget at rydde */ }
    location.reload();
  };
  const A = app();
  $('#brandName').textContent = A.appTitle || 'Kokkeri';
  $('#brandLogo').innerHTML = S.settings.logo ? `<img class="navlogo" src="${S.settings.logo}">` : '🍳';
}

/* aktive timere i sidebaren - nedtaellingen opdateres af timer-motoren via [data-timerid] */
function renderNavTimers() {
  const host = $('#navTimers');
  if (!host) return;
  host.innerHTML = S.timers.map(t => `
    <button class="navtimer${t.ringing ? ' ringing' : ''}${t.paused ? ' paused' : ''}" data-timerid="${t.id}" title="Gå til timerne">
      <span>${t.ringing ? '⏰' : t.paused ? '⏸' : '⏱'}</span>
      <span class="tlbl">${esc(t.label)}</span>
      <span class="ttime">${t.ringing ? '0:00' : fmtTimer(timerRemainMs(t))}</span>
    </button>`).join('');
  host.querySelectorAll('.navtimer').forEach(b => b.onclick = () => {
    if (smalSkaerm()) document.body.classList.remove('navopen');
    goto('timers');
  });
}

/* ---------------- adresser (RUNE-ERFARINGER 9g) ----------------
 * Listen bor i app/shared/ruter.js - serveren bruger den samme til at afgoere,
 * hvilke stier der svarer med index.html, og sw.js til offline-skallen. */
const { ruteForSti, stiForSide } = kokkeriRuter;

/* Adressen foelger siden. Én ting styrer det: hver optegning skriver den side,
 * man ER paa, i adresselinjen - saa de mange steder, der kalder goto(), ikke
 * behoever vide noget om historik. Der skrives kun, naar stien FAKTISK er en
 * anden; ellers laver tilbage-knappens egen optegning en ny post, og man kan
 * aldrig komme laengere tilbage end ét skridt.
 * `erstat`: ret adressen uden en ny post - foerste optegning (/ -> /overblik
 * maa ikke koste et klik paa tilbage for at komme ud af appen), et faneskift
 * i indstillingerne, og en side, tilbage-knappen landede paa, men som ikke
 * findes mere (en slettet opskrift -> /opskrifter). */
function synkAdresse(erstat) {
  const sti = stiForSide(S.view, S.viewArg);
  if (!sti) return;
  const r = S.view === 'recipeDetail' ? recipeById(S.viewArg)
    : S.view === 'menuDetail' ? festmenuById(S.viewArg) : null;
  const side = VIEWS.find(v => v.id === S.view);
  document.title = r ? (r.title || 'Opskrift') + ' · Kokkeri'
    : side && side.id !== 'dash' ? side.label + ' · Kokkeri' : 'Kokkeri';
  /* Genvejen paa hjemmeskaermen skal aabne DEN side - iOS laeser start_url
   * fra manifestet, ikke adresselinjen. Serveren validerer stien. */
  const man = document.querySelector('link[rel="manifest"]');
  if (man) man.setAttribute('href', '/manifest.webmanifest?start=' + encodeURIComponent(sti));
  if (location.pathname === sti) { S._urlKlar = true; return; }
  history[S._urlKlar && !erstat ? 'pushState' : 'replaceState'](
    { side: S.view, arg: S.viewArg }, '', sti + location.search + location.hash);
  S._urlKlar = true;
}

/* Tilbage/frem. Kun S.view/S.viewArg skiftes - kogetilstanden (#cookMode) og
 * timerne ligger uden for #app og roeres ikke af en optegning. */
window.addEventListener('popstate', () => {
  if (!S.me) return;
  const rute = ruteForSti(location.pathname);
  if (!rute) return;
  if (rute.side === S.view && rute.arg === S.viewArg) return;
  if (S.view === 'recipeDetail' && rute.side !== 'recipeDetail') S.detailServings = null;
  S.view = rute.side;
  S.viewArg = rute.arg;
  S._urlErstat = true;
  render();
  window.scrollTo(0, 0);
});

/* render() gentegner KUN - den maa ikke scrolle. Baggrundsting (site-import,
 * billed-hentning, timere) kalder render() loebende, og et scrollTo her ville
 * kaste brugeren til toppen midt i en side. Sideskift scroller i goto(). */
function render() {
  renderNav();
  const fn = RENDER[S.view] || RENDER.dash;
  $('#app').innerHTML = fn();
  const binder = RENDER[S.view + '_bind'];
  if (binder) binder();
  indsaetAiKnap();
  /* EFTER optegningen: en opskrift, der ikke findes, skifter selv S.view til
   * listen, og det er den side, adressen skal vise. */
  synkAdresse(S._urlErstat);
  S._urlErstat = false;
  updateWakeBtn();
  byggToc();                 // EFTER optegningen - ét sted i stedet for i hver side
}
function goto(view, arg) {
  S.view = view;
  S.viewArg = arg == null ? null : arg;
  render();
  window.scrollTo(0, 0);
}

/* ---------------- sideoversigten i hoejre side (v56, RUNE-ERFARINGER §9b) ----------------
 * Notion-agtig: en stak streger, én pr. afsnit (h2 i #app), der folder sig ud med teksten
 * paa hover, markerer det afsnit, man er i, og ruller dertil ved klik. Kopieret fra doda.
 *  - Den bor i <body>, ikke i #app: alt i #app skiftes ud ved hver render().
 *  - Generel: byggToc() samler sidens SYNLIGE h2'er efter hver optegning (indstillingernes
 *    skjulte faner er ikke med), saa nye kort kommer med af sig selv. Kun ved mindst
 *    TOC_MIN afsnit, aldrig paa en smal skaerm (SMAL_SKAERM - samme graense som style.css),
 *    og CSS'en skjuler den, mens AI-panelet staar i hoejre side.
 *  - Modalernes h2 ligger i #modalHost, ikke i #app, og kommer derfor ikke med. */
const TOC_MIN = 3;
/* Sider uden oversigt: opskriften staar i to spalter (Ingredienser ved siden af Fremgangsmaade),
 * saa der er intet at rulle til - en oversigt med tre punkter, hvor to ligger i samme hoejde,
 * var mere forvirrende end nyttig (vurderet 14/10-2026). */
const TOC_UDEN = new Set(['recipeDetail']);
const TOC_TOP = 140;          // afsnittet, der er rullet forbi denne linje, er det aktive
const tocState = { punkter: [], aktiv: -1 };
/** Ren funktion (proeves i node): toppene i raekkefoelge -> indekset paa det aktive afsnit.
 *  Det sidste afsnit, hvis top er rullet op over graensen; ellers det foerste. Er man rullet
 *  helt i bund, er det sidste afsnit aktivt (ellers kan et kort sidste afsnit aldrig blive det). */
function aktivtTocAfsnit(toppe, graense, iBund) {
  if (!toppe.length) return -1;
  if (iBund) return toppe.length - 1;
  let i = 0;
  for (let n = 0; n < toppe.length; n++) if (toppe[n] <= graense) i = n;
  return i;
}
function tocRail() {
  let r = document.getElementById('tocRail');
  if (!r) {
    document.body.insertAdjacentHTML('beforeend', '<div class="toc" id="tocRail" role="navigation" aria-label="På siden" hidden></div>');
    r = document.getElementById('tocRail');
  }
  return r;
}
function byggToc() {
  const rail = tocRail();
  const host = document.getElementById('app');
  /* closest('[hidden]') og ikke offsetParent: lige efter optegningen har intet en layout-kasse endnu */
  const fundne = host && !host.hidden && !TOC_UDEN.has(S.view) ? [...host.querySelectorAll('h2')].filter(h => !h.closest('[hidden]')) : [];
  if (fundne.length < TOC_MIN || smalSkaerm()) {
    rail.hidden = true; rail.innerHTML = ''; tocState.punkter = [];
    document.body.classList.remove('toc-vist');
    return;
  }
  tocState.punkter = fundne.map((el, i) => {
    if (!el.id) el.id = 'afsnit-' + i;
    return { el, navn: el.textContent.replace(/\s+/g, ' ').trim() || 'Afsnit ' + (i + 1) };
  });
  tocState.aktiv = -1;
  rail.innerHTML = tocState.punkter.map((p, i) => `<button type="button" class="toc-item" data-toc="${i}" title="${esc(p.navn)}">
      <span class="toc-dash"></span><span class="toc-tekst">${esc(p.navn)}</span></button>`).join('');
  rail.hidden = false;
  document.body.classList.add('toc-vist');
  rail.querySelectorAll('[data-toc]').forEach(el => el.onclick = () => {
    const p = tocState.punkter[+el.dataset.toc];
    if (p) p.el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  markerToc();
}
function markerToc() {
  if (!tocState.punkter.length) return;
  const d = document.scrollingElement || document.documentElement;
  const iBund = d.scrollHeight - d.clientHeight > 4 && d.scrollTop + d.clientHeight >= d.scrollHeight - 2;
  const i = aktivtTocAfsnit(tocState.punkter.map(p => p.el.getBoundingClientRect().top), TOC_TOP, iBund);
  if (i === tocState.aktiv) return;
  tocState.aktiv = i;
  document.querySelectorAll('#tocRail [data-toc]').forEach(el => el.classList.toggle('on', +el.dataset.toc === i));
}
/* Én rAF pr. rulning. Lytteren sidder paa document med capture: rulle-haendelser BOBLER IKKE,
 * og under mobilgraensen er det body, der ruller (RUNE-ERFARINGER §6c). */
let tocVenter = false;
document.addEventListener('scroll', () => {
  if (tocVenter || !tocState.punkter.length) return;
  tocVenter = true;
  requestAnimationFrame(() => { tocVenter = false; markerToc(); });
}, { passive: true, capture: true });
window.addEventListener('resize', () => byggToc());

function pageHead(title, sub, extraHtml) {
  return `<div class="toprow"><div class="grow"><h1>${esc(title)}</h1><p class="sub">${sub || ''}</p></div>
    ${extraHtml || ''}</div>`;
}

/* ---------------- kommandopalet (Cmd/Ctrl+K) ---------------- */
function paletteItems() {
  const items = VIEWS.map(v => ({ ico: v.ico, label: v.label, hint: 'side',
    run: () => (v.id === 'assistant' ? visAi(true) : goto(v.id)) }));
  items.push(
    { ico: '📖', label: 'Ny opskrift', hint: 'handling', run: () => { goto('recipes'); recipeModal(null); } },
    { ico: '🌐', label: 'Importér opskrift fra URL', hint: 'handling', run: () => { goto('recipes'); importUrlModal(); } },
    { ico: '📋', label: 'Importér fra indsat HTML/noter', hint: 'handling', run: () => { goto('recipes'); importUrlModal(); setTimeout(() => { const d = $('#impPasteBox'); if (d) { d.open = true; $('#impPaste').focus(); } }, 60); } },
    { ico: '📷', label: 'Scan opskrift fra foto/kogebog', hint: 'handling', run: () => { goto('recipes'); scanRecipeModal(); } },
    { ico: '📚', label: 'Masse-import fra et site (bag login)', hint: 'handling', run: () => { goto('recipes'); siteImportModal(); } },
    { ico: '🥂', label: 'Ny menu til flere retter', hint: 'handling', run: () => { goto('menus'); festmenuModal(null); } },
    { ico: '⏱️', label: 'Ny timer', hint: 'handling', run: () => { goto('timers'); newTimerModal(); } },
    { ico: '🛒', label: 'Tilføj til indkøbsliste', hint: 'handling', run: () => { goto('shopping'); setTimeout(() => { const el = $('#shopNew'); if (el) el.focus(); }, 50); } },
    { ico: '📱', label: S.wakeOn ? 'Slå skærmlås fra' : 'Hold skærmen tændt', hint: 'handling', run: () => setWakeLock(!S.wakeOn) },
    { ico: '🎲', label: 'Tilfældig opskrift', hint: 'handling', run: randomRecipe },
    { ico: '🔖', label: 'Skal prøves – opskrifter jeg vil prøve en dag', hint: 'handling', run: visVilProeve },
    { ico: '🌶️', label: 'Importér Paprika-eksport', hint: 'handling', run: () => { goto('settings'); visSettingsFane('data'); setTimeout(() => { const b = $('#papImport'); if (b) b.scrollIntoView({ block: 'center' }); }, 60); } },
    { ico: '🌗', label: 'Skift tema', hint: 'handling', run: () => $('#themeQuick').click() }
  );
  for (const m of K('festmenu')) {
    items.push({ ico: '🥂', label: m.title, hint: 'menu', run: () => goto('menuDetail', m.id) });
  }
  /* opskrifter kan findes direkte fra paletten */
  for (const r of K('recipe')) {
    items.push({ ico: '🍽️', label: r.title || '(uden titel)', hint: 'opskrift', run: () => goto('recipeDetail', r.id) });
  }
  return items;
}

/* Aabner opskriftslisten med kun "skal prøves"-opskrifterne. Ligger her, fordi
 * baade paletten og overblikket bruger den. */
function visVilProeve() {
  Object.assign(S.recFilter, { q: '', category: '', noCat: false, fav: false, vilProeve: true });
  S.recLimit = REC_SIDE;
  goto('recipes');
}

function randomRecipe() {
  const list = K('recipe');
  if (!list.length) return toast('Ingen opskrifter endnu', true);
  goto('recipeDetail', list[Math.floor(Math.random() * list.length)].id);
}

function openPalette() {
  if (!S.me || $('#palette')) return;
  const wrap = document.createElement('div');
  wrap.id = 'palette';
  wrap.innerHTML = `<div class="palbox">
      <input id="palInput" placeholder="Hop til side, opskrift eller handling…" autocomplete="off">
      <div class="palist" id="palList"></div>
    </div>`;
  document.body.appendChild(wrap);
  const input = wrap.querySelector('#palInput');
  const list = wrap.querySelector('#palList');
  let sel = 0, shown = [];

  const close = () => wrap.remove();
  /* Flytter KUN markeringen. Foer gentegnede baade hover og piletaster hele
   * listen med innerHTML - og et element, der udskiftes mellem museknappen ned
   * og op, udloeser aldrig et klik. Paa en touch-skaerm sker det hver gang,
   * fordi browseren sender mouseover lige foer klikket. */
  const marker = () => {
    const el = list.querySelectorAll('.palitem');
    el.forEach((e, i) => e.classList.toggle('sel', i === sel));
    if (el[sel]) el[sel].scrollIntoView({ block: 'nearest' });
  };
  const draw = () => {
    const q = normName(input.value);
    shown = paletteItems().filter(it => !q || normName(it.label).includes(q)).slice(0, 40);
    sel = Math.min(sel, Math.max(0, shown.length - 1));
    list.innerHTML = shown.length ? shown.map((it, i) => `
      <div class="palitem${i === sel ? ' sel' : ''}" data-i="${i}">
        <span class="ico">${it.ico}</span><span>${esc(it.label)}</span><span class="hint">${it.hint}</span>
      </div>`).join('') : '<div class="palempty">Ingen resultater</div>';
    marker();
  };
  /* Delegeret paa listen, ikke paa hvert element: beholderen overlever en
   * gentegning, saa klikket kan ikke gaa tabt. mouseover bobler (mouseenter
   * goer ikke), derfor den. */
  list.addEventListener('mouseover', e => {
    const el = e.target.closest('.palitem');
    if (!el) return;
    sel = +el.dataset.i;
    marker();
  });
  list.addEventListener('click', e => {
    const el = e.target.closest('.palitem');
    if (!el) return;
    const it = shown[+el.dataset.i];
    if (!it) return;
    close();
    it.run();
  });
  input.oninput = () => { sel = 0; draw(); };
  input.onkeydown = e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(sel + 1, shown.length - 1); marker(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(sel - 1, 0); marker(); }
    else if (e.key === 'Enter') { e.preventDefault(); if (shown[sel]) { close(); shown[sel].run(); } }
    else if (e.key === 'Escape') close();
  };
  wrap.addEventListener('mousedown', e => { if (e.target === wrap) close(); });
  draw();
  input.focus();
}

/* ---------------- auth-flow ---------------- */
async function boot() {
  document.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && String(e.key).toLowerCase() === 'k') {
      e.preventDefault();
      openPalette();
    }
  });
  /* Klik paa den moerke baggrund lukker menuen. Baggrunden er body::after, og
   * klik paa et pseudo-element rammer selve body - derfor tjekket paa target. */
  document.body.addEventListener('click', e => {
    if (e.target === document.body && document.body.classList.contains('navopen')) {
      document.body.classList.remove('navopen');
    }
  });
  $('#navToggle').onclick = () => {
    if (smalSkaerm()) document.body.classList.toggle('navopen');
    else {
      document.body.classList.toggle('navfold');
      try { localStorage.setItem('kk_nav', document.body.classList.contains('navfold') ? '1' : ''); } catch (e) {}
    }
  };
  $('#themeQuick').onclick = () => {
    const cur = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    document.documentElement.dataset.theme = cur;
    try { localStorage.setItem('kk_theme', cur); } catch (e) {}
    updateThemeBtn();
  };
  $('#wakeQuick').onclick = () => setWakeLock(!S.wakeOn);
  $('#logoutBtn').onclick = async () => { await api('/api/logout', { body: {} }); location.reload(); };

  /* Adressen bestemmer startsiden - ogsaa naar man skal logge ind foerst:
   * S.view saettes nu, og enterApp() tegner den bagefter. */
  const start = ruteForSti(location.pathname);
  if (start) { S.view = start.side; S.viewArg = start.arg; }

  try {
    const r = await api('/api/me');
    S.me = r.me;
    await enterApp();
  } catch (e) {
    showLogin();
  }
}
function updateThemeBtn() {
  $('#themeQuick').textContent = document.documentElement.dataset.theme === 'light' ? '🌙' : '☀️';
}

function showLogin() {
  document.body.className = 'noauth';
  $('#loginView').hidden = false;
  $('nav').hidden = true;
  $('#navToggle').hidden = true;
  $('#app').hidden = true;

  // skjul "Opret ny bruger" naar admin har lukket for registrering
  api('/api/public-config').then(cfg => {
    $('#showRegister').parentElement.hidden = !cfg.allowRegistration;
  }).catch(() => {});

  const doLogin = async () => {
    try {
      const r = await api('/api/login', { body: { username: $('#loginUser').value, password: $('#loginPass').value } });
      S.me = r.me;
      await enterApp();
    } catch (e) { toast(e.message, true); }
  };
  $('#loginBtn').onclick = doLogin;
  $('#loginPass').onkeydown = e => { if (e.key === 'Enter') doLogin(); };
  $('#passkeyBtn').onclick = passkeyLogin;
  $('#showRegister').onclick = e => { e.preventDefault(); $('#loginForm').hidden = true; $('#registerForm').hidden = false; };
  $('#showLogin').onclick = e => { e.preventDefault(); $('#loginForm').hidden = false; $('#registerForm').hidden = true; };
  $('#showRecover').onclick = e => {
    e.preventDefault();
    $('#recUser').value = $('#loginUser').value;
    $('#loginForm').hidden = true;
    $('#recoverForm').hidden = false;
    $($('#recUser').value ? '#recCode' : '#recUser').focus();
  };
  $('#recBack').onclick = e => { e.preventDefault(); $('#loginForm').hidden = false; $('#recoverForm').hidden = true; };
  const doRecover = async () => {
    if ($('#recPass').value !== $('#recPass2').value) return toast('Kodeordene er ikke ens', true);
    try {
      const r = await api('/api/recover', { body: { username: $('#recUser').value, code: $('#recCode').value, password: $('#recPass').value } });
      S.me = r.me;
      $('#recCode').value = $('#recPass').value = $('#recPass2').value = '';
      const n = r.me.recoveryLeft;
      toast('Nyt kodeord er sat. ' + (n ? `Du har ${n} genoprettelseskode${n === 1 ? '' : 'r'} tilbage`
        : 'Lav nye genoprettelseskoder under Indstillinger → Konto'));
      await enterApp();
    } catch (e) { toast(e.message, true); }
  };
  $('#recoverBtn').onclick = doRecover;
  $('#recPass2').onkeydown = e => { if (e.key === 'Enter') doRecover(); };
  $('#registerBtn').onclick = async () => {
    if ($('#regPass').value !== $('#regPass2').value) return toast('Kodeordene er ikke ens', true);
    try {
      const r = await api('/api/register', { body: { username: $('#regUser').value, password: $('#regPass').value } });
      S.me = r.me;
      if (r.firstUser) toast('Du er oprettet som administrator');
      await enterApp();
    } catch (e) { toast(e.message, true); }
  };
}

/* Kom man hertil fra en samtykkeside (?next=/oauth/authorize?...), sendes man
 * tilbage efter login. Stien WHITELISTES: uden det ville login-siden vaere en
 * aaben viderestilling - og det er praecis dér, brugeren er indstillet paa at
 * godkende noget. */
function fortsaetEfterLogin() {
  let n = '';
  try { n = new URL(location.href).searchParams.get('next') || ''; } catch (e) {}
  if (!n.startsWith('/oauth/authorize?')) return false;
  location.replace(n);
  return true;
}

async function enterApp() {
  if (fortsaetEfterLogin()) return;
  /* Kun kort-felterne ved login - resten hentes i baggrunden af hydrateItems().
   * Med billederne inde i opskrifterne var dette kald 248 MB ved 2534 opskrifter. */
  const [settings, items] = await Promise.all([api('/api/settings'), api('/api/items?fields=card')]);
  S.settings = Object.assign({ app: {}, logo: '' }, settings);
  S.items = items.items || [];
  S.hydrated = false;
  reindex();
  hydrateItems();
  S.weekStart = mondayOf();
  document.body.className = '';
  try { if (localStorage.getItem('kk_nav') === '1') document.body.classList.add('navfold'); } catch (e) {}
  $('#loginView').hidden = true;
  $('nav').hidden = false;
  $('#navToggle').hidden = false;
  $('#app').hidden = false;
  $('#whoAmI').textContent = S.me.username + (S.me.isAdmin ? ' · admin' : '');
  updateThemeBtn();
  if (S.settings.logo) {
    $('#loginLogo').innerHTML = `<img src="${S.settings.logo}">`;
  }
  loadTimers();
  startTimerEngine();
  /* koerer der en site-import (startet foer browseren blev lukket)? vis den igen */
  api('/api/site/crawl/status').then(st => {
    /* saettes ogsaa naar jobbet IKKE koerer: er det stoppet med en fejl, skal
     * banneret kunne vise den - ogsaa efter en genindlaesning */
    S.crawl = st || null;
    if (st && st.running) { startCrawlPolling(); render(); }
    else {
      if (st && st.error) render();
      /* efterslaeb fra et tidligere crawl: manglende kategorier og billeder */
      categorizeImported().then(n => { if (n) render(); });
      localizeRemoteImages(6);
    }
  }).catch(() => {});
  try { if (localStorage.getItem('kk_wake') === '1') setWakeLock(true); } catch (e) {}
  render();
}

/* WebAuthn hjaelpere */
const waB64uToBuf = s => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=')), c => c.charCodeAt(0));
const waBufToB64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function passkeyLogin() {
  try {
    const o = await api('/api/webauthn/login/options', { body: {} });
    const pk = o.publicKey;
    pk.challenge = waB64uToBuf(pk.challenge);
    const cred = await navigator.credentials.get({ publicKey: pk });
    const r = await api('/api/webauthn/login/verify', {
      body: {
        challengeId: o.challengeId,
        id: cred.id,
        response: {
          clientDataJSON: waBufToB64u(cred.response.clientDataJSON),
          authenticatorData: waBufToB64u(cred.response.authenticatorData),
          signature: waBufToB64u(cred.response.signature)
        }
      }
    });
    S.me = r.me;
    await enterApp();
  } catch (e) {
    if (e.name !== 'NotAllowedError') toast('Passkey-login fejlede: ' + e.message, true);
  }
}
async function passkeyRegister() {
  try {
    const o = await api('/api/webauthn/register/options', { body: {} });
    const pk = o.publicKey;
    pk.challenge = waB64uToBuf(pk.challenge);
    pk.user.id = waB64uToBuf(pk.user.id);
    pk.excludeCredentials = (pk.excludeCredentials || []).map(c => ({ type: 'public-key', id: waB64uToBuf(c.id) }));
    const cred = await navigator.credentials.create({ publicKey: pk });
    const label = prompt('Navn til denne passkey (fx "MacBook" eller "iPhone"):', 'Denne enhed') || 'Passkey';
    const r = await api('/api/webauthn/register/verify', {
      body: {
        challengeId: o.challengeId,
        label,
        response: { clientDataJSON: waBufToB64u(cred.response.clientDataJSON), attestationObject: waBufToB64u(cred.response.attestationObject) }
      }
    });
    S.me = r.me;
    toast('Passkey registreret');
    render();
  } catch (e) {
    if (e.name !== 'NotAllowedError') toast('Kunne ikke registrere passkey: ' + e.message, true);
  }
}
