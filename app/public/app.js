'use strict';
/* ---- shared/ruter.js ---- */
/* Adresser til siderne - én liste, tre brugere (RUNE-ERFARINGER 9g).
 *
 * Browseren skriver stien i adresselinjen, saa /opskrift/<id> kan deles og
 * bogmaerkes. SERVEREN svarer med index.html paa praecis de samme stier, og
 * SERVICE WORKEREN giver app-skallen paa dem, naar nettet er vaek. Tre lister
 * ville skride fra hinanden ved den foerste nye side - saa den bor her.
 *
 * Kun de kendte stier peger paa appen. En catch-all ville ogsaa svare paa
 * /app.jsx og /styl.css med HTML - og i service workeren ville den give
 * app-skallen paa /del/<token> og /api/backup, naar nettet var vaek.
 *
 * Filen koerer tre steder: build_rune.py laegger den forrest i app.js,
 * serveren require'r den, og sw.js henter den med importScripts. Den maa
 * derfor ikke roere hverken window, document eller require.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.kokkeriRuter = factory();
}(typeof self !== 'undefined' ? self : this, function () {

  /* [side-id, adresse, andre stavemaader der ogsaa skal virke] */
  const SIDER = [
    ['dash',      'overblik',      ['dash', 'forside', 'start']],
    ['recipes',   'opskrifter',    ['recipes', 'opskrift']],
    ['plan',      'madplan',       ['plan', 'mealplan', 'madplaner']],
    ['menus',     'menuer',        ['menus', 'menu', 'selskab', 'selskaber']],
    ['drinks',    'drinks',        ['drink', 'cocktail', 'cocktails', 'bar']],
    ['shopping',  'indkoebsliste', ['shopping', 'indkoeb', 'forraad', 'spisekammer']],
    ['timers',    'timere',        ['timers', 'timer']],
    ['assistant', 'assistent',     ['assistant', 'ai', 'ai-assistent']],
    ['settings',  'indstillinger', ['settings']]
  ];

  /* Undersider: /opskrift/<id> og /indstillinger/<fane>. Opskriften har sin
   * egen adresse, fordi det er DEN, man deler med sig selv og bogmaerker.
   * Fanerne staar ogsaa i SETTINGS_FANER (p9_settings.js) - tests/ruter
   * holder de to lister i trit. */
  const OPSKRIFT = 'opskrift';
  const MENU = 'menu';            // /menu/<id> - én menu til en anledning
  const FANER = ['app', 'integrationer', 'data', 'konto', 'brugere'];
  /* samme form som serverens item-id (server.js: cleanItem) */
  const ID_RE = /^[0-9a-zA-Z-]{6,64}$/;

  /* Stien skrives i haanden ved koekkenbordet, saa baade /Indkøbsliste og
   * /indkoebsliste/ skal ramme. æøå foldes til ae/oe/aa - samme translit
   * som adresserne selv er skrevet i. */
  function afkod(s) {
    try { return decodeURIComponent(s); } catch (e) { return s; /* ugyldig %-kode: brug raa */ }
  }
  function fold(s) {
    return afkod(String(s || '')).toLowerCase()
      .replace(/æ/g, 'ae').replace(/ø/g, 'oe').replace(/å/g, 'aa');
  }

  const OPSLAG = {};
  for (const [id, sti, alias] of SIDER) {
    OPSLAG[fold(sti)] = id;
    for (const a of alias || []) OPSLAG[fold(a)] = id;
  }

  /* Sti -> { side, arg } eller null (serveren 404'er).
   * Kun FOERSTE led foldes: et opskrift-id skelner store og smaa bogstaver. */
  function ruteForSti(sti) {
    const led = String(sti || '').split('/').filter(Boolean);
    if (!led.length) return { side: 'dash', arg: null };
    if (led.length === 1 && fold(led[0]) === 'index.html') return { side: 'dash', arg: null };
    const foerste = fold(led[0]);
    if (led.length === 1) {
      const side = OPSLAG[foerste];
      return side ? { side, arg: null } : null;
    }
    if (led.length !== 2) return null;
    if (foerste === OPSKRIFT || foerste === 'recipe') {
      const id = afkod(led[1]);
      return ID_RE.test(id) ? { side: 'recipeDetail', arg: id } : null;
    }
    if (foerste === MENU) {
      const id = afkod(led[1]);
      return ID_RE.test(id) ? { side: 'menuDetail', arg: id } : null;
    }
    if (OPSLAG[foerste] === 'settings') {
      const fane = fold(led[1]);
      return FANER.includes(fane) ? { side: 'settings', arg: fane } : null;
    }
    return null;
  }

  function sideForSti(sti) {
    const r = ruteForSti(sti);
    return r ? r.side : null;
  }

  /* Side (+ opskrift-id eller fane) -> sti. Ukendt -> null. */
  function stiForSide(side, arg) {
    if (side === 'recipeDetail') {
      return ID_RE.test(String(arg || '')) ? '/' + OPSKRIFT + '/' + encodeURIComponent(arg) : null;
    }
    if (side === 'menuDetail') {
      return ID_RE.test(String(arg || '')) ? '/' + MENU + '/' + encodeURIComponent(arg) : null;
    }
    for (const [id, sti] of SIDER) {
      if (id !== side) continue;
      if (side === 'settings' && FANER.includes(arg)) return '/' + sti + '/' + arg;
      return '/' + sti;
    }
    return null;
  }

  return { SIDER, FANER, ruteForSti, sideForSti, stiForSide };
}));

'use strict';
/* Kokkeri frontend – vanilla JS, ingen frameworks.
 * Samlet af build-dele (app/parts/p*.js -> public/app.js). */

const APP_VERSION = 67;

/* localStorage kan kaste (privat vindue, blokerede cookies) - preferencer maa
 * aldrig kunne vaelte appen. */
function lsGet(key, dflt) {
  try { const v = localStorage.getItem(key); return v === null ? dflt : v; } catch (e) { return dflt; }
}
function lsSet(key, value) {
  try { localStorage.setItem(key, String(value)); } catch (e) {}
}

/* ---------------- state ---------------- */
const S = {
  me: null,
  settings: { app: {}, logo: '', aiKeySet: false, aiModel: '' },
  items: [],            // alle datatyper fra serveren
  byKind: {},           // kind -> [items]
  view: 'dash',
  viewArg: null,        // fx opskrift-id på detaljesiden
  weekStart: null,      // mandag i den viste madplan-uge (YYYY-MM-DD)
  planFind: false,      // madplanens soegepanel er foldet ud
  planQ: '',            // soegeteksten i det panel
  planSlot: 'dinner',   // hvilket maaltid en fundet ret lander paa
  planArm: null,        // {recipeId} | {text} valgt og venter paa en dag
  recFilter: { q: '', category: '', fav: false, vilProeve: false, delte: false, sort: lsGet('kk_recsort', 'nyeste'), minStars: +lsGet('kk_recminstars', 0) || 0, raavarer: [], kilde: '', bog: '', frokost: false },
  /* undefined = ikke valgt endnu; filter-panelet starter da aabent paa en stor
   * skaerm og lukket paa en telefon */
  filterOpen: lsGet('kk_filteropen', '') === '' ? undefined : lsGet('kk_filteropen', '') === '1',
  chat: [],             // AI-samtalen, der er aaben (gemmes paa serveren, v45)
  chatId: null,         // dens id i ai_samtaler - null = ikke gemt endnu
  chatHentet: false,    // er den seneste samtale hentet efter indlaesning?
  chatHistorik: null,   // listen over tidligere samtaler, naar den vises
  chatBusy: false,
  timers: [],           // [{id,label,totalMs,endsAt,remainMs,paused,ringing}]
  wakeOn: false,
  wakeSentinel: null
};

/* standard-parametre – kan aendres under Indstillinger */
const DEFAULT_APP = {
  appTitle: 'Kokkeri',
  categories: ['Hovedret', 'Forret', 'Dessert', 'Kage & bagværk', 'Tilbehør', 'Salat', 'Suppe', 'Morgenmad', 'Frokost', 'Drikkevarer'],
  defaultServings: 4,
  timerPresets: [1, 3, 5, 10, 15, 20, 30, 45, 60]
};
const app = () => Object.assign({}, DEFAULT_APP, S.settings.app || {});

/* ---------------- API ---------------- */
async function api(path, opts) {
  const o = Object.assign({ headers: {} }, opts || {});
  if (o.body !== undefined) {
    o.method = o.method || 'POST';
    o.headers['Content-Type'] = 'application/json';
    o.body = JSON.stringify(o.body);
  }
  const r = await fetch(path, o);
  let j = null;
  try { j = await r.json(); } catch (e) {}
  if (!r.ok) {
    const e = new Error((j && j.error) || ('HTTP ' + r.status));
    e.svar = j;
    throw e;
  }
  return j;
}

/* ---------------- utils ---------------- */
const $ = sel => document.querySelector(sel);
const $$ = sel => [...document.querySelectorAll(sel)];
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/* crypto.randomUUID findes kun i secure contexts (https/localhost) - fallback til getRandomValues */
function uid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 15) | 64;  // version 4
  b[8] = (b[8] & 63) | 128; // variant 10
  const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
/* dansk + engelsk talformat: "1,5"=1.5, "1.5"=1.5 */
function num(v) {
  let s = String(v == null ? '' : v).trim().replace(/\s/g, '');
  if (!s) return 0;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = parseFloat(s);
  return isNaN(n) ? 0 : n;
}
function fmt(n, dec) {
  if (n == null || isNaN(n)) return '–';
  return Number(n).toLocaleString('da-DK', { minimumFractionDigits: dec == null ? 0 : dec, maximumFractionDigits: dec == null ? 2 : dec });
}
function fmtDate(d) {
  if (!d) return '';
  const dt = new Date(String(d).length === 10 ? d + 'T00:00:00' : d);
  if (isNaN(dt)) return String(d);
  return dt.toLocaleDateString('da-DK', { day: '2-digit', month: '2-digit', year: 'numeric' });
}
function isoDate(d) { // -> YYYY-MM-DD
  const dt = d ? new Date(d) : new Date();
  if (isNaN(dt)) return '';
  return dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0');
}
function addDays(iso, n) {
  const dt = new Date(iso + 'T00:00:00');
  dt.setDate(dt.getDate() + n);
  return isoDate(dt);
}
function mondayOf(d) { // mandag i samme uge
  const dt = d ? new Date(d + 'T00:00:00') : new Date();
  dt.setDate(dt.getDate() - ((dt.getDay() + 6) % 7));
  return isoDate(dt);
}
function isoWeekNo(iso) {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() + 3 - ((d.getDay() + 6) % 7));
  const jan4 = new Date(d.getFullYear(), 0, 4);
  return 1 + Math.round(((d - jan4) / 864e5 - 3 + ((jan4.getDay() + 6) % 7)) / 7);
}
const WEEKDAYS_DA = ['Mandag', 'Tirsdag', 'Onsdag', 'Torsdag', 'Fredag', 'Lørdag', 'Søndag'];

/* samlet tid for en opskrift - nogle sider saetter totalTime forkert (lavere end
 * cookTime), saa vi tager det stoerste af totalTime og prep+cook */
function recipeTotalMin(r) {
  return Math.max(r.totalMin || 0, (r.prepMin || 0) + (r.cookMin || 0)) || null;
}
function fmtMin(min) {
  if (min == null || isNaN(min) || min <= 0) return '';
  const h = Math.floor(min / 60), m = Math.round(min % 60);
  if (h && m) return h + ' t ' + m + ' min';
  return h ? h + ' t' : m + ' min';
}

/* ---------------- AI-svar -> JSON ----------------
 * Lokale modeller (LM Studio/Ollama) pakker gerne svaret i markdown-hegn,
 * skriver en forklaring udenom (med kantparenteser i!), returnerer
 * {"plan": [...]} i stedet for [...] eller efterlader et trailing komma.
 * Derfor: find den foerste BALANCEREDE struktur der kan parses - proev flere
 * startpunkter, i stedet for at klippe fra foerste [ til sidste ]. */
function parseAiJson(text, forventArray) {
  const s = String(text || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')          // raesonnerende modeller
    .replace(/```[a-zA-Z]*\s*/g, '').replace(/```/g, '') // markdown-hegn
    .trim();
  const balanceret = (start, aaben, luk) => {
    let dybde = 0, iStreng = false, esc = false;
    for (let i = start; i < s.length; i++) {
      const c = s[i];
      if (esc) { esc = false; continue; }
      if (c === '\\') { esc = true; continue; }
      if (c === '"') { iStreng = !iStreng; continue; }
      if (iStreng) continue;
      if (c === aaben) dybde++;
      else if (c === luk && --dybde === 0) return s.slice(start, i + 1);
    }
    return null;
  };
  const kandidater = [];
  for (const [a, l] of (forventArray ? [['[', ']'], ['{', '}']] : [['{', '}'], ['[', ']']])) {
    for (let p = s.indexOf(a), n = 0; p >= 0 && n < 6; p = s.indexOf(a, p + 1), n++) {
      const k = balanceret(p, a, l);
      if (k) kandidater.push(k);
    }
  }
  for (const k of kandidater) {
    let j;
    try { j = JSON.parse(k); }
    catch (e) {
      try { j = JSON.parse(k.replace(/,\s*([}\]])/g, '$1')); }   // trailing komma
      catch (e2) { continue; }
    }
    if (!forventArray) { if (j && typeof j === 'object' && !Array.isArray(j)) return j; continue; }
    if (Array.isArray(j)) return j;
    const arr = j && typeof j === 'object' && Object.values(j).find(v => Array.isArray(v));
    if (arr) return arr;                                  // {"plan": [...]}
  }
  return null;
}
/* kort uddrag af svaret til fejlbeskeden - ellers er "kunne ikke laeses" ubrugelig */
function aiSvarUddrag(text) {
  const s = String(text || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim().replace(/\s+/g, ' ');
  return s ? ' AI svarede: "' + s.slice(0, 120) + (s.length > 120 ? '…' : '') + '"' : ' AI svarede ingenting.';
}

function toast(msg, isErr) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'show' + (isErr ? ' err' : '');
  clearTimeout(t._h);
  t._h = setTimeout(() => { t.className = ''; }, isErr ? 5000 : 2600);
}
function downloadFile(name, content, mime) {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime || 'text/plain;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function normName(s) { return String(s || '').toLowerCase().replace(/\s+/g, ' ').trim(); }

/* ---------------- ingrediens-skalering ---------------- */
/* Skalerer den ledende maengde i en ingredienslinje: "500 g mel" -> "750 g mel".
 * Forstaar decimaler (1,5 / 1.5), blandede tal (1 1/2), broeker (3/4) og
 * unicode-broeker (½ ¼ ¾ ⅓ ⅔ ⅛). Roerer ikke tal inde i teksten. */
const UFRAC = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 0.125, '⅜': 0.375, '⅝': 0.625, '⅞': 0.875 };
function parseQty(s) {
  s = String(s || '').trim();
  let m = s.match(/^(\d+)\s+(\d+)\s*\/\s*(\d+)/);              // 1 1/2
  if (m) return { val: +m[1] + (+m[2]) / (+m[3]), len: m[0].length };
  m = s.match(/^(\d+)\s*\/\s*(\d+)/);                          // 3/4
  if (m) return { val: (+m[1]) / (+m[2]), len: m[0].length };
  m = s.match(/^(\d+)\s*([½¼¾⅓⅔⅛⅜⅝⅞])/);                      // 1½
  if (m) return { val: +m[1] + UFRAC[m[2]], len: m[0].length };
  m = s.match(/^([½¼¾⅓⅔⅛⅜⅝⅞])/);                              // ½
  if (m) return { val: UFRAC[m[1]], len: m[0].length };
  m = s.match(/^(\d+(?:[.,]\d+)?)/);                           // 500 / 1,5
  if (m) return { val: num(m[1]), len: m[0].length };
  return null;
}
function fmtQty(n) {
  const r = Math.round(n * 100) / 100;
  /* uden tusindpunktum: parseQty laeser "1.600 g" som 1,6 g, naar varen laegges sammen */
  return r.toLocaleString('da-DK', { maximumFractionDigits: 2, useGrouping: false });
}
function scaleIngredient(line, factor) {
  if (!factor || factor === 1) return line;
  const s = String(line);
  const q1 = parseQty(s);
  if (!q1) return line;
  let out = fmtQty(q1.val * factor);
  let rest = s.slice(q1.len);
  /* interval: "2-3 fed hvidloeg" */
  const rm = rest.match(/^\s*[-–]\s*/);
  if (rm) {
    const q2 = parseQty(rest.slice(rm[0].length));
    if (q2) {
      out += '-' + fmtQty(q2.val * factor);
      rest = rest.slice(rm[0].length + q2.len);
    }
  }
  return out + rest;
}

/* ---------------- data-adgang ---------------- */
function reindex() {
  S.byKind = {};
  for (const it of S.items) {
    if (it.deleted) continue;
    (S.byKind[it.kind] = S.byKind[it.kind] || []).push(it);
  }
}
const K = kind => S.byKind[kind] || [];
const recipeById = id => K('recipe').find(r => r.id === id) || null;

/* ---------------- billeder ----------------
 * Fotoet ligger ikke i opskriften, men som sit eget item paa serveren. Kortene
 * peger paa /api/image/<id>?v=<imageVer>: URL'en skifter, naar billedet goer,
 * saa browseren kan cache den for evigt - og <img loading="lazy"> virker
 * foerst nu, hvor kilden er en rigtig URL og ikke en dataURL (en dataURL er
 * allerede en del af dokumentet og bliver aldrig udskudt). */
const imageSrc = r => (r && r.imageVer) ? `/api/image/${encodeURIComponent(r.id)}?v=${encodeURIComponent(r.imageVer)}` : '';
const hasImage = r => !!(r && (r.imageVer || r.image));
/* r.image kan stadig vaere sat midlertidigt: masse-importen gemmer en ekstern
 * URL, indtil localizeRemoteImages() henter billedet ned. */
const imageSrcOrRemote = r => imageSrc(r) || (r && r.image) || '';

async function saveRecipeImage(r, dataUrl) {
  const ver = String(Date.now());
  await api('/api/items', { body: { item: { id: 'img-' + r.id, kind: 'recipeImage', dataUrl } } });
  r.imageVer = ver;
  delete r.image;
  delete r.imageRemote;
  return ver;
}
async function deleteRecipeImage(r) {
  if (!r.imageVer) { delete r.image; return; }
  await api('/api/items', { body: { item: { id: 'img-' + r.id, kind: 'recipeImage', deleted: true } } });
  delete r.imageVer;
  delete r.image;
}

/* ---------------- delvise opskrifter ----------------
 * Login henter kun kort-felterne (titel, kategori, tid, stjerner ...). Resten
 * hentes, naar en opskrift aabnes - eller i baggrunden lige efter login.
 * `partial: true` markerer, at fremgangsmaade, noter mv. mangler endnu. */
async function ensureFull(r) {
  if (!r || r.kind !== 'recipe' || !r.partial) return r;
  try {
    const svar = await api('/api/items/' + encodeURIComponent(r.id));
    if (svar.item) for (const [k, v] of Object.entries(svar.item)) if (!(k in r)) r[k] = v;
  } catch (e) { toast('Kunne ikke hente opskriften: ' + e.message, true); return r; }
  delete r.partial;
  return r;
}

/* Fylder resten af opskrifterne paa i baggrunden lige efter login. Login venter
 * ikke paa den: kortene er nok til at tegne oversigten. Naar den er faerdig,
 * kan soegningen ogsaa kigge i ingredienserne igen. */
function hydrateItems() {
  if (S.hydrated) return Promise.resolve();
  /* koerer den allerede, saa vent paa DEN - ellers kan to kaldere tro, at
   * opskrifterne er fyldt ud, mens den ene stadig henter */
  if (S._hydrating) return S._hydrating;
  S._hydrating = (async () => {
    try {
      const svar = await api('/api/items');
      const kendte = new Map(S.items.map(x => [x.id, x]));
      for (const fuld of svar.items || []) {
        const cur = kendte.get(fuld.id);
        if (cur) {
          for (const [k, v] of Object.entries(fuld)) if (!(k in cur)) cur[k] = v;
          delete cur.partial;
        } else S.items.push(fuld);
      }
      reindex();
      S.hydrated = true;
      /* Tegn om, hvis noget paa siden afhaenger af ingredienserne: soegningen
       * kigger i dem, og raavare-panelet kan ikke taelle uden dem. Ellers ville
       * panelet blive staaende paa "Henter …", til brugeren selv roerte noget. */
      const f = S.recFilter || {};
      if (S.view === 'drinks' && S.drinksQ) render();
      if (S.view === 'recipes' && (f.q || S.raaOpen || (f.raavarer || []).length)) render();
    } catch (e) {
      /* ikke kritisk: ensureFull() henter den enkelte opskrift ved behov */
    } finally { S._hydrating = null; }
  })();
  return S._hydrating;
}

async function saveItem(it, quiet) {
  /* En delvis opskrift maa ALDRIG gemmes som den er - saa ville fremgangsmaade
   * og noter blive skrevet vaek. Hent det manglende foerst; lokale aendringer
   * vinder, fordi kun felter der IKKE findes lokalt fyldes paa. */
  if (it && it.kind === 'recipe' && it.partial) {
    try {
      const svar = await api('/api/items/' + encodeURIComponent(it.id));
      if (svar.item) for (const [k, v] of Object.entries(svar.item)) if (!(k in it)) it[k] = v;
      delete it.partial;
    } catch (e) { toast('Kunne ikke gemme: ' + e.message, true); return; }
  }
  it.updatedAt = new Date().toISOString();
  const idx = S.items.findIndex(x => x.id === it.id);
  if (idx >= 0) S.items[idx] = it; else S.items.push(it);
  reindex();
  try { await api('/api/items', { body: { item: it } }); if (!quiet) toast('Gemt'); }
  catch (e) { toast('Kunne ikke gemme: ' + e.message, true); }
}
async function deleteItem(it) {
  it.deleted = true;
  await saveItem(it, true);
  toast('Slettet');
}
async function saveBulk(items) {
  /* Samme fælde som i saveItem, men vaerre: categorizeImported() bulk-gemmer
   * ALLE opskrifter uden kategori ved app-start. Var de delvise, ville
   * fremgangsmaade og ingredienser blive skrevet vaek paa én gang. Ét
   * hydrate-kald fylder dem alle; ensureFull tager evt. efternoelere.
   * Begge sluger deres fejl, saa tjek BAGEFTER, at det faktisk lykkedes -
   * ét netvaerkshik under opstart maa ikke skrive noget vaek. Hellere
   * gemme intet end gemme halve opskrifter (samme valg som saveItem). */
  const delvis = x => x && x.kind === 'recipe' && x.partial;
  if (items.some(delvis)) {
    await hydrateItems();
    for (const x of items) if (delvis(x)) await ensureFull(x);
    if (items.some(delvis)) {
      toast('Kunne ikke gemme: opskrifterne kunne ikke hentes helt', true);
      return 0;
    }
  }
  for (const it of items) {
    /* billeder holdes ALDRIG i hukommelsen i browseren - de hentes via
     * /api/image, naar et kort faktisk vises */
    if (it.kind === 'recipeImage') continue;
    const idx = S.items.findIndex(x => x.id === it.id);
    if (idx >= 0) S.items[idx] = it; else S.items.push(it);
  }
  reindex();
  const r = await api('/api/items/bulk', { body: { items } });
  return r.imported;
}
async function saveSettings(patch) {
  const s = await api('/api/settings', { body: { settings: patch } });
  S.settings = Object.assign(S.settings, s);
  toast('Indstillinger gemt');
}

/* ---------------- modal ---------------- */
function openModal(html, onReady, wide) {
  const host = $('#modalHost');
  host.innerHTML = `<div class="modalback"><div class="modal${wide ? ' wide' : ''}">${html}</div></div>`;
  host.querySelector('.modalback').addEventListener('mousedown', e => {
    if (e.target === e.currentTarget) closeModal();
  });
  if (onReady) onReady(host.querySelector('.modal'));
}
function closeModal() { $('#modalHost').innerHTML = ''; }

async function confirmBox(text, verb) {
  return new Promise(resolve => {
    openModal(`<h2>Er du sikker?</h2><p>${esc(text)}</p>
      <div class="actions">
        <button class="btn" id="cfNo">Annullér</button>
        <button class="btn danger" id="cfYes">${esc(verb || 'Slet')}</button>
      </div>`, m => {
      m.querySelector('#cfNo').onclick = () => { closeModal(); resolve(false); };
      m.querySelector('#cfYes').onclick = () => { closeModal(); resolve(true); };
    });
  });
}

/* ---------------- hold skaermen taendt (Wake Lock) ---------------- */
async function setWakeLock(on) {
  if (on && !('wakeLock' in navigator)) {
    toast('Skærmlås kræver https (Wake Lock API er ikke tilgængeligt her)', true);
    return;
  }
  S.wakeOn = on;
  try { localStorage.setItem('kk_wake', on ? '1' : ''); } catch (e) {}
  if (on) {
    try {
      S.wakeSentinel = await navigator.wakeLock.request('screen');
      S.wakeSentinel.addEventListener('release', () => { S.wakeSentinel = null; });
      toast('Skærmen holdes tændt');
    } catch (e) {
      S.wakeOn = false;
      toast('Kunne ikke holde skærmen tændt: ' + e.message, true);
    }
  } else if (S.wakeSentinel) {
    try { await S.wakeSentinel.release(); } catch (e) {}
    S.wakeSentinel = null;
    toast('Skærmen må gerne slukke igen');
  }
  updateWakeBtn();
}
function updateWakeBtn() {
  const b = $('#wakeQuick');
  if (b) {
    b.classList.toggle('on', S.wakeOn);
    b.textContent = S.wakeOn ? '📱' : '📴';
    b.title = S.wakeOn ? 'Skærmen holdes tændt – klik for at slå fra'
                       : 'Skærmen må gerne slukke – klik for at holde den tændt';
  }
  const p = $('#wakePageBtn');
  if (p) {
    p.classList.toggle('primary', S.wakeOn);
    p.textContent = S.wakeOn ? '📱 Skærmen holdes tændt – slå fra' : '📱 Hold skærmen tændt';
  }
  /* kogetilstandens chip skal afspejle den faktiske tilstand */
  if (typeof CM !== 'undefined' && CM.recipe && !$('#cookMode').hidden) drawCookMode();
}
/* wake lock slippes naar fanen skjules - tag den igen */
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && S.wakeOn && !S.wakeSentinel && 'wakeLock' in navigator) {
    navigator.wakeLock.request('screen').then(sn => {
      S.wakeSentinel = sn;
      sn.addEventListener('release', () => { S.wakeSentinel = null; });
    }).catch(() => {});
  }
});

/* ---------------- print ---------------- */
/* document.title bliver browserens forslag til PDF-filnavn - saet et paent et
 * under print og gendan bagefter.
 * Navnet renses med Unicode-klasserne \p{L}\p{N} og u-flaget - IKKE \w, der kun
 * er ASCII: »Crème brûlée« ville blive til »Cr-me-br-l-e« (Beanledger v68). */
function printSheet(html, filename) {
  $('#printHost').innerHTML = html;
  const orig = document.title;
  if (filename) {
    document.title = String(filename)
      .replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 80) + '-' + isoDate();
    const restore = () => { document.title = orig; window.removeEventListener('afterprint', restore); };
    window.addEventListener('afterprint', restore);
    setTimeout(restore, 60000); // sikkerhedsnet hvis afterprint aldrig fyrer
  }
  setTimeout(() => window.print(), 60);
}
function printLogoHtml() {
  return S.settings.logo ? `<div class="plogo"><img src="${S.settings.logo}"></div>` : '';
}

/* ---------------- mad-hjaelpere: enheder, afdelinger, sammenlaegning, Paprika ---------------- */

/* ---- enhedsomregning (imperial -> metrisk) ---- */
const IMPERIAL_UNITS = [
  { re: /\bcups?\b/i,                 factor: 2.4,    unit: 'dl' },
  { re: /\bfl\.?\s*oz\.?\b/i,         factor: 29.6,   unit: 'ml' },
  { re: /\b(?:oz|ounces?)\b/i,        factor: 28.35,  unit: 'g' },
  { re: /\b(?:lbs?|pounds?)\b/i,      factor: 453.6,  unit: 'g' },
  { re: /\b(?:tsp|teaspoons?)\b/i,    factor: 1,      unit: 'tsk' },
  { re: /\b(?:tbsp|tablespoons?)\b/i, factor: 1,      unit: 'spsk' },
  { re: /\bquarts?\b/i,               factor: 9.5,    unit: 'dl' },
  { re: /\bpints?\b/i,                factor: 4.7,    unit: 'dl' },
  { re: /\binch(?:es)?\b|\b(\d)"/i,   factor: 2.54,   unit: 'cm' }
];
function hasImperial(recipe) {
  const all = (recipe.ingredients || []).concat(recipe.instructions || []).join('\n');
  return IMPERIAL_UNITS.some(u => u.re.test(all)) || /\d\s*°?\s*F\b/.test(all);
}
function convertLineToMetric(line) {
  let s = String(line);
  /* "1 1/2 cups mel" / "3/4 cup" / "1½ oz" / "2,5 lbs" foran en imperial enhed */
  s = s.replace(/(\d+\s+\d+\s*\/\s*\d+|\d+\s*\/\s*\d+|\d+(?:[.,]\d+)?\s*[½¼¾⅓⅔⅛]?|[½¼¾⅓⅔⅛])\s*(cups?|fl\.?\s*oz\.?|oz|ounces?|lbs?|pounds?|tsp|teaspoons?|tbsp|tablespoons?|quarts?|pints?|inch(?:es)?)\b/gi,
    (m, qty, unitWord) => {
      const parsed = parseQty(qty.trim());
      if (!parsed) return m;
      const u = IMPERIAL_UNITS.find(x => x.re.test(unitWord));
      if (!u) return m;
      const val = parsed.val * u.factor;
      const rounded = u.unit === 'g' || u.unit === 'ml' ? Math.round(val)
        : Math.round(val * 10) / 10;
      return fmtQty(rounded) + ' ' + u.unit;
    });
  /* fahrenheit -> celsius (rundes til naermeste 5) */
  s = s.replace(/(\d{2,3})\s*°?\s*F\b/g, (m, f) => Math.round((+f - 32) * 5 / 9 / 5) * 5 + ' °C');
  return s;
}
function convertRecipeToMetric(r) {
  r.ingredients = (r.ingredients || []).map(convertLineToMetric);
  r.instructions = (r.instructions || []).map(convertLineToMetric);
}

/* ---- gaet kategori paa en importeret opskrift ----
 * Sidens egen kategori bruges foerst, men den passer sjaeldent til ens egen
 * liste ("Baalmad", "Nem aftensmad" ...). Derfor ogsaa noegleord i titel og
 * tags: "Gullaschsuppe" -> Suppe. Mest specifikke regler foerst, saa
 * "Kartoffelsalat" bliver Salat og ikke Hovedret. */
const CAT_RULES = [
  ['Suppe', /suppe|soup\b/],
  ['Salat', /salat|coleslaw/],
  ['Kage & bagværk', /kage|brød|bolle|muffin|cookie|tærte|scone|croissant|cupcake|brownie|snegl|kringle|bagværk|kiks|vaffel|pandekag|klejne|marengs/],
  ['Dessert', /dessert|sorbet|mousse|tiramisu|budding|kompot|trifli|panna cotta|trøffel|trøfler|creme brulee|fromage|isdessert/],
  ['Morgenmad', /morgenmad|brunch|grød|havregr|müsli|granola|omelet|æggekage|smoothiebowl/],
  ['Drikkevarer', /drink|smoothie|juice|cocktail|kaffe|\bte\b|saft|milkshake|lemonade|glögg|gløgg/],
  ['Forret', /forret|tapas|canapé|snacks?\b/],
  ['Tilbehør', /tilbehør|dressing|\bdip\b|pesto|salsa|marinade|syltede|remoulade|\bsauce\b|kompot|chutney|rødkål/],
  ['Hovedret', /hovedret|aftensmad|middag|gryde|steg\b|pasta|spaghetti|lasagne|risotto|curry|burger|pizza|frikadell|wok\b|gratin|bøf|fisk|kylling|kød|tærte|ret\b/]
];
function guessCategory(rec) {
  const cats = app().categories || [];
  if (!cats.length) return '';
  /* 1) sidens egen kategori mod brugerens liste. Sammenlign fra ordets START
   * ("Supper" ~ "Suppe"), IKKE som fri substring - ellers ville sidens
   * "Aftensmad" matche en kategori ved navn "Mad". Sider angiver ofte flere,
   * adskilt af komma. */
  const src = normName(rec.sourceCategory || rec.category || '');
  for (const del of src.split(/[,/|·•]+/).map(s => s.trim()).filter(Boolean)) {
    const match = cats.find(c => {
      const n = normName(c);
      return n.length >= 4 && (del === n || del.startsWith(n) || n.startsWith(del));
    });
    if (match) return match;
  }
  /* 2) noegleord i sidens kategori, tags og titel */
  const tekst = normName([src, (rec.tags || []).join(' '), rec.title || ''].join(' '));
  for (const [navn, re] of CAT_RULES) {
    if (!re.test(tekst)) continue;
    const n = normName(navn);
    const match = cats.find(c => normName(c) === n) ||
      cats.find(c => normName(c).includes(n.split(' ')[0]) || n.includes(normName(c)));
    if (match) return match;
  }
  return '';
}
/* saet kategori paa importerede opskrifter, der mangler den. Hver opskrift
 * proeves kun én gang (catChecked), saa et bevidst fjernet valg ikke kommer igen. */
async function categorizeImported() {
  const mangler = K('recipe').filter(r => !r.category && !r.catChecked && (r.url || r.sourceCategory));
  if (!mangler.length) return 0;
  let n = 0;
  for (const r of mangler) {
    const c = guessCategory(r);
    if (c) { r.category = c; n++; }
    r.catChecked = true;
  }
  await saveBulk(mangler);
  return n;
}

/* ---- indkoebslistens afdelinger (regelbaseret; AI kan tage resten) ---- */
const SHOP_SECTIONS = ['Frugt & grønt', 'Kød & fisk', 'Mejeri & køl', 'Frost', 'Brød', 'Kolonial', 'Krydderier', 'Drikkevarer', 'Andet'];
const SECTION_RULES = [
  ['Frugt & grønt', /løg|hvidløg|kartof|gulerod|guleroedder|gulerødder|tomat(?!.*dåse)|agurk|peberfrug|salat|spinat|broccoli|blomkål|squash|aubergine|champignon|svampe|citron|lime|appelsin|æble|banan|bær|avocado|porre|selleri|ingefær|chili|krydderurt|persille|basilikum|koriander|dild|purløg|forårsløg|rødbede|græskar|majs|ærter(?!.*frost)|bønner(?!.*dåse)|kål|frugt/i],
  ['Kød & fisk', /kylling|okse|svin|hakket|kød|bacon|skinke|pølse|chorizo|lam|kalkun|(^| )and( |$)|andebryst|andelår|andesteg|laks|torsk|fisk|reje|tun(?!.*dåse)|muslinge|filet|mørbrad|culotte|entrecote|frikadelle/i],
  ['Mejeri & køl', /mælk|fløde|smør(?!rebrød)|ost|yoghurt|skyr|creme fraiche|cremefraiche|æg(?:$|\s)|parmesan|mozzarella|feta|hytteost|kærnemælk|mascarpone|ricotta|halloumi|tortilla(?:pandekage)?|hummus/i],
  ['Frost', /frost|frossen|frosne|(^| )is( |,|$)/i],     // v47: ikke "flormelis"
  ['Brød', /brød|bolle|baguette|rugbrød|toast|pita|naan|croissant/i],
  ['Krydderier', /salt|peber(?!frug)|paprika(?:pulver)?|spidskommen|kommen|karry|gurkemeje|kanel|kardemomme|muskat|oregano|timian(?:,)?\s*tørret|tørret timian|laurbær|chiliflager|bouillon|fond|krydderi/i],
  ['Drikkevarer', /vand(?:$|\s)|juice|sodavand|øl(?:$|\s)|vin(?:$|\s|,)|rødvin|hvidvin|kaffe|te(?:$|\s)/i],
  ['Kolonial', /mel|sukker|gryn|ris(?:$|\s)|pasta|spaghetti|nudler|olie|eddike|balsamico|dåse|passata|ketchup|sennep|mayo|soja|honning|sirup|chokolade|kakao|nødder|mandler|rosiner|linser|kikærter|kokosmælk|tomatpuré|gær|bagepulver|vanilje|husblas|couscous|bulgur|quinoa|havregryn|müsli|marmelade|peanutbutter|kapers|oliven|ansjos|tortillachips/i]
];
/* v47: Paa dansk staar hovedordet SIDST i et sammensat ord - majsmel er mel,
 * aeblecidereddike er eddike, kyllingebouillon er bouillon. Disse regler ser
 * paa ordets ENDE og spoerges foer SECTION_RULES, der ellers fanger forleddet
 * (majs -> Frugt & groent, kylling -> Koed & fisk). */
const SECTION_HOVEDORD = [
  ['Frost', /frost|frossen|frosne|(fløde|vanilje|chokolade|jordbær|lakrids|mælke)is( |,|$)|sorbet/i],
  ['Kolonial', /(^| )dåser?( |$)/i],               // "1 dåse majs/tomater/tun"
  ['Krydderier', /(pulver|flager|bouillon|bouillonterning|fond|krydderi|krydderiblanding)( |,|$)|laurbær/i],
  ['Kolonial', /(mel|melis|eddike|olie|sirup|stivelse|puré|pure|kokosmælk|gryn|chips|marmelade|syltetøj)( |,|$)/i],
  ['Drikkevarer', /(juice|saft|sodavand|most)( |,|$)/i]
];
function guessSection(text) {
  const t = normName(text);
  for (const [section, re] of SECTION_HOVEDORD) if (re.test(t)) return section;
  for (const [section, re] of SECTION_RULES) if (re.test(t)) return section;
  return '';
}

/* ---- sammenlaegning af ens varer ---- */
/* "500 g mel" -> {qty: 500, unit: 'g', name: 'mel'}; uden maengde -> {name} */
const UNIT_WORDS = /^(g|gram|kg|ml|cl|dl|l|liter|tsk|spsk|stk|styk|knsp|fed|dåse|dåser|glas|pose|poser|bundt|pakke|pakker|bakke|bakker|håndfuld)\.?\s+/i;
const UNIT_NORM = { gram: 'g', liter: 'l', styk: 'stk', dåser: 'dåse', poser: 'pose', pakker: 'pakke', bakker: 'bakke' };
function parseShopText(text) {
  let s = String(text || '').trim();
  const q2 = parseQty(s);
  let qty = null, unit = '';
  if (q2) {
    qty = q2.val;
    s = s.slice(q2.len).trim();
    const um = s.match(UNIT_WORDS);
    if (um) {
      unit = um[1].toLowerCase().replace(/\.$/, '');
      unit = UNIT_NORM[unit] || unit;
      s = s.slice(um[0].length).trim();
    }
  }
  return { qty, unit, name: s };
}
function mergeKey(p) {
  /* navnet normaliseres let: smaa bogstaver, uden "frisk(e)/finthakket"-stoej efter komma */
  return p.unit + '|' + normName(p.name.split(',')[0]);
}
/* laegger aabne varer med samme navn+enhed sammen; returnerer antal sammenlagte */
async function mergeShoppingItems() {
  const open = K('shopItem').filter(i => !i.done);
  const groups = new Map();
  for (const it of open) {
    const p = parseShopText(it.text);
    if (!p.name) continue;
    const key = mergeKey(p);
    (groups.get(key) || groups.set(key, []).get(key)).push({ it, p });
  }
  const changed = [];
  let merged = 0;
  for (const arr of groups.values()) {
    if (arr.length < 2) continue;
    const withQty = arr.filter(x => x.p.qty != null);
    const keeper = arr[0].it;
    if (withQty.length >= 2) {
      const sum = withQty.reduce((a, x) => a + x.p.qty, 0);
      const p0 = arr[0].p;
      keeper.text = fmtQty(sum) + (p0.unit ? ' ' + p0.unit : '') + ' ' + p0.name;
    }
    /* er andet end menuens egne varer regnet med, maa menuen ikke laengere erstatte varen */
    if (!arr.every(x => x.it.menuId === keeper.menuId)) delete keeper.menuId;
    keeper.group = arr.every(x => x.it.group === keeper.group) ? keeper.group : 'Flere opskrifter';
    changed.push(keeper);
    for (const x of arr.slice(1)) { x.it.deleted = true; changed.push(x.it); merged++; }
  }
  if (changed.length) await saveBulk(changed);
  return merged;
}

/* ---- forraad: er en ingrediens allerede paa lager? ---- */
function inPantry(text) {
  const t = normName(text);
  return K('pantryItem').some(p => {
    const n = normName(p.text);
    return n.length >= 3 && t.includes(n);
  });
}

/* ---------------- Paprika-import (.paprikarecipes) ---------------- */
/* Formatet er et zip-arkiv med en .paprikarecipe-fil (gzippet JSON) pr. opskrift. */
async function unzipEntries(buf) {
  const dv = new DataView(buf);
  /* find End of Central Directory bagfra */
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66000); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Ikke en gyldig zip-fil');
  const count = dv.getUint16(eocd + 10, true);
  let off = dv.getUint32(eocd + 16, true);
  const entries = [];
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(off, true) !== 0x02014b50) break;
    const method = dv.getUint16(off + 10, true);
    const compSize = dv.getUint32(off + 20, true);
    const nameLen = dv.getUint16(off + 28, true);
    const extraLen = dv.getUint16(off + 30, true);
    const commentLen = dv.getUint16(off + 32, true);
    const localOff = dv.getUint32(off + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(buf, off + 46, nameLen));
    /* datastarten findes via den LOKALE header (dens navn/extra kan afvige) */
    const lNameLen = dv.getUint16(localOff + 26, true);
    const lExtraLen = dv.getUint16(localOff + 28, true);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    entries.push({ name, method, data: new Uint8Array(buf, dataStart, compSize) });
    off += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}
async function decompress(bytes, format) {
  const ds = new DecompressionStream(format);
  const stream = new Blob([bytes]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
/* "1 hour 15 mins" / "45 min" / "1,5 time" -> minutter */
function parseTimeText(s) {
  s = String(s || '').toLowerCase();
  if (!s.trim()) return null;
  let min = 0;
  const h = s.match(/(\d+(?:[.,]\d+)?)\s*(?:hours?|hrs?|timers?|time[rn]?|t\b)/);
  if (h) min += num(h[1]) * 60;
  const m = s.match(/(\d+)\s*(?:minutes?|mins?|minutter|min\b)/);
  if (m) min += +m[1];
  if (!min) { const bare = s.match(/^(\d+)$/); if (bare) min = +bare[1]; }
  return min ? Math.round(min) : null;
}
function b64ToBlob(b64, mime) {
  const bin = atob(b64.replace(/\s/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime || 'image/jpeg' });
}
async function paprikaToRecipe(j) {
  const cats = app().categories || [];
  const pCats = Array.isArray(j.categories) ? j.categories : [];
  const category = cats.find(c => pCats.some(pc => normName(pc) === normName(c))) || '';
  let image = '';
  if (j.photo_data) {
    try { image = await blobToScaledDataUrl(b64ToBlob(j.photo_data)); } catch (e) {}
  }
  const split = s => String(s || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean)
    .map(l => /^[A-ZÆØÅ0-9 &-]{3,40}:$/.test(l) ? '## ' + l.replace(/:$/, '') : l);
  return {
    id: uid(), kind: 'recipe',
    title: String(j.name || '(uden titel)').trim(),
    description: String(j.description || '').trim(),
    image,
    url: String(j.source_url || '').trim(),
    ingredients: split(j.ingredients),
    instructions: split(j.directions),
    prepMin: parseTimeText(j.prep_time),
    cookMin: parseTimeText(j.cook_time),
    totalMin: parseTimeText(j.total_time),
    servings: (() => { const m = String(j.servings || '').match(/\d+/); return m ? +m[0] : null; })(),
    yieldText: String(j.servings || ''),
    category,
    tags: pCats.filter(c => normName(c) !== normName(category)).slice(0, 8),
    rating: Math.min(5, Math.max(0, parseInt(j.rating, 10) || 0)),
    favorite: false,
    toTry: false,
    notes: [j.notes, j.nutritional_info ? 'Ernæring (fra Paprika): ' + j.nutritional_info : '']
      .filter(Boolean).join('\n\n').trim(),
    createdAt: j.created ? new Date(j.created).toISOString() : new Date().toISOString()
  };
}
async function importPaprikaFile(file, onProgress) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Din browser understøtter ikke DecompressionStream – prøv en nyere browser');
  }
  const buf = await file.arrayBuffer();
  let payloads = [];
  if (/\.paprikarecipe$/i.test(file.name)) {
    payloads = [new Uint8Array(buf)]; // enkelt opskrift (gzip direkte)
  } else {
    const entries = await unzipEntries(buf);
    for (const e of entries) {
      if (!/\.paprikarecipe$/i.test(e.name)) continue;
      payloads.push(e.method === 8 ? await decompress(e.data, 'deflate-raw') : e.data);
    }
  }
  if (!payloads.length) throw new Error('Fandt ingen opskrifter i filen – er det en Paprika-eksport (.paprikarecipes)?');
  const existing = new Set(K('recipe').map(r => normName(r.title)));
  const out = { imported: 0, skipped: 0, failed: 0 };
  const batch = [];
  for (let i = 0; i < payloads.length; i++) {
    if (onProgress) onProgress(i + 1, payloads.length);
    try {
      const jsonBytes = await decompress(payloads[i], 'gzip');
      const j = JSON.parse(new TextDecoder().decode(jsonBytes));
      if (existing.has(normName(j.name))) { out.skipped++; continue; }
      const rec = await paprikaToRecipe(j);
      existing.add(normName(rec.title));
      /* billedet ud i sit eget item, saa opskriften bliver ved med at vaere let */
      if (rec.image && /^data:/.test(rec.image)) {
        batch.push({ id: 'img-' + rec.id, kind: 'recipeImage', dataUrl: rec.image });
        rec.imageVer = String(Date.now());
      }
      delete rec.image;
      batch.push(rec);
      out.imported++;
    } catch (e) { out.failed++; }
    if (batch.length >= 25) { await saveBulk(batch.splice(0)); }
  }
  if (batch.length) await saveBulk(batch);
  return out;
}

/* ---------------- frokost ----------------
 * Kokkeri har ingen Frokost-KATEGORI, og det skal den heller ikke have: en
 * opskrift kan kun have én kategori, og "Frokostsalat" er allerede en Salat.
 * Til gengaeld VED dine data det godt - maalt paa 12.296 opskrifter stod ordet
 * 828 gange i sidens egen kategori (sourceCategory) og 708 gange i tags, men
 * kun 13 gange i titlen. Derfor er frokost et FILTER paa tvaers af kategorier,
 * ikke en kategori. Felterne er alle med i KORT_FELTER, saa det virker uden
 * hydrering. */
const FROKOST_RE = /frokost|madpakke|madkasse|brunch|smørrebrød|sandwich|\bwrap\b|panini|\bpita\b|toast|croque|æggekage|omelet|frittata|tapas|\bbowl\b|quiche|let ret|letret|mellemmåltid/;
function erFrokost(r) {
  if (!r) return false;
  /* v33: "Frokost" kan nu ogsaa vaelges som kategori. Har man selv sat den,
   * er det et staerkere signal end nogen ordliste - ellers ville filteret
   * skjule netop de opskrifter, man udtrykkeligt har maerket som frokost. */
  if (normName(r.category) === 'frokost') return true;
  return FROKOST_RE.test(normName([r.sourceCategory || '', (r.tags || []).join(' '), r.title || ''].join(' ')));
}

/* ---------------- kilde (grunddomaene) ----------------
 * Kun vaerten uden "www." - ikke hele adressen. Bruges baade til filteret paa
 * Opskrifter og til oversigten i masse-importen. */
function recipeHost(r) {
  if (!r || !r.url) return '';
  try { return new URL(r.url).hostname.replace(/^www\./, ''); } catch (e) { return ''; }
}
/* Domaener med antal, stoerste foerst. Regnes over hele biblioteket, saa tallet
 * er "hvor mange har jeg herfra", ikke "hvor mange matcher de oevrige filtre". */
function kildeListe() {
  const pr = new Map();
  for (const r of K('recipe')) {
    const h = recipeHost(r);
    if (h) pr.set(h, (pr.get(h) || 0) + 1);
  }
  return [...pr.entries()].map(([vaert, n]) => ({ vaert, n })).sort((a, b) => b.n - a.n);
}

/* ---------------- "Hvad kan jeg lave?" ----------------
 * Opslag i BRUGERENS EGNE ingredienslister - ikke AI. Ingredienserne ligger
 * allerede som tekst pr. opskrift, og et regelbaseret match rammer praecist:
 * maalt paa 2539 opskrifter gav "kylling" 221 rigtige mod 7 falske, hvor ordet
 * kun optraadte som kyllingebouillon (dem sorterer SMAGSORD fra).
 *
 * Grupperne er kuraterede regexer - samme moenster som SECTION_RULES og
 * CAT_RULES - fordi danske sammensatte ord ikke kan klares med praefiks alene:
 * "kylling" findes forrest i kyllingebryst, men "koed" staar BAGEST i oksekoed
 * og hakkekoed. Taellingen og raekkefoelgen kommer derimod fra biblioteket, saa
 * listen foelger med, naar det vokser, og tomme grupper skjules. */
const SMAGSORD = /(bouillon|fond|suppeterning|krydderi|essens|aroma|ekstrakt)/;
/* Tredje felt er RAEKKEFOELGEN: 1 = koed og fisk, 2 = groent og kulhydrat,
 * 3 = basisvarer. Sorteres der kun efter antal, ligger "Floede & maelk" (853)
 * og "Ost" (583) oeverst - men man vaelger sjaeldent en ret ud fra, at man har
 * maelk. Inden for hver gruppe afgoer antallet i BRUGERENS bibliotek. */
const RAAVARE_GRUPPER = [
  ['Kylling',         /kylling|unghane|hønse|hane\b/, 1],
  ['Hakket kød',      /hakket (okse|svine|kalve|lamme|kyllinge|kalkun)?kød|hakkekød|hakket (okse|svin|kalv|lam)|\bfars\b|oksefars|svinefars|kødfars/, 1],
  ['Oksekød',         /oksekød|okseinderlår|culotte|entrecote|ribeye|bøf(?!fel)|okseklump|tyndstegsfilet|højreb/, 1],
  ['Svinekød',        /svinekød|flæsk|nakkefilet|svinemørbrad|kotelet|bacon|skinke|pancetta/, 1],
  ['Lam',             /lammekød|lammekølle|lammefilet|lammekotelet|\blam\b/, 1],
  ['Kalkun',          /kalkun/, 1],
  ['Fisk',            /laks|torsk|rødspætte|makrel|tun\b|sej\b|kulmule|hellefisk|fiskefilet|\bfisk\b/, 1],
  ['Skaldyr',         /rejer|muslinger|krebse|hummer|blæksprutte|jomfruhummer/, 1],
  /* IKKE \bæg\b: JavaScripts ordgraense er ASCII-baseret, saa æ taeller ikke
   * som bogstav, og /\bæg\b/ matcher ALDRIG "2 æg". Gruppen har undertalt
   * siden v22. raaNorm() giver mellemrums-adskilte ord, saa (^| ) duer. */
  ['Æg',              /(^| )æg( |$)|æggeblomme|æggehvide/, 1],
  ['Pasta',           /pasta|spaghetti|penne|tagliatelle|lasagne|makaroni|fusilli|orzo/, 2],
  ['Ris',             /\bris\b|risotto|jasminris|basmati|grødris/, 2],
  ['Kartofler',       /kartof/, 2],
  ['Bønner & linser', /kikærter|linser|kidneybønner|sorte bønner|hvide bønner|bønner/, 2],
  ['Svampe',          /champignon|svampe|portobello|karljohan|shiitake/, 2],
  ['Broccoli & kål',  /broccoli|blomkål|spidskål|hvidkål|rødkål|grønkål|rosenkål/, 2],
  ['Tomater',         /tomat/, 2],
  ['Squash & auberginer', /squash|zucchini|aubergine/, 2],
  ['Spinat',          /spinat/, 2],
  ['Ost',             /\bost\b|mozzarella|feta|parmesan|cheddar|flødeost/, 3],
  ['Fløde & mælk',    /piskefløde|madlagningsfløde|\bfløde\b|\bmælk\b|kærnemælk|creme fraiche|cremefraiche/, 3]
];
const raaNorm = s => String(s || '').toLowerCase().replace(/[^a-zæøå0-9 ]/g, ' ').replace(/\s+/g, ' ');
/* Fritekst bliver til et almindeligt delstrengs-match: paa dansk staar hovedordet
 * tit sidst i et sammensat ord ("porre" i "forårsporrer"), saa praefiks duer ikke. */
const raaFritRe = tekst => {
  const t = raaNorm(tekst).trim();
  return t.length < 3 ? null : new RegExp(t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
};

/* Ingredienslinjerne uden sektions-overskrifter, normaliseret. Caches pr.
 * opskrift, saa 2539 opskrifter x 20 regexer ikke koeres ved hver render. */
function raavareLinjer(r) {
  const noegle = r.id + '|' + (r.updatedAt || '');
  if (!S._raaLinjer) S._raaLinjer = new Map();
  let v = S._raaLinjer.get(noegle);
  if (!v) {
    v = (r.ingredients || []).filter(l => !/^##/.test(l)).map(raaNorm);
    S._raaLinjer.set(noegle, v);
  }
  return v;
}
/* Matcher opskriften raavaren? Linjer hvor ordet KUN optraeder som smagsgiver
 * (kyllingebouillon, oksefond) taeller ikke - retten er ikke en kyllingeret. */
function harRaavare(r, re) {
  const traef = raavareLinjer(r).filter(l => re.test(l));
  return traef.length > 0 && !traef.every(l => SMAGSORD.test(l));
}
/* Hvor mange af de valgte raavarer har opskriften? */
function raavareTraef(r, valgte) {
  let n = 0;
  for (const v of valgte) if (v.re && harRaavare(r, v.re)) n++;
  return n;
}
/* Grupper med antal, stoerste foerst. Tomme grupper vises ikke. */
function raavareListe() {
  const rec = K('recipe');
  return RAAVARE_GRUPPER
    .map(([navn, re, rang]) => ({ navn, re, rang: rang || 2, n: rec.reduce((a, r) => a + (harRaavare(r, re) ? 1 : 0), 0) }))
    .filter(g => g.n > 0)
    .sort((a, b) => a.rang - b.rang || b.n - a.n);
}
/* De valgte (grupper + fritekst) som {navn, re}-objekter */
function valgteRaavarer() {
  return (S.recFilter.raavarer || []).map(navn => {
    const g = RAAVARE_GRUPPER.find(x => x[0] === navn);
    return { navn, re: g ? g[1] : raaFritRe(navn) };
  }).filter(v => v.re);
}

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

/* ---------------- Overblik ---------------- */
RENDER.dash = () => {
  const recipes = K('recipe');
  const favs = recipes.filter(r => r.favorite);
  const vilProeve = recipes.filter(r => r.toTry);
  const today = isoDate();
  const monday = mondayOf();
  const weekDates = [...Array(7)].map((_, i) => addDays(monday, i));
  const planned = K('planEntry').filter(e => weekDates.includes(e.date));
  const shopOpen = K('shopItem').filter(i => !i.done).length;

  /* de naeste 3 dages madplan */
  const upcoming = [];
  for (let i = 0; i < 3; i++) {
    const d = addDays(today, i);
    const entries = K('planEntry').filter(e => e.date === d);
    upcoming.push({ date: d, entries });
  }
  const dayName = d => d === today ? 'I dag' : d === addDays(today, 1) ? 'I morgen'
    : WEEKDAYS_DA[(new Date(d + 'T00:00:00').getDay() + 6) % 7];

  const latest = recipes.slice().sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))).slice(0, 4);

  return pageHead(app().appTitle || 'Kokkeri', 'Dit lokale opskrifts-bibliotek',
      `<button class="btn" id="dashRandom">🎲 Tilfældig opskrift</button>
       <button class="btn primary" id="dashImport">🌐 Importér fra URL</button>`) + `

  <div class="cards">
    <div class="card"><div class="lbl">Opskrifter</div><div class="big">${recipes.length}</div>
      <div class="note">${favs.length} favoritter${vilProeve.length
        ? ` · <a href="#" id="dashTry">🔖 ${vilProeve.length} skal prøves</a>` : ''}</div></div>
    <div class="card"><div class="lbl">Madplan (uge ${isoWeekNo(monday)})</div><div class="big">${planned.length}</div>
      <div class="note">planlagte måltider</div></div>
    <div class="card"><div class="lbl">Indkøbsliste</div><div class="big">${shopOpen}</div>
      <div class="note">varer mangler</div></div>
    <div class="card"><div class="lbl">Timere</div><div class="big">${S.timers.length}</div>
      <div class="note">${S.timers.some(t => t.ringing) ? '⏰ en timer ringer!' : S.timers.length ? 'i gang' : 'ingen aktive'}</div></div>
  </div>

  <h2>De næste dage</h2>
  <div class="panelbox">
    ${upcoming.map(u => `
      <div class="dashday">
        <strong class="dagnavn">${dayName(u.date)}</strong>
        <span class="muted small dagdato">${fmtDate(u.date)}</span>
        <span class="dagretter">${u.entries.length ? u.entries.map(e => {
          const r = e.recipeId ? recipeById(e.recipeId) : null;
          return r ? `<a href="#" data-rec="${r.id}" class="planlink">🍽️ ${esc(r.title)}</a>`
                   : `<span>🍽️ ${esc(e.text || '')}</span>`;
        }).join('') : '<span class="muted">intet planlagt</span>'}</span>
      </div>`).join('')}
    <div style="margin-top:10px"><button class="btn small" id="dashToPlan">📅 Åbn madplanen</button></div>
  </div>

  ${latest.length ? `<h2>Seneste opskrifter</h2>
  <div class="recgrid">${latest.map(r => recipeCardHtml(r)).join('')}</div>` : `
  <div class="panelbox center" style="padding:40px">
    <div style="font-size:40px">🍳</div>
    <h2 style="margin-top:8px">Velkommen til Kokkeri</h2>
    <p class="muted">Kom i gang ved at importere en opskrift fra en URL – appen trækker selv titel,
    ingredienser og fremgangsmåde ud af siden.</p>
    <button class="btn primary" id="dashImport2">🌐 Importér din første opskrift</button>
  </div>`}`;
};

RENDER.dash_bind = () => {
  $('#dashRandom').onclick = randomRecipe;
  $('#dashImport').onclick = importUrlModal;
  const i2 = $('#dashImport2');
  if (i2) i2.onclick = importUrlModal;
  $('#dashToPlan').onclick = () => goto('plan');
  const tryLink = $('#dashTry');
  if (tryLink) tryLink.onclick = e => { e.preventDefault(); visVilProeve(); };
  $$('.planlink').forEach(a => a.onclick = e => { e.preventDefault(); goto('recipeDetail', a.dataset.rec); });
  bindRecipeCards();
};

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

function recipeCardHtml(r, medKatVaelger, knap) {
  const time = recipeTotalMin(r);
  /* Bogen vises kun, naar man sorterer eller filtrerer paa den - ellers fylder
   * den paa hvert eneste kort */
  const f = S.recFilter || {};
  const visBog = r.book && (f.sort === 'bog' || f.sort === 'forfatter' || f.bog);
  const cats = app().categories || [];
  const src = imageSrcOrRemote(r);
  return `<div class="reccard" data-rec="${r.id}">
    <div class="recimg">${src ? `<img src="${esc(src)}" alt="" loading="lazy">` : erDrink(r) ? '🍸' : '🍽️'}</div>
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
      ${knap || ''}
    </div>
  </div>`;
}
function bindRecipeCards() {
  $$('.reccard[data-rec]').forEach(c => c.onclick = () => {
    S.detailFra = { id: c.dataset.rec, view: S.view };   // tilbage-linket
    goto('recipeDetail', c.dataset.rec);
  });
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

/* aabnet fra Drinks: tilbage til den side - ellers staar festens gaester pludselig
 * i hele opskriftslisten */
const fraDrinks = id => !!(S.detailFra && S.detailFra.id === id && S.detailFra.view === 'drinks');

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
      <p class="small" style="margin:0 0 6px"><a href="#" id="backToList">← ${fraDrinks(r.id) ? 'Drinks' : 'Opskrifter'}</a></p>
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
    ${S.settings.hutiSet && S.settings.aiKeySet ? '<button class="btn small" id="wineBtn" title="Forslag blandt vin og champagne i huti">🍷 Vinforslag</button>' : ''}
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
  $('#backToList').onclick = e => { e.preventDefault(); S.detailServings = null; goto(fraDrinks(r.id) ? 'drinks' : 'recipes'); };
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

/* ---------------- vinforslag (v65: vin og champagne i huti) ----------------
 * Serveren slaar opskriften op og lader AI'en vaelge blandt flaskerne i huti.
 * Koderne oversaettes her. */
const VIN_MAD = { beef: 'okse', lamb: 'lam', game: 'vildt', pork: 'svin', veal: 'kalv', poultry: 'fjerkræ',
  cured_meat: 'pålæg', rich_fish: 'fed fisk', lean_fish: 'hvid fisk', shellfish: 'skaldyr', pasta: 'pasta',
  mushrooms: 'svampe', vegetarian: 'grønt', spicy: 'stærkt', soft_cheese: 'blød ost', hard_cheese: 'lagret ost',
  blue_cheese: 'blåskimmel', goat_cheese: 'gedeost', appetizer: 'snacks', sweet_dessert: 'dessert',
  fruit_dessert: 'frugtdessert', chocolate: 'chokolade' };
const VIN_GRUND = { in_window: 'i sit drikkevindue', drink_soon: 'bør drikkes snart', too_young: 'stadig for ung' };
function wineModal(r) {
  const vis = (indhold) => openModal(`<h2>🍷 Vin til "${esc(r.title)}"</h2>${indhold}
    <div class="rowflex" style="justify-content:flex-end;margin-top:14px"><button class="btn" id="wineClose">Luk</button></div>`,
  m => { m.querySelector('#wineClose').onclick = closeModal; });
  vis('<p class="muted">Spørger vinkælderen …</p>');
  api('/api/vin/forslag', { body: { recipeId: r.id, limit: 4 } }).then(d => {
    if (!$('#wineClose')) return;          // vinduet er lukket i mellemtiden
    const laest = d.foods.map(f => VIN_MAD[f] || f).join(', ');
    let html = '';
    if (d.empty) {
      html = '<p>Der er ingen vin eller champagne i huti endnu.</p>';
    } else if (!d.foods.length && !d.suggestions.length) {
      html = '<p>AI’en kunne ikke læse retten. Prøv at give opskriften en kategori, eller nævn hovedingrediensen i titlen.</p>';
    } else {
      if (d.foods.length) html = `<p class="small muted">Læst som: ${esc(laest)}</p>`;
      html += !d.suggestions.length ? '<p>Ingen af flaskerne i huti passer til den ret lige nu.</p>'
        : '<ol class="winelist">' + d.suggestions.map(v => {
            const om = [v.places.length ? v.places.slice(0, 2).join(', ') : 'mangler plads',
              v.bottles === 1 ? 'sidste flaske' : v.bottles + ' flasker',
              ...v.reasons.map(g => VIN_GRUND[g] || g)].filter(Boolean).map(esc).join(' · ');
            return `<li>
            <strong>${esc(v.producer)}</strong> ${esc(v.name)}${v.vintage ? ' ' + esc(String(v.vintage)) : ''}
            ${v.why ? `<div class="small">${esc(v.why)}</div>` : ''}
            <div class="small muted">${om}</div>
          </li>`; }).join('') + '</ol>';
    }
    if (!d.empty) html += '<p class="small muted">Valgt af Kokkeris AI blandt vin og champagne i huti.</p>';
    html += `<p class="small"><a href="${esc(d.cellarUrl)}" target="_blank" rel="noopener">Åbn flaskerne i huti ↗</a></p>`;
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

/* ---------------- Masse-import: crawl et helt site ----------------
 * Kokkeri henter selv siderne og koerer dem gennem den almindelige parser
 * (JSON-LD -> microdata -> evt. AI). Selve hentningen koerer som et BAGGRUNDSJOB
 * paa serveren, saa browseren kan lukkes undervejs - et site kan vaere tusindvis
 * af sider a ~1,4 sek.
 * Offentlige sider (valdemarsro.dk, madbanditten.dk ...) kraever intet. Ligger
 * indholdet bag login, indsaettes ens EGEN session-cookie; den gemmes aldrig paa
 * disk og slettes, naar jobbet slutter. */

const SI = { urls: [], cookie: '', userAgent: '', origin: '', poll: null };

/* samme normalisering som serverens normUrl(): uden protokol og trailing slash */
function normUrlFront(u) {
  return String(u || '').replace(/^https?:\/\//i, '').replace(/\/+$/, '').toLowerCase();
}

/* traek cookie/user-agent/url ud af en indsat "Copy as cURL"-kommando */
function parseCurl(text) {
  const out = { url: '', cookie: '', userAgent: '' };
  const s = String(text || '');
  const u = s.match(/curl\s+(?:-[A-Za-z-]+\s+)*['"]?(https?:\/\/[^'"\s]+)/i);
  if (u) out.url = u[1];
  for (const m of s.matchAll(/-H\s+(['"])(.*?)\1/gs)) {
    const line = m[2], i = line.indexOf(':');
    if (i < 0) continue;
    const navn = line.slice(0, i).trim().toLowerCase();
    const vaerdi = line.slice(i + 1).trim();
    if (navn === 'cookie') out.cookie = vaerdi;
    if (navn === 'user-agent') out.userAgent = vaerdi;
  }
  const b = s.match(/-b\s+(['"])(.*?)\1/s);
  if (b && !out.cookie) out.cookie = b[2];
  return out;
}

/* ---------------- hvor er opskrifterne hentet fra? ----------------
 * Udledt af opskrifternes egen kilde-URL. Der foeres bevidst ikke en separat
 * import-historik: den ville kunne komme ud af trit med det, der faktisk ligger
 * i biblioteket (slettede opskrifter, gendannet backup), og listen her skal
 * vise virkeligheden. "Sidst hentet" er nyeste createdAt for sitet.
 * Kraever ikke hydrering - url og createdAt er med i kort-felterne. */
function importKilder() {
  const pr = new Map();
  for (const r of K('recipe')) {
    const vaert = recipeHost(r);          // samme grunddomaene som kilde-filteret
    if (!vaert) continue;
    let u;
    try { u = new URL(r.url); } catch (e) { continue; }
    const k = pr.get(vaert) || { vaert, origin: u.origin, n: 0, sidst: '' };
    k.n++;
    const d = r.createdAt || '';
    if (d > k.sidst) k.sidst = d;
    pr.set(vaert, k);
  }
  return [...pr.values()].sort((a, b) => b.n - a.n);
}
/* Sidste valg af metode + moenster pr. site, saa "Hent nye" rammer rigtigt.
 * Uden det skulle man huske, at arla.dk kraever moensteret /opskrifter/. */
function siHuskLaes() {
  try { return JSON.parse(lsGet('kk_siteimport', '{}')) || {}; } catch (e) { return {}; }
}
function siHuskGem(vaert, data) {
  const alle = siHuskLaes();
  alle[vaert] = data;
  lsSet('kk_siteimport', JSON.stringify(alle));
}
function importKilderHtml() {
  const kilder = importKilder();
  if (!kilder.length) return '';
  const husk = siHuskLaes();
  return `<details class="panelbox" open style="margin:12px 0;padding:10px 12px">
    <summary style="cursor:pointer;font-weight:600">📚 Hentet fra tidligere
      <span class="muted small" style="font-weight:400">– ${kilder.length} ${kilder.length === 1 ? 'site' : 'sites'}</span></summary>
    <div class="kilder">${kilder.slice(0, 15).map(k => `<div class="kilde">
      <div class="kildenavn"><b>${esc(k.vaert)}</b>${husk[k.vaert] && husk[k.vaert].pattern
        ? ` <span class="muted small">mønster: ${esc(husk[k.vaert].pattern)}</span>` : ''}</div>
      <div class="kildetal small muted"><span class="mono">${k.n}</span>
        ${k.n === 1 ? 'opskrift' : 'opskrifter'}${k.sidst ? ' · sidst ' + esc(fmtDate(k.sidst.slice(0, 10))) : ''}</div>
      <button class="btn small" data-hentnye="${esc(k.origin)}" data-vaert="${esc(k.vaert)}"
        title="Søg efter nye opskrifter på ${esc(k.vaert)}">Hent nye</button>
    </div>`).join('')}</div>
    <p class="small muted" style="margin:8px 0 0">Sider, du allerede har hentet, springes over – så
      »Hent nye« henter kun det, der er kommet til.</p>
  </details>`;
}

function siteImportModal() {
  SI.urls = [];
  openModal(`<h2>📚 Masse-import fra et site</h2>
    <p class="small muted">Kokkeri finder opskrifterne og henter dem i baggrunden – du kan roligt
    lukke vinduet undervejs. Offentlige sider kræver ingenting; ligger opskrifterne bag et
    abonnement, indsætter du din egen adgang under »Login-adgang«.</p>

    ${importKilderHtml()}

    <div class="formgrid" style="grid-template-columns:2fr 1fr">
      <label class="fld"><span>Adresse</span>
        <input id="siUrl" placeholder="https://www.valdemarsro.dk" autocomplete="off"></label>
      <label class="fld"><span>Find sider via</span>
        <select id="siMode">
          <option value="sitemap">Hele sitet (sitemap)</option>
          <option value="links">Links på den angivne side</option>
        </select></label>
    </div>
    <label class="fld"><span>Kun adresser der indeholder (tom = alle)</span>
      <input id="siPattern" placeholder="fx opskrift – lad stå tom hvis du er i tvivl" autocomplete="off"></label>

    <details style="margin:10px 0">
      <summary class="small muted" style="cursor:pointer">🔒 Login-adgang (kun hvis siderne kræver abonnement)</summary>
      <p class="small muted" style="margin:8px 0 6px">
        Åbn sitet i din browser (logget ind) → DevTools → fanen <b>Network</b> → højreklik på siden
        → <b>Copy → Copy as cURL</b> → indsæt herunder. Kokkeri bruger kun cookien og user-agenten,
        <b>gemmer dem aldrig på disk</b> og sletter dem, når importen er færdig.
      </p>
      <textarea id="siCurl" rows="3" style="width:100%" placeholder="curl 'https://…' -H 'cookie: …'   — eller indsæt bare cookie-strengen"></textarea>
      <span class="small muted" id="siAuthMsg"></span>
    </details>

    <div class="rowflex">
      <button class="btn primary" id="siFind">🔍 Find opskrifter</button>
      ${S.settings.aiKeySet ? `<label class="chk"><input type="checkbox" id="siAi">
        Brug AI på sider uden maskinlæsbar opskrift</label>` : ''}
    </div>
    <p class="small muted" id="siStatus" style="min-height:18px;margin:10px 0 0"></p>
    <div id="siResult"></div>

    <p class="small muted" style="border-top:1px solid var(--border);padding-top:10px;margin:14px 0 0">
      Der ventes ~1,2 sek. mellem hver side af hensyn til sitet. Hent kun fra sider, du selv har
      adgang til, og behold opskrifterne i din egen app – ingredienser og mængder er fakta, men
      brødtekst og billeder tilhører forfatteren.</p>

    <div class="actions"><button class="btn" id="siClose">Luk</button></div>`, m => {
    const status = m.querySelector('#siStatus');
    const result = m.querySelector('#siResult');
    m.querySelector('#siClose').onclick = closeModal;
    m.querySelector('#siUrl').focus();

    /* "Hent nye" ud for et kendt site: fyld felterne med sidste valg og soeg */
    m.querySelectorAll('[data-hentnye]').forEach(b => b.onclick = () => {
      const husket = siHuskLaes()[b.dataset.vaert] || {};
      m.querySelector('#siUrl').value = husket.url || b.dataset.hentnye;
      if (husket.mode) m.querySelector('#siMode').value = husket.mode;
      m.querySelector('#siPattern').value = husket.pattern || '';
      m.querySelector('#siFind').click();
    });

    const curl = m.querySelector('#siCurl');
    curl.onchange = curl.onblur = () => {
      const v = curl.value.trim();
      if (!v) { SI.cookie = ''; SI.userAgent = ''; m.querySelector('#siAuthMsg').textContent = ''; return; }
      const p = /^\s*curl\s/i.test(v) ? parseCurl(v) : { cookie: v, userAgent: '', url: '' };
      SI.cookie = p.cookie;
      SI.userAgent = p.userAgent;
      if (p.url && !m.querySelector('#siUrl').value.trim()) m.querySelector('#siUrl').value = p.url;
      m.querySelector('#siAuthMsg').textContent = SI.cookie
        ? `Fandt en cookie (${SI.cookie.length} tegn)${SI.userAgent ? ' + user-agent' : ''} ✓`
        : 'Kunne ikke finde en cookie i det indsatte';
    };

    m.querySelector('#siFind').onclick = async () => {
      let url = m.querySelector('#siUrl').value.trim();
      if (!url) return toast('Skriv sitets adresse', true);
      if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
      curl.onblur();
      const btn = m.querySelector('#siFind');
      btn.disabled = true;
      status.textContent = 'Leder efter opskrifter …';
      result.innerHTML = '';
      try {
        const r = await api('/api/site/discover', {
          body: {
            url, mode: m.querySelector('#siMode').value,
            pattern: m.querySelector('#siPattern').value.trim(),
            cookie: SI.cookie, userAgent: SI.userAgent
          }
        });
        const fundne = r.urls || [];
        SI.origin = new URL(url).origin;
        /* spring sider over, som allerede er hentet - baade dem der blev til en
         * opskrift og dem der viste sig ikke at have en. Saa kan man bare koere
         * igen og faa de naeste, i stedet for at bruge koeretiden om igen. */
        /* crawlSeen kommer IKKE med i login-svaret (den vokser med hver crawl og
         * bruges kun her) - hentes derfor paa stedet. */
        let sete = [];
        try { sete = (await api('/api/items?kind=crawlSeen')).items || []; } catch (e) {}
        const kendte = new Set([
          ...K('recipe').map(x => normUrlFront(x.url)),
          ...sete.map(x => normUrlFront(x.url))
        ].filter(Boolean));
        SI.urls = fundne.filter(u => !kendte.has(normUrlFront(u)));
        const alleredeSet = fundne.length - SI.urls.length;
        /* husk metode + moenster til "Hent nye" naeste gang */
        try {
          siHuskGem(new URL(url).hostname.replace(/^www\./, ''), {
            url, mode: m.querySelector('#siMode').value,
            pattern: m.querySelector('#siPattern').value.trim()
          });
        } catch (e) {}
        if (!SI.urls.length) {
          status.innerHTML = fundne.length
            ? `Fandt <b>${fundne.length}</b> sider – dem har du <b>alle</b> hentet før. ` +
              `<span class="muted">Vil du hente dem igen, kan du rydde »Hentede sider« under Indstillinger → Ryd data.</span>`
            : 'Fandt ingen sider. Prøv den anden metode, eller ryd mønsteret.';
          btn.disabled = false;
          return;
        }
        status.innerHTML = `Fandt <b>${r.total}</b> sider` +
          (alleredeSet ? ` · <b>${SI.urls.length}</b> nye (${alleredeSet} hentet før, springes over)` : '') +
          `. <span class="muted">Sider uden opskrift springes automatisk over – og huskes.</span>` +
          (r.robotsAdvarsel ? ` <span class="warn">${esc(r.robotsAdvarsel)}</span>` : '');
        drawFundne(result);
        btn.disabled = false;
      } catch (e) {
        status.textContent = 'Fejl: ' + e.message;
        btn.disabled = false;
      }
    };
  }, true);
}

function drawFundne(host) {
  const vis = SI.urls.slice(0, 8).map(u => esc(u.replace(SI.origin, ''))).join('<br>');
  host.innerHTML = `
    <div class="panelbox" style="margin:10px 0">
      <div class="small mono muted" style="max-height:100px;overflow:auto">${vis}${SI.urls.length > 8 ? `<br>… og ${SI.urls.length - 8} mere` : ''}</div>
    </div>
    <div class="rowflex">
      <label class="fld" style="max-width:130px"><span>Hent maks</span>
        <input id="siLimit" type="number" min="1" max="5000" value="${Math.min(SI.urls.length, 300)}"></label>
      <label class="fld"><span>&nbsp;</span>
        <button class="btn primary" id="siStart">⬇️ Start import</button></label>
    </div>`;
  host.querySelector('#siStart').onclick = () => startCrawl();
}

async function startCrawl() {
  const limit = Math.max(1, Math.min(5000, parseInt($('#siLimit').value, 10) || 50));
  const urls = SI.urls.slice(0, limit);
  const useAi = !!($('#siAi') && $('#siAi').checked);
  const minutter = Math.ceil(urls.length * 1.5 / 60);
  if (!await confirmBox(`Hent ${urls.length} sider fra ${SI.origin.replace(/^https?:\/\//, '')}?
    Det tager ca. ${minutter} min., fordi der ventes mellem hver side.
    Importen kører på serveren – du kan lukke vinduet imens.`, 'Start')) return;
  try {
    await api('/api/site/crawl/start', { body: { urls, cookie: SI.cookie, userAgent: SI.userAgent, useAi } });
    SI.cookie = '';
    closeModal();
    toast('Importen er startet – den kører videre, også hvis du lukker Kokkeri');
    startCrawlPolling();
  } catch (e) {
    toast(e.message, true);
  }
}

/* ---------------- status paa igangvaerende import ---------------- */
function startCrawlPolling() {
  if (SI.poll) return;
  SI.poll = setInterval(async () => {
    try {
      const st = await api('/api/site/crawl/status');
      S.crawl = st;
      if (!st.running) {
        clearInterval(SI.poll);
        SI.poll = null;
        if (st.total) {
          toast(`Import færdig: ${st.imported} nye opskrifter` +
            (st.skipped ? ` · ${st.skipped} havde du i forvejen` : '') +
            (st.failed ? ` · ${st.failed} sider uden opskrift` : ''), false);
          if (st.error) toast(st.error, true);
        }
        /* hent de nye opskrifter ind i browseren */
        const items = await api('/api/items?fields=card');
        S.items = items.items || [];
        S.hydrated = false;
        reindex();
        hydrateItems();
        render();          // importen er slut - her maa siden gerne tegnes om
        await categorizeImported();
        /* og hent billederne ned lokalt, lidt ad gangen */
        let rest = 1;
        while (rest > 0) rest = await localizeRemoteImages(6);
        return;
      }
      /* mens importen koerer: roer kun banneret og nav'ens taellere */
      if (!refreshCrawlBanner() && S.view === 'recipes') render();
      renderNav();
    } catch (e) {
      clearInterval(SI.poll);
      SI.poll = null;
    }
  }, 3000);
}

/* Crawl-jobbet gemmer billedets eksterne URL (Node kan ikke skalere billeder
 * uden pakker). Her hentes de ned lokalt, saa biblioteket ogsaa virker offline
 * og ikke belaster det oprindelige site. Koeres i smaa portioner i baggrunden. */
async function localizeRemoteImages(maks) {
  const liste = K('recipe').filter(r => r.imageRemote && r.image && !/^data:/.test(r.image));
  if (!liste.length) return 0;
  let n = 0;
  for (const r of liste.slice(0, maks || 6)) {
    const d = await fetchImageAsDataUrl(r.image);
    /* gemmes som selvstaendigt billed-item (saetter imageVer og rydder r.image) */
    if (d) { await saveRecipeImage(r, d); n++; }
    else delete r.image;
    delete r.imageRemote;              // ogsaa ved fejl, saa vi ikke proever i det uendelige
    await saveItem(r, true);
  }
  if (n) render();
  return liste.length - (maks || 6);
}

/* Opdaterer KUN banneret - ikke hele siden. En fuld render() hvert 3. sekund
 * ville koste fokus i soegefeltet og (foer v13) kaste brugeren til toppen. */
function refreshCrawlBanner() {
  const host = $('#crawlBanner');
  if (!host) return false;
  host.innerHTML = crawlBannerHtml();
  bindCrawlBanner();
  return true;
}

/* banner oeverst paa Opskrifter-siden, mens en import koerer */
function crawlBannerHtml() {
  const c = S.crawl;
  /* En STOPPET import med en fejl skal stadig ses. Foer viste banneret kun
   * koerende jobs, saa en import der blev afvist paa foerste side forsvandt
   * sporloest - brugeren fik "importen er startet" og hoerte aldrig mere. */
  if (c && !c.running && c.error) {
    return `<div class="panelbox" style="margin:0 0 14px;border-color:var(--red)">
      <div class="rowflex"><b class="warn">📚 Importen blev stoppet</b>
        <span style="flex:1"></span>
        <button class="btn small" id="crawlClear">OK</button></div>
      <p class="small" style="margin:8px 0 0">${esc(c.error)}</p>
      ${c.done ? `<p class="small muted" style="margin:6px 0 0">Nåede ${c.done} af ${c.total} sider${
        c.imported ? ` · ${c.imported} nye opskrifter blev hentet` : ''}.</p>` : ''}
    </div>`;
  }
  if (!c || !c.running) return '';
  const pct = c.total ? Math.round((c.done / c.total) * 100) : 0;
  return `<div class="panelbox" style="margin:0 0 14px">
    <div class="rowflex"><b>📚 Importerer fra ${esc(c.site)}</b>
      <span class="muted small">${c.done} af ${c.total} · ${c.imported} nye · ${c.skipped} dubletter · ${c.failed} uden opskrift</span>
      <span style="flex:1"></span>
      <button class="btn small danger" id="crawlStop">Stop</button></div>
    <div class="timerbar" style="margin-top:8px"><div style="width:${pct}%"></div></div>
    <div class="small muted mono" style="margin-top:6px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(c.current || '')}</div>
  </div>`;
}
function bindCrawlBanner() {
  const clear = $('#crawlClear');
  if (clear) clear.onclick = async () => {
    try { S.crawl = await api('/api/site/crawl/clear', { body: {} }); } catch (e) { S.crawl = null; }
    render();
  };
  const b = $('#crawlStop');
  if (b) b.onclick = async () => {
    await api('/api/site/crawl/stop', { body: {} });
    toast('Importen stoppes …');
  };
}

/* ---------------- Madplan (uge-visning) ---------------- */

function weekDatesOf(monday) { return [...Array(7)].map((_, i) => addDays(monday, i)); }

/* maaltids-typer; gamle entries uden slot regnes som aftensmad */
const SLOTS = [
  { id: 'breakfast', label: 'Morgenmad', ico: '🌅' },
  { id: 'lunch',     label: 'Frokost',   ico: '🥪' },
  { id: 'dinner',    label: 'Aftensmad', ico: '' },
  { id: 'other',     label: 'Andet',     ico: '📌' }
];
/* billeder i uge-oversigten kan slaas fra - de fylder meget paa en lille skaerm */
function planImages() {
  try { return localStorage.getItem('kk_planimg') === '1'; } catch (e) { return false; }
}
const slotOf = e => e.slot || 'dinner';
/* Med billeder slaaet til staar en linje uden billede lavere end naboerne, og
 * ugen ser i stykker ud. En fritekst-linje som "Rester" HAR intet billede og
 * faar aldrig et, saa den skal have en plads i samme stoerrelse med et tegn i.
 * Samme problem har en opskrift, hvor billedet mangler. */
const RESTER_RE = /(^|\s)rester(\s|$)/i;
function planBilledeIko(e, r) {
  if (r) return '🍽️';
  return RESTER_RE.test(e.text || '') ? '🍲' : '📝';
}
function planBilledeHtml(e, r) {
  const bil = r ? imageSrcOrRemote(r) : '';
  return bil
    ? `<img class="planimg" src="${esc(bil)}" alt="" loading="lazy">`
    : `<span class="planimg tom" aria-hidden="true">${planBilledeIko(e, r)}</span>`;
}
const slotOrder = id => SLOTS.findIndex(s => s.id === id);
const slotInfo = id => SLOTS.find(s => s.id === id) || SLOTS[2];

/* ---------------- find en ret og laeg den paa en dag ----------------
 * Med 12.000 opskrifter i biblioteket duer en rulleliste ikke - hverken her
 * eller i madplan-modalen. Derfor soeges der overalt, hvor en opskrift skal
 * vaelges, og der vises hoejst HITS_MAKS raekker ad gangen.
 *
 * To veje fra et soegeresultat ned paa en dag:
 *   traek-og-slip  (mus)
 *   vaelg-og-peg   (touch - iOS Safari kan slet ikke HTML5-drag)
 * S.planArm holder den valgte ret, indtil man peger paa en dag. Den bliver
 * haengende efter et drop, saa fx "Rester" kan lande paa flere dage i traek. */
const HITS_MAKS = 40;
/* "Rester" er den hyppigste linje i en madplan, der ikke er en opskrift -
 * den skal kunne saettes paa en dag uden at aabne noget. */
const HURTIG_TEKST = 'Rester';
const planSlot = () => S.planSlot || 'dinner';
const armEtiket = a => !a ? '' : (a.recipeId ? ((recipeById(a.recipeId) || {}).title || 'Opskriften') : a.text);

function planSoeg(q, maks) {
  const alle = K('recipe');
  if (!q) return alle.slice().sort(nyestFoerst).slice(0, maks);
  const traef = [];
  for (const r of alle) {
    const t = normName(r.title);
    /* titlen vejer tungest, og dem der BEGYNDER med soegningen ligger oeverst:
     * skriver man "pizza", vil man have "Pizza Margherita" foer "Rester af pizzadej" */
    const rang = t.startsWith(q) ? 0 : t.includes(q) ? 1
      : normName((r.tags || []).join(' ')).includes(q) ? 2
      : normName(r.category).includes(q) ? 3 : -1;
    if (rang >= 0) traef.push([rang, r]);
  }
  traef.sort((a, b) => a[0] - b[0] || cmpTekst(a[1].title, b[1].title));
  return traef.slice(0, maks).map(x => x[1]);
}

/* én raekke i et soegeresultat - ens i panelet og i vaelgeren */
function planHitHtml(r, kanTraekkes) {
  const bil = imageSrcOrRemote(r);
  const tid = recipeTotalMin(r);
  const under = [r.category || '', tid ? fmtMin(tid) : ''].filter(Boolean).join(' · ');
  return `<div class="findhit" data-hit="${r.id}"${kanTraekkes ? ' draggable="true"' : ''}>
    ${bil ? `<img src="${esc(bil)}" alt="" loading="lazy">` : '<span class="noimg">🍽️</span>'}
    <span class="grow"><b>${esc(r.title || '(uden titel)')}</b>
      ${under ? `<span class="small muted">${esc(under)}</span>` : ''}</span>
    ${r.rating ? starsHtml(r.rating) : ''}
  </div>`;
}
function planHitsHtml(liste, kanTraekkes) {
  return liste.length
    ? liste.map(r => planHitHtml(r, kanTraekkes)).join('')
    : '<p class="muted small" style="padding:10px 2px">Ingen opskrifter matcher.</p>';
}
function bindPlanHits(rod, vaelg, kanTraekkes) {
  rod.querySelectorAll('[data-hit]').forEach(el => {
    el.onclick = () => vaelg(el.dataset.hit);
    if (!kanTraekkes) return;
    el.ondragstart = ev => {
      ev.dataTransfer.setData('text/plain', 'rec:' + el.dataset.hit);
      ev.dataTransfer.effectAllowed = 'copy';
      el.classList.add('dragging');
    };
    el.ondragend = () => el.classList.remove('dragging');
  });
}

/* soegepanelet over ugegitteret */
function planFindHtml() {
  if (!S.planFind) return '';
  const antal = K('recipe').length;
  return `<div class="findpanel">
    <div class="rowflex">
      <input id="pfQ" class="grow" placeholder="Søg blandt ${antal} opskrifter – fx bønnegryde" value="${esc(S.planQ || '')}" autocomplete="off">
      <select id="pfSlot" title="Hvilket måltid retten lægges på">
        ${SLOTS.map(s => `<option value="${s.id}"${planSlot() === s.id ? ' selected' : ''}>${s.ico} ${s.label}</option>`).join('')}
      </select>
      <button class="btn" id="pfLuk">Luk</button>
    </div>
    <p class="small muted" style="margin:8px 2px 2px">Klik en ret for at vælge dagen – eller træk den ned på en dag.</p>
    <div class="findhits" id="pfHits">${planHitsHtml(planSoeg(normName(S.planQ || ''), HITS_MAKS), true)}</div>
  </div>`;
}
function planArmHtml() {
  if (!S.planArm) return '';
  return `<div class="armbar">
    <span class="grow">Vælg dagen til <b>${esc(armEtiket(S.planArm))}</b> – tryk “Læg her”</span>
    <select id="abSlot">${SLOTS.map(s => `<option value="${s.id}"${planSlot() === s.id ? ' selected' : ''}>${s.ico} ${s.label}</option>`).join('')}</select>
    <button class="btn small" id="abStop">Færdig</button>
  </div>`;
}
function planArm(spec) {
  S.planArm = spec;
  render();
}
const ugedagNr = d => (new Date(d + 'T00:00:00').getDay() + 6) % 7;
async function laegPaaDag(date, spec, slot) {
  if (!spec) return;
  await saveItem({
    id: uid(), kind: 'planEntry', date, slot: slot || 'dinner',
    recipeId: spec.recipeId || '', text: spec.text || '', servings: null
  }, true);
  toast(`${armEtiket(spec)} lagt på ${WEEKDAYS_DA[ugedagNr(date)].toLowerCase()} ${fmtDate(date)}`);
  render();
}

/* Fjern et maaltid med ét klik. Ingen bekraeftelse: linjen er sat paa plads
 * med ét klik og kan saettes tilbage med ét, og navnet staar i kvitteringen. */
async function fjernPlanEntry(id) {
  const e = K('planEntry').find(x => x.id === id);
  if (!e) return;
  const navn = e.recipeId ? ((recipeById(e.recipeId) || {}).title || 'Måltidet') : (e.text || 'Måltidet');
  e.deleted = true;
  await saveItem(e, true);
  toast(`${navn} fjernet fra ${WEEKDAYS_DA[ugedagNr(e.date)].toLowerCase()}`);
  render();
}

/* Soegbar opskrift-vaelger. Afloeser rullelisten med alle opskrifter - den
 * var baade tung at tegne og umulig at finde noget i. */
function vaelgOpskriftModal(overskrift, onPick) {
  openModal(`<h2>${esc(overskrift)}</h2>
    <input id="voQ" placeholder="Søg blandt ${K('recipe').length} opskrifter…" autocomplete="off" style="width:100%">
    <div class="findhits tall" id="voHits"></div>
    <div class="actions"><button class="btn" id="voLuk">Annullér</button></div>`, m => {
    const boks = m.querySelector('#voHits');
    const inp = m.querySelector('#voQ');
    const tegn = () => {
      boks.innerHTML = planHitsHtml(planSoeg(normName(inp.value), HITS_MAKS), false);
      bindPlanHits(boks, id => { closeModal(); onPick(id); });
    };
    inp.oninput = tegn;
    inp.onkeydown = ev => {
      if (ev.key !== 'Enter') return;
      const f = boks.querySelector('[data-hit]');
      if (f) f.click();
    };
    m.querySelector('#voLuk').onclick = closeModal;
    tegn();
    inp.focus();
  });
}

RENDER.plan = () => {
  const monday = S.weekStart || mondayOf();
  const dates = weekDatesOf(monday);
  const today = isoDate();
  const entriesByDate = {};
  for (const e of K('planEntry')) (entriesByDate[e.date] = entriesByDate[e.date] || []).push(e);
  const visBilleder = planImages();

  return pageHead('Madplan', `Uge ${isoWeekNo(monday)} · ${fmtDate(monday)} – ${fmtDate(dates[6])}`,
      `<div class="rowflex">
        <button class="btn" id="wkPrev">←</button>
        <button class="btn" id="wkToday">I dag</button>
        <button class="btn" id="wkNext">→</button>
        <button class="btn${S.planFind ? ' primary' : ''}" id="wkFind">🔍 Find ret</button>
        <button class="btn" id="wkRester">🍲 Rester</button>
        <button class="btn" id="wkShop">🛒 Indkøbsliste for ugen</button>
        <button class="btn" id="wkPrint">🖨️ Print</button>
        <button class="btn" id="wkFill">📖 Udfyld fra biblioteket</button>
        <button class="btn" id="wkSaveMenu">💾 Gem som skabelon</button>
        <button class="btn" id="wkApplyMenu" ${K('menu').length ? '' : 'disabled'}>📋 Skabeloner…</button>
        <button class="btn${visBilleder ? ' primary' : ''}" id="wkImg"
          title="Vis eller skjul billeder i ugeoversigten">🖼️ Billeder</button>
        <button class="btn danger" id="wkClear">🗑️ Ryd ugen</button>
        ${S.settings.aiKeySet ? '<button class="btn primary" id="wkAi">✨ Foreslå madplan (AI)</button>' : ''}
        ${hutiSat() ? '<button class="btn primary" id="wkHuti" title="Forslag ud fra det, I har i fryseren, køleskabet og spisekammeret i huti">🧊 Brug det, vi har</button>' : ''}
      </div>`) + planFindHtml() + planArmHtml() + `
  <div class="weekgrid">
    ${dates.map((d, i) => `
      <div class="daycol${d === today ? ' today' : ''}" data-date="${d}">
        <div class="dhead"${(entriesByDate[d] || []).length ? ` draggable="true" data-dagtraek="${d}" title="Træk dagen til en anden dag for at flytte alle retterne"` : ''}>${WEEKDAYS_DA[i]} <span style="float:right;font-weight:400">${d.slice(8)}/${+d.slice(5, 7)}</span></div>
        ${(entriesByDate[d] || []).slice().sort((a, b) => slotOrder(slotOf(a)) - slotOrder(slotOf(b))).map(e => {
          const r = e.recipeId ? recipeById(e.recipeId) : null;
          const si = slotInfo(slotOf(e));
          const slotTag = slotOf(e) !== 'dinner' ? `<span class="muted">${si.ico} ${si.label} · </span>` : '';
          return `<div class="planentry" data-entry="${e.id}" draggable="true">
            <button class="pdel" data-del="${e.id}" title="Fjern fra madplanen" aria-label="Fjern fra madplanen">✕</button>
            ${visBilleder ? planBilledeHtml(e, r) : ''}
            ${slotTag}${r ? esc(r.title) : esc(e.text || '')}
            ${r && recipeTotalMin(r) ? `<div class="pmeta">⏱ ${fmtMin(recipeTotalMin(r))}${e.servings ? ' · ' + e.servings + ' pers.' : ''}</div>` : (e.servings ? `<div class="pmeta">${e.servings} pers.</div>` : '')}
            ${e.wine ? `<div class="pmeta" title="Vin til retten">🍷 ${esc(e.wine)}</div>` : ''}
            ${hutiPlanMaerke(e)}
          </div>`;
        }).join('')}
        ${(entriesByDate[d] || []).length > 1 ? `<div class="dagvalg">
          ${madplanRetter(d).length > 1 ? `<button class="daymenu" data-dagmenu="${d}">🥂 ${K('festmenu').some(m => m.date === d) ? 'Se menuen' : 'Lav menu'}</button>` : ''}
          <button class="daymenu" data-dagflyt="${d}">📅 Flyt alle…</button></div>` : ''}
        <button class="dayadd${S.planArm ? ' arm' : ''}" data-date="${d}">${S.planArm ? '⬇ Læg her' : '+ tilføj'}</button>
      </div>`).join('')}
  </div>
  <p class="small muted">Træk en ret til en anden dag for at flytte den – ligger der én ret på begge dage, bytter de plads.
  Træk i dagens navn for at flytte alle dagens retter på én gang.
  Madplanen kan abonneres i din kalender-app – find iCal-linket under Indstillinger.</p>`;
};
RENDER.plan_bind = () => {
  $('#wkPrev').onclick = () => { S.weekStart = addDays(S.weekStart || mondayOf(), -7); render(); };
  $('#wkNext').onclick = () => { S.weekStart = addDays(S.weekStart || mondayOf(), 7); render(); };
  $('#wkToday').onclick = () => { S.weekStart = mondayOf(); render(); };
  $('#wkShop').onclick = weekToShopping;
  $('#wkPrint').onclick = printWeekPlan;
  $('#wkFill').onclick = autoFillWeek;
  $('#wkSaveMenu').onclick = saveWeekAsMenu;
  $('#wkApplyMenu').onclick = menuListModal;
  $('#wkClear').onclick = clearWeekModal;
  $('#wkImg').onclick = () => {
    try { localStorage.setItem('kk_planimg', planImages() ? '0' : '1'); } catch (e) {}
    render();
  };
  const ai = $('#wkAi');
  if (ai) ai.onclick = aiSuggestWeek;
  const hb = $('#wkHuti');
  if (hb) hb.onclick = hutiForslagModal;
  /* »fra huti: …« paa ugens retter - hentes én gang pr. (uge, retter), se p5b_huti.js */
  hutiOpdaterPlan(K('planEntry').filter(e => weekDatesOf(S.weekStart || mondayOf()).includes(e.date)));
  $('#wkFind').onclick = () => {
    S.planFind = !S.planFind;
    S.planFokus = S.planFind;
    render();
  };
  $('#wkRester').onclick = () => planArm({ text: HURTIG_TEKST });
  const pfq = $('#pfQ');
  if (pfq) {
    pfq.oninput = () => {
      S.planQ = pfq.value;
      const boks = $('#pfHits');
      boks.innerHTML = planHitsHtml(planSoeg(normName(S.planQ), HITS_MAKS), true);
      bindPlanHits(boks, id => planArm({ recipeId: id }), true);
    };
    $('#pfLuk').onclick = () => { S.planFind = false; render(); };
    $('#pfSlot').onchange = e => { S.planSlot = e.target.value; };
    bindPlanHits($('#pfHits'), id => planArm({ recipeId: id }), true);
    /* kun fokus naar panelet lige er aabnet - ellers stjaeler hver render
     * tastaturet paa en telefon */
    if (S.planFokus) { S.planFokus = false; pfq.focus(); }
  }
  if ($('#abStop')) {
    $('#abStop').onclick = () => { S.planArm = null; render(); };
    $('#abSlot').onchange = e => { S.planSlot = e.target.value; };
  }
  $$('.planentry [data-del]').forEach(b => b.onclick = ev => {
    ev.stopPropagation();          // ellers aabner kortet bagved ogsaa
    fjernPlanEntry(b.dataset.del);
  });
  $$('[data-dagmenu]').forEach(b => b.onclick = () => menuForDag(b.dataset.dagmenu));
  $$('[data-dagflyt]').forEach(b => b.onclick = () => flytDagModal(b.dataset.dagflyt));
  $$('[data-dagtraek]').forEach(h => {
    h.ondragstart = ev => {
      ev.dataTransfer.setData('text/plain', 'dag:' + h.dataset.dagtraek);
      ev.dataTransfer.effectAllowed = 'move';
    };
  });
  $$('.dayadd').forEach(b => b.onclick = () => {
    if (S.planArm) return laegPaaDag(b.dataset.date, S.planArm, planSlot());
    planEntryModal(null, { date: b.dataset.date, slot: planSlot() });
  });
  $$('.planentry[data-entry]').forEach(el => {
    el.onclick = () => {
      const e = K('planEntry').find(x => x.id === el.dataset.entry);
      if (e) planQuickView(e);
    };
    el.ondragstart = ev => {
      ev.dataTransfer.setData('text/plain', 'entry:' + el.dataset.entry);
      ev.dataTransfer.effectAllowed = 'move';
      el.classList.add('dragging');
    };
    el.ondragend = () => el.classList.remove('dragging');
  });
  $$('.daycol[data-date]').forEach(col => {
    col.ondragover = ev => { ev.preventDefault(); ev.dataTransfer.dropEffect = 'move'; col.classList.add('dropover'); };
    col.ondragleave = ev => { if (!col.contains(ev.relatedTarget)) col.classList.remove('dropover'); };
    col.ondrop = ev => {
      ev.preventDefault();
      col.classList.remove('dropover');
      /* tre slags last: en linje der flyttes, en ny opskrift, eller en fritekst */
      const last = ev.dataTransfer.getData('text/plain') || '';
      if (last.startsWith('rec:')) laegPaaDag(col.dataset.date, { recipeId: last.slice(4) }, planSlot());
      else if (last.startsWith('text:')) laegPaaDag(col.dataset.date, { text: last.slice(5) }, planSlot());
      else if (last.startsWith('dag:')) flytDag(last.slice(4), col.dataset.date);
      else if (last.startsWith('entry:')) movePlanEntry(last.slice(6), col.dataset.date);
    };
  });
};

/* Hvem skal den anden vej, naar `e` traekkes til toDate? Kun naar begge dage
 * har praecis én ret i SAMME maaltid, er traekket en ombytning (morgenmad
 * fortraenger ikke aftensmad). Er der flere, er dagen en menu med flere retter,
 * og saa laegges retten bare til - ellers byttede ret nummer to den foerste
 * tilbage igen (v63). */
function planFortraengte(alle, e, toDate) {
  const samme = dato => alle.filter(x => x.date === dato && x.id !== e.id && slotOf(x) === slotOf(e));
  const paaMaalet = samme(toDate);
  return paaMaalet.length === 1 && !samme(e.date).length ? paaMaalet : [];
}

/* Flyt ALLE dagens retter. De laegges til det, der evt. staar paa maaldagen.
 * Dagens menu foelger med, naar det er dens retter, der flyttes. */
async function flytDag(fra, til) {
  const retter = K('planEntry').filter(e => e.date === fra);
  if (!retter.length || !til || fra === til) return;
  const menuer = K('festmenu').filter(m => m.date === fra &&
    (m.retter || []).some(x => x.recipeId && retter.some(e => e.recipeId === x.recipeId)));
  const flyttes = [...retter, ...menuer];
  flyttes.forEach(x => { x.date = til; x.updatedAt = new Date().toISOString(); });
  try { await saveBulk(flyttes); } catch (e) {
    flyttes.forEach(x => { x.date = fra; });
    render();
    return toast('Kunne ikke flytte: ' + e.message, true);
  }
  toast(`${retter.length} ${retter.length === 1 ? 'ret' : 'retter'}${menuer.length ? ' og menuen' : ''} flyttet til ${
    WEEKDAYS_DA[ugedagNr(til)].toLowerCase()} ${fmtDate(til)}`);
  S.weekStart = mondayOf(til);
  render();
}
/* touch har intet traek - og maaldagen kan ligge i en anden uge */
function flytDagModal(fra) {
  const n = K('planEntry').filter(e => e.date === fra).length;
  openModal(`<h2>📅 Flyt alle ${n} retter</h2>
    <p class="small muted">Fra ${WEEKDAYS_DA[ugedagNr(fra)].toLowerCase()} ${fmtDate(fra)}. Står der allerede noget på den nye dag, bliver det stående.</p>
    <div class="rowflex">${weekDatesOf(mondayOf(fra)).filter(d => d !== fra).map(d =>
      `<button class="btn" data-fdtil="${d}">${WEEKDAYS_DA[ugedagNr(d)]} ${+d.slice(8)}/${+d.slice(5, 7)}</button>`).join('')}</div>
    <label class="fld" style="margin-top:14px"><span>… eller en anden dato</span><input id="fdDato" type="date"></label>
    <div class="actions"><button class="btn" id="fdLuk">Annullér</button>
      <button class="btn primary" id="fdGem">Flyt til datoen</button></div>`, m => {
    const flyt = til => { closeModal(); flytDag(fra, til); };
    m.querySelectorAll('[data-fdtil]').forEach(b => b.onclick = () => flyt(b.dataset.fdtil));
    m.querySelector('#fdLuk').onclick = closeModal;
    m.querySelector('#fdGem').onclick = () => {
      const til = m.querySelector('#fdDato').value;
      if (!til) return toast('Vælg en dato', true);
      if (til === fra) return toast('Retterne står allerede på den dag', true);
      flyt(til);
    };
  });
}

/* flyt én madplan-linje til en anden dag - se planFortraengte() */
async function movePlanEntry(entryId, toDate) {
  const e = K('planEntry').find(x => x.id === entryId);
  if (!e || !toDate || e.date === toDate) return;
  const fromDate = e.date;
  const displaced = planFortraengte(K('planEntry'), e, toDate);
  e.date = toDate;
  displaced.forEach(x => { x.date = fromDate; });
  await saveBulk([e, ...displaced]);
  toast(displaced.length ? 'Byttet om 🔄' : 'Flyttet til ' + fmtDate(toDate));
  render();
}

/* ---------------- ryd ugen ----------------
 * Ekstra spaerring: man skal se HVAD der ryger (listen) og trykke paa en
 * roed knap, der er slaaet fra indtil man har bekraeftet med et flueben.
 * En uges planlaegning maa ikke kunne forsvinde ved et fejlklik. */
function clearWeekModal() {
  const monday = S.weekStart || mondayOf();
  const dates = weekDatesOf(monday);
  const entries = K('planEntry').filter(e => dates.includes(e.date));
  if (!entries.length) return toast('Ugen er allerede tom', true);

  const linjer = dates.map((d, i) => {
    const paaDagen = entries.filter(e => e.date === d)
      .sort((a, b) => slotOrder(slotOf(a)) - slotOrder(slotOf(b)));
    if (!paaDagen.length) return '';
    return `<tr><td class="small muted nowrap">${WEEKDAYS_DA[i]}</td><td>${paaDagen.map(e => {
      const r = e.recipeId ? recipeById(e.recipeId) : null;
      const si = slotInfo(slotOf(e));
      return (slotOf(e) !== 'dinner' ? `<span class="muted small">${si.label}: </span>` : '') +
        esc(r ? r.title : e.text || '');
    }).join('<br>')}</td></tr>`;
  }).join('');

  openModal(`<h2>🗑️ Ryd uge ${isoWeekNo(monday)}</h2>
    <p class="small muted">${fmtDate(monday)} – ${fmtDate(dates[6])}.
      Følgende <b>${entries.length} måltider</b> fjernes fra madplanen. Opskrifterne selv
      røres ikke – kun planlægningen. Det kan ikke fortrydes.</p>
    <div class="tablewrap" style="max-height:240px;overflow:auto"><table class="data"><tbody>${linjer}</tbody></table></div>
    <label class="chk" style="margin:14px 0 4px">
      <input type="checkbox" id="cwOk"> Ja, jeg vil rydde hele ugen</label>
    <div class="actions">
      <button class="btn" id="cwCancel">Annullér</button>
      <button class="btn danger" id="cwGo" disabled>Ryd ${entries.length} måltider</button>
    </div>`, m => {
    const go = m.querySelector('#cwGo');
    m.querySelector('#cwOk').onchange = e => { go.disabled = !e.target.checked; };
    m.querySelector('#cwCancel').onclick = closeModal;
    go.onclick = async () => {
      go.disabled = true;
      await saveBulk(entries.map(e => Object.assign(e, { deleted: true })));
      closeModal();
      toast(`Uge ${isoWeekNo(monday)} ryddet – ${entries.length} måltider fjernet`);
      render();
    };
  });
}

/* ---------------- skabeloner (genbrugelige uge-menuer) ---------------- */
async function saveWeekAsMenu() {
  const monday = S.weekStart || mondayOf();
  const dates = weekDatesOf(monday);
  const entries = K('planEntry').filter(e => dates.includes(e.date));
  if (!entries.length) return toast('Ugen er tom – der er intet at gemme', true);
  openModal(`<h2>💾 Gem ugen som skabelon</h2>
    <p class="small muted">Skabelonen gemmer ugedag + måltid + ret (${entries.length} linjer) og kan
    lægges ind i en hvilken som helst uge bagefter.</p>
    <label class="fld"><span>Navn</span><input id="menuName" placeholder="fx Hverdagsuge eller Sommeruge" maxlength="60"></label>
    <div class="actions">
      <button class="btn" id="menuCancel">Annullér</button>
      <button class="btn primary" id="menuSave">Gem skabelon</button>
    </div>`, m => {
    m.querySelector('#menuName').focus();
    m.querySelector('#menuCancel').onclick = closeModal;
    m.querySelector('#menuSave').onclick = async () => {
      const title = m.querySelector('#menuName').value.trim();
      if (!title) return toast('Giv skabelonen et navn', true);
      const menu = {
        id: uid(), kind: 'menu', title, createdAt: new Date().toISOString(),
        entries: entries.map(e => ({
          wd: (new Date(e.date + 'T00:00:00').getDay() + 6) % 7,
          slot: slotOf(e), recipeId: e.recipeId || '', text: e.text || '', servings: e.servings || null
        }))
      };
      closeModal();
      await saveItem(menu);
      render();
    };
  });
}

function menuListModal() {
  const menus = K('menu').slice().sort((a, b) => String(a.title).localeCompare(String(b.title), 'da'));
  if (!menus.length) return toast('Ingen skabeloner endnu – gem først en uge', true);
  openModal(`<h2>📋 Madplan-skabeloner</h2>
    <p class="small muted">Lægges ind i den viste uge. Dage/måltider, der allerede er udfyldt, springes over.</p>
    <table class="data"><tbody>
      ${menus.map(mn => `<tr>
        <td><b>${esc(mn.title)}</b><div class="small muted">${mn.entries.length} linjer:
          ${esc(mn.entries.slice(0, 4).map(e => e.recipeId ? (recipeById(e.recipeId) || {}).title || '(slettet)' : e.text).join(', '))}${mn.entries.length > 4 ? ' …' : ''}</div></td>
        <td class="right nowrap">
          <button class="btn small primary" data-apply="${mn.id}">Læg ind i ugen</button>
          <button class="iconbtn" data-mdel="${mn.id}" title="Slet skabelon">✕</button>
        </td></tr>`).join('')}
    </tbody></table>
    <div class="actions"><button class="btn" id="menuClose">Luk</button></div>`, m => {
    m.querySelector('#menuClose').onclick = closeModal;
    m.querySelectorAll('[data-apply]').forEach(b => b.onclick = () => applyMenu(b.dataset.apply));
    m.querySelectorAll('[data-mdel]').forEach(b => b.onclick = async () => {
      const mn = K('menu').find(x => x.id === b.dataset.mdel);
      if (mn && await confirmBox(`Slet skabelonen "${mn.title}"?`)) {
        await deleteItem(mn);
        closeModal();
        render();
      }
    });
  });
}

async function applyMenu(menuId) {
  const mn = K('menu').find(x => x.id === menuId);
  if (!mn) return;
  const monday = S.weekStart || mondayOf();
  const items = [];
  let skipped = 0;
  for (const e of mn.entries) {
    const date = addDays(monday, e.wd);
    if (e.recipeId && !recipeById(e.recipeId)) { skipped++; continue; } // opskriften er slettet
    if (K('planEntry').some(x => x.date === date && slotOf(x) === (e.slot || 'dinner'))) { skipped++; continue; }
    items.push({
      id: uid(), kind: 'planEntry', date, slot: e.slot || 'dinner',
      recipeId: e.recipeId || '', text: e.text || '', servings: e.servings || null
    });
  }
  if (!items.length) {
    toast('Alt i skabelonen var allerede udfyldt' + (skipped ? ` (${skipped} sprunget over)` : ''), true);
    return;
  }
  await saveBulk(items);
  closeModal();
  toast(`Skabelonen "${mn.title}" lagt ind – ${items.length} måltider` + (skipped ? `, ${skipped} sprunget over` : ''));
  render();
}

/* fyld ugens tomme dage med opskrifter fra biblioteket - uden AI.
 * Vaegtet lodtraekning: favoritter og hoejt vurderede traekkes oftere, og
 * samme ret kommer ikke paa to dage i samme uge (medmindre biblioteket er lille). */
/* Hvilke kategorier maa autofyldet traekke fra? Uden filter ender saucer,
 * smoothies og salater som aftensmad. Valget huskes i localStorage. */
function fillCats() {
  const cats = app().categories || [];
  try {
    const gemt = JSON.parse(localStorage.getItem('kk_fillcats') || 'null');
    if (Array.isArray(gemt)) return gemt;
  } catch (e) {}
  const hoved = cats.find(c => normName(c) === 'hovedret');
  return hoved ? [hoved] : cats.slice();
}
/* Mindste antal stjerner en ret skal have for at komme i betragtning.
 * 0 = ingen krav. Uvurderede retter (rating 0) falder altsaa fra, saa snart
 * kravet er 1 eller mere - det er meningen: man vil have de gode igen. */
const fillMinStars = () => +lsGet('kk_fillminstars', 0) || 0;
const opfylderStjerner = (r, min) => !min || (r.rating || 0) >= min;
function autoFillWeek() {
  const monday = S.weekStart || mondayOf();
  const dates = weekDatesOf(monday);
  const free = dates.filter(d => !K('planEntry').some(e => e.date === d && slotOf(e) === 'dinner'));
  if (!free.length) return toast('Alle ugens dage har allerede noget på madplanen', true);
  if (!K('recipe').length) return toast('Biblioteket er tomt – tilføj nogle opskrifter først', true);

  const cats = app().categories || [];
  const valgt = new Set(fillCats());
  const antal = c => K('recipe').filter(r => (r.category || '') === c).length;

  openModal(`<h2>📖 Udfyld fra biblioteket</h2>
    <p class="small muted">Vælg hvilke kategorier retterne må komme fra – ellers ender fx saucer
      og drikkevarer som aftensmad. Valget huskes til næste gang.</p>
    <div style="margin:12px 0;columns:2;column-gap:24px">
      ${cats.map(c => `<label class="chk" style="padding:4px 0;break-inside:avoid">
        <input type="checkbox" data-fc="${esc(c)}" ${valgt.has(c) ? 'checked' : ''}>
        <span>${esc(c)} <span class="muted small">(${antal(c)})</span></span></label>`).join('')}
      <label class="chk" style="padding:4px 0;break-inside:avoid">
        <input type="checkbox" data-fc="" ${valgt.has('') ? 'checked' : ''}>
        <span class="muted">Uden kategori <span class="small">(${antal('')})</span></span></label>
    </div>
    <div class="rowflex">
      <button class="btn small" id="fcAll">Markér alt</button>
      <button class="btn small" id="fcMain">Kun hovedretter</button>
    </div>
    <label class="chk" style="margin-top:14px"><input type="checkbox" id="fcFrokost">
      <span>Udfyld også frokost <span class="muted small">(fra frokost-opskrifter: madpakker,
        sandwich, brunch og lette retter – på tværs af kategorier)</span></span></label>
    <label class="fld" style="margin-top:14px"><span>Mindste vurdering</span>
      <select id="fcStars">
        <option value="0">★ Alle – også uvurderede</option>
        ${[1, 2, 3, 4, 5].map(i => `<option value="${i}"${fillMinStars() === i ? ' selected' : ''}>${'★'.repeat(i)} og op</option>`).join('')}
      </select></label>
    <p class="small muted" id="fcInfo" style="margin:12px 0 0"></p>
    <div class="actions">
      <button class="btn" id="fcCancel">Annullér</button>
      <button class="btn primary" id="fcGo">Udfyld ${free.length} dage</button>
    </div>`, m => {
    const bokse = () => [...m.querySelectorAll('[data-fc]')];
    const valgte = () => bokse().filter(b => b.checked).map(b => b.dataset.fc);
    const minStjerner = () => +m.querySelector('#fcStars').value || 0;
    const puljen = () => K('recipe').filter(r =>
      valgte().includes(r.category || '') && opfylderStjerner(r, minStjerner()));
    const opdater = () => {
      const n = puljen().length;
      const stj = minStjerner();
      m.querySelector('#fcInfo').textContent = n
        ? `${n} ${n === 1 ? 'opskrift' : 'opskrifter'} at vælge imellem til ${free.length} dage` +
          (stj ? ` (med mindst ${stj} ${stj === 1 ? 'stjerne' : 'stjerner'})` : '') +
          (n < free.length ? ' – nogle vil gå igen' : '')
        : (stj ? `Ingen opskrifter med mindst ${stj} ${stj === 1 ? 'stjerne' : 'stjerner'} i de valgte kategorier`
               : 'Ingen opskrifter i de valgte kategorier');
      m.querySelector('#fcGo').disabled = !n;
    };
    bokse().forEach(b => b.onchange = opdater);
    m.querySelector('#fcStars').onchange = opdater;
    m.querySelector('#fcFrokost').checked = lsGet('kk_fillfrokost', '') === '1';
    m.querySelector('#fcAll').onclick = () => { bokse().forEach(b => b.checked = true); opdater(); };
    m.querySelector('#fcMain').onclick = () => {
      bokse().forEach(b => b.checked = normName(b.dataset.fc) === 'hovedret');
      opdater();
    };
    m.querySelector('#fcCancel').onclick = closeModal;
    m.querySelector('#fcGo').onclick = async () => {
      const v = valgte();
      const pulje = puljen();
      try { localStorage.setItem('kk_fillcats', JSON.stringify(v)); } catch (e) {}
      lsSet('kk_fillminstars', minStjerner());
      const ogsaaFrokost = m.querySelector('#fcFrokost').checked;
      lsSet('kk_fillfrokost', ogsaaFrokost ? '1' : '0');
      closeModal();
      const nAften = await doAutoFill(free, dates, pulje, 'dinner');
      let nFrokost = 0;
      if (ogsaaFrokost) {
        /* Frokost gaar UDEN om kategori-valget: frokost er et filter paa tvaers
         * af kategorier, ikke en kategori. Stjernekravet gaelder stadig. */
        const frokostPulje = K('recipe').filter(r => erFrokost(r) && opfylderStjerner(r, minStjerner()));
        const frieFrokost = dates.filter(d => !K('planEntry').some(e => e.date === d && slotOf(e) === 'lunch'));
        if (frokostPulje.length) nFrokost = await doAutoFill(frieFrokost, dates, frokostPulje, 'lunch');
        else toast('Ingen frokost-opskrifter matcher stjernekravet', true);
      }
      toast(`${nAften} aftensmåltider${nFrokost ? ' og ' + nFrokost + ' frokoster' : ''} udfyldt – træk retterne rundt, som du vil`);
      render();
    };
    opdater();
  });
}

async function doAutoFill(free, dates, recipes, slot) {
  const usedIds = new Set(K('planEntry').filter(e => dates.includes(e.date) && e.recipeId).map(e => e.recipeId));
  const weight = r => 1 + (r.rating || 0) + (r.favorite ? 3 : 0);
  let pool = recipes.filter(r => !usedIds.has(r.id));

  const draw = () => {
    if (!pool.length) pool = recipes.slice(); // lille bibliotek: genbrug fremfor at stoppe
    let sum = pool.reduce((a, r) => a + weight(r), 0);
    let x = Math.random() * sum;
    for (let i = 0; i < pool.length; i++) {
      x -= weight(pool[i]);
      if (x <= 0) return pool.splice(i, 1)[0];
    }
    return pool.pop();
  };

  const items = free.map(d => ({
    id: uid(), kind: 'planEntry', date: d, slot: slot || 'dinner', recipeId: draw().id, text: '', servings: null
  }));
  if (items.length) await saveBulk(items);
  return items.length;
}

/* Hurtigt kig paa retten fra madplanen - man planlaegger tit ud fra tid og
 * ingredienser, ikke titlen alene. Fritekst-linjer har intet at vise, saa de
 * gaar direkte til redigering. */
async function planQuickView(entry) {
  const r = entry.recipeId ? recipeById(entry.recipeId) : null;
  if (!r) return planEntryModal(entry);
  await ensureFull(r);                // ingredienserne kommer foerst med her
  const base = r.servings || app().defaultServings;
  const pers = entry.servings || base;
  const factor = base ? pers / base : 1;
  const tid = recipeTotalMin(r);
  const si = slotInfo(slotOf(entry));
  const ings = (r.ingredients || []).map(l => /^##\s*/.test(l)
    ? `<li style="border:0;font-weight:700;color:var(--amber);padding-top:10px">${esc(l.replace(/^##\s*/, ''))}</li>`
    : `<li>${esc(scaleIngredient(l, factor))}</li>`).join('');

  openModal(`<div class="rowflex" style="align-items:flex-start;gap:16px;flex-wrap:nowrap">
      ${imageSrcOrRemote(r) ? `<img src="${esc(imageSrcOrRemote(r))}" alt="" style="width:140px;height:105px;object-fit:cover;border-radius:10px;flex:none">` : ''}
      <div style="flex:1;min-width:0">
        <h2 style="margin:0 0 2px">${esc(r.title)}</h2>
        <p class="small muted" style="margin:0 0 8px">
          ${si.ico} ${si.label} · ${WEEKDAYS_DA[(new Date(entry.date + 'T00:00:00').getDay() + 6) % 7]} ${fmtDate(entry.date)}</p>
        <div class="rowflex">
          ${r.category ? `<span class="chip">${esc(r.category)}</span>` : ''}
          ${tid ? `<span class="timechip">⏱ ${fmtMin(tid)}</span>` : ''}
          <span class="timechip">🍽 ${pers} pers.</span>
          ${entry.wine ? `<span class="timechip" title="Vin til retten">🍷 ${esc(entry.wine)}</span>` : ''}
          ${r.rating ? starsHtml(r.rating) : ''}
        </div>
      </div>
    </div>
    ${r.description ? `<p class="small muted" style="margin:12px 0 0">${esc(r.description.slice(0, 220))}${r.description.length > 220 ? '…' : ''}</p>` : ''}
    <h3 style="margin-bottom:2px">Ingredienser${factor !== 1 ? ' <span class="chip on small">skaleret</span>' : ''}</h3>
    <ul class="ings" style="max-height:230px;overflow:auto;margin-top:4px">${ings || '<li class="muted">Ingen ingredienser</li>'}</ul>
    ${hutiSat() ? '<div id="qvHuti"></div>' : ''}
    <div class="actions" style="flex-wrap:wrap">
      <button class="btn" id="qvEdit">✏️ Redigér</button>
      <button class="btn danger" id="qvDel" style="margin-right:auto">🗑️ Fjern fra dagen</button>
      <button class="btn" id="qvSwap">🔄 Skift ret</button>
      <button class="btn" id="qvShop">🛒 Til indkøbsliste</button>
      <button class="btn" id="qvOpen">📖 Åbn opskrift</button>
      <button class="btn primary" id="qvClose">Luk</button>
    </div>`, m => {
    m.querySelector('#qvClose').onclick = closeModal;
    m.querySelector('#qvEdit').onclick = () => planEntryModal(entry);
    m.querySelector('#qvDel').onclick = () => { closeModal(); fjernPlanEntry(entry.id); };
    m.querySelector('#qvSwap').onclick = () => vaelgOpskriftModal('🔄 Skift ret – ' + WEEKDAYS_DA[ugedagNr(entry.date)].toLowerCase(), async id => {
      entry.recipeId = id;
      entry.text = '';                 // en opskrift afloeser fritekst-linjen
      await saveItem(entry, true);
      toast('Skiftet til ' + ((recipeById(id) || {}).title || 'ny ret'));
      render();
    });
    m.querySelector('#qvOpen').onclick = () => { closeModal(); goto('recipeDetail', r.id); };
    m.querySelector('#qvShop').onclick = async () => {
      closeModal();
      await addRecipeToShopping(r, factor, { huti: true });
    };
    hutiKvikVis(m, r);
  }, true);
}

/* Vinfeltet paa madplanen soeger i vin og champagne fra huti (v57, huti fra v65). Listen hentes højst
 * én gang hvert 5. minut; fritekst virker stadig, og svarer huti ikke, er
 * feltet bare et tekstfelt som foer. */
const VIN_FARVE = { red: '🔴', white: '🟡', rose: '🌸', sparkling: '🫧', sweet: '🍯', fortified: '🟤' };
const VIN_VINDUE = { too_young: 'for ung', in_window: 'klar', drink_soon: 'drik snart' };
const vinNavn = v => [v.producer, v.name, v.vintage].filter(Boolean).join(' ');
function hentVinKaelder() {
  const c = S.vinKaelder;
  if (c && Date.now() - c.t < 300000) return c.p;
  const p = api('/api/vin/kaelder').then(d => d.wines || []);
  S.vinKaelder = { t: Date.now(), p };
  p.catch(() => { S.vinKaelder = null; });
  return p;
}
function vinVaelger(inp, liste) {
  let vine = null, vist = [], sel = -1;
  const vis = () => {
    if (!vine || document.activeElement !== inp) return;
    const ord = normName(inp.value).split(' ').filter(Boolean);
    vist = vine.filter(v => {
      const t = normName([vinNavn(v), v.region, v.country, v.grapes, v.type === 'champagne' ? 'champagne' : 'vin'].join(' '));
      return ord.every(o => t.includes(o));
    }).slice(0, 50);
    sel = Math.min(sel, vist.length - 1);
    liste.hidden = false;
    liste.innerHTML = vist.length ? vist.map((v, i) => `<div class="vinitem${i === sel ? ' sel' : ''}" data-i="${i}">
        <span>${v.type === 'champagne' ? '🍾' : VIN_FARVE[v.colour] || '🍷'}</span><span class="grow">${esc(vinNavn(v))}</span>
        <span class="hint">${esc([v.bottles === 1 ? '1 fl.' : v.bottles + ' fl.', VIN_VINDUE[v.window] || '', v.places[0] || ''].filter(Boolean).join(' · '))}</span>
      </div>`).join('')
      : `<div class="vintom">${vine.length ? 'Ingen vin i huti passer – teksten gemmes som den er' : 'Der er ingen vin eller champagne i huti endnu'}</div>`;
    const s = liste.querySelector('.sel');
    if (s) s.scrollIntoView({ block: 'nearest' });
  };
  const vaelg = i => {
    const v = vist[i];
    if (!v) return;
    inp.value = vinNavn(v).slice(0, 120);
    liste.hidden = true;
  };
  inp.addEventListener('focus', async () => {
    if (vine) return vis();
    liste.hidden = false;
    liste.innerHTML = '<div class="vintom">Henter vinene fra huti …</div>';
    try { vine = await hentVinKaelder(); vis(); }
    catch (e) { liste.innerHTML = `<div class="vintom">${esc(e.message)} – skriv vinen selv</div>`; }
  });
  inp.addEventListener('input', () => { sel = -1; vis(); });
  inp.addEventListener('click', () => { if (liste.hidden) vis(); });   // efter et valg har feltet stadig fokus
  inp.addEventListener('blur', () => { liste.hidden = true; });
  inp.addEventListener('keydown', e => {
    if (liste.hidden || !vist.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + vist.length) % vist.length;
      vis();
    } else if (e.key === 'Enter' && sel >= 0) { e.preventDefault(); vaelg(sel); }
    else if (e.key === 'Escape') { e.stopPropagation(); liste.hidden = true; }
  });
  /* mousedown, ikke click: saa mister feltet ikke fokus (og listen lukker ikke) foer valget */
  liste.addEventListener('mousedown', e => {
    e.preventDefault();
    const it = e.target.closest('.vinitem');
    if (it) vaelg(+it.dataset.i);
  });
}

/* Modalen aabnes forfra hver gang (aabn()), fordi opskrift-vaelgeren
 * overtager modalvinduet. Felterne laeses over i `d` foerst, saa dato,
 * maaltid og personer overlever turen forbi soegningen. */
function planEntryModal(entry, prefill) {
  const isNew = !entry;
  const d = entry || Object.assign({
    id: uid(), kind: 'planEntry', date: isoDate(), slot: 'dinner', recipeId: '', text: '', servings: null
  }, prefill || {});

  const aabn = () => {
    const valgt = d.recipeId ? recipeById(d.recipeId) : null;
    openModal(`<h2>${isNew ? 'Tilføj til madplan' : 'Redigér madplan'}</h2>
    <div class="formgrid">
      <label class="fld"><span>Dato</span><input id="pmDate" type="date" value="${esc(d.date)}"></label>
      <label class="fld"><span>Måltid</span><select id="pmSlot">
        ${SLOTS.map(s => `<option value="${s.id}"${slotOf(d) === s.id ? ' selected' : ''}>${s.ico} ${s.label}</option>`).join('')}
      </select></label>
      <label class="fld"><span>Personer (valgfrit)</span><input id="pmServ" type="number" min="1" value="${d.servings || ''}"></label>
    </div>
    <div class="fld"><span>Opskrift fra biblioteket</span>
      <div class="rowflex pickrow">
        <span class="grow${valgt ? '' : ' muted'}">${valgt ? esc(valgt.title) : 'Ingen valgt'}</span>
        <button type="button" class="btn small" id="pmPick">🔍 Søg…</button>
        ${d.recipeId ? '<button type="button" class="btn small" id="pmClear">Ryd</button>' : ''}
      </div>
    </div>
    <label class="fld"><span>… eller fritekst (fx "Rester" eller "Pizza ude i byen")</span>
      <input id="pmText" value="${esc(d.text || '')}"></label>
    <div class="rowflex" style="margin-top:6px">
      <button type="button" class="btn small" id="pmRester">🍲 Rester</button>
    </div>
    <label class="fld"><span>🍷 Vin til retten (valgfrit)</span>
      <input id="pmWine" value="${esc(d.wine || '')}" maxlength="120" autocomplete="off"
        placeholder="${S.settings.hutiSet ? 'Søg i vinene fra huti – eller skriv selv' : 'fx Terre del Barolo Barolo 2020'}"></label>
    ${S.settings.hutiSet ? '<div id="pmWineList" class="vinvalg" hidden></div>' : ''}
    <div class="actions">
      ${isNew ? '' : '<button class="btn danger" id="pmDelete" style="margin-right:auto">Fjern</button>'}
      <button class="btn" id="pmCancel">Annullér</button>
      <button class="btn primary" id="pmSave">Gem</button>
    </div>`, m => {
      /* gem det indtastede i `d`, saa intet gaar tabt naar modalen tegnes igen */
      const laes = () => {
        d.date = m.querySelector('#pmDate').value || d.date;
        d.slot = m.querySelector('#pmSlot').value;
        d.text = m.querySelector('#pmText').value.trim();
        d.servings = parseInt(m.querySelector('#pmServ').value, 10) || null;
        d.wine = m.querySelector('#pmWine').value.trim().slice(0, 120);
        if (!d.wine) delete d.wine;
      };
      m.querySelector('#pmCancel').onclick = closeModal;
      m.querySelector('#pmPick').onclick = () => {
        laes();
        vaelgOpskriftModal('Vælg opskrift', id => { d.recipeId = id; aabn(); });
      };
      const ryd = m.querySelector('#pmClear');
      if (ryd) ryd.onclick = () => { laes(); d.recipeId = ''; aabn(); };
      if (S.settings.hutiSet) vinVaelger(m.querySelector('#pmWine'), m.querySelector('#pmWineList'));
      m.querySelector('#pmRester').onclick = () => { m.querySelector('#pmText').value = HURTIG_TEKST; };
      if (!isNew) m.querySelector('#pmDelete').onclick = async () => {
        closeModal();
        await deleteItem(d);
        render();
      };
      m.querySelector('#pmSave').onclick = async () => {
        laes();
        if (!d.date) return toast('Vælg en dato', true);
        if (!d.recipeId && !d.text) return toast('Vælg en opskrift eller skriv en tekst', true);
        closeModal();
        await saveItem(d);
        if (S.view !== 'plan') toast('Sat på madplanen ' + fmtDate(d.date));
        render();
      };
    });
  };
  aabn();
}

/* hele ugens opskrifter -> indkoebsliste (skaleret efter personer) */
async function weekToShopping() {
  const dates = weekDatesOf(S.weekStart || mondayOf());
  const entries = K('planEntry').filter(e => dates.includes(e.date) && e.recipeId);
  if (!entries.length) return toast('Ugen har ingen opskrifter på madplanen', true);
  const items = [];
  let skipped = 0;
  for (const e of entries) {
    const r = recipeById(e.recipeId);
    if (!r) continue;
    await ensureFull(r);              // listen har kun kort-felterne - vi skal bruge ingredienserne
    const factor = e.servings && r.servings ? e.servings / r.servings : 1;
    for (const l of (r.ingredients || []).filter(l => !/^##/.test(l))) {
      const text = scaleIngredient(l, factor);
      if (inPantry(text)) { skipped++; continue; }
      items.push({
        id: uid(), kind: 'shopItem', text, group: r.title,
        section: guessSection(text), done: false, createdAt: new Date().toISOString()
      });
    }
  }
  /* huti (v55): det, huti har, vises - brugeren vaelger, om det springes over */
  const valgt = await hutiFiltrerIndkoeb(items);
  if (!valgt) return;
  const hutiSprunget = valgt.hutiSprunget || 0;
  if (valgt.length) await saveBulk(valgt);
  const merged = await mergeShoppingItems();
  toast(`${valgt.length} varer føjet til listen` +
    (skipped ? ` · ${skipped} i forråd` : '') + (hutiSprunget ? ` · ${hutiSprunget} har I i huti` : '') + (merged ? ` · ${merged} lagt sammen` : ''));
  goto('shopping');
}

function printWeekPlan() {
  const monday = S.weekStart || mondayOf();
  const dates = weekDatesOf(monday);
  printSheet(`${printLogoHtml()}
    <h1>Madplan – uge ${isoWeekNo(monday)}</h1>
    <table><tbody>
    ${dates.map((d, i) => {
      const entries = K('planEntry').filter(e => e.date === d);
      return `<tr><td style="width:130px"><b>${WEEKDAYS_DA[i]}</b><br>${fmtDate(d)}</td>
        <td>${entries.slice().sort((a, b) => slotOrder(slotOf(a)) - slotOrder(slotOf(b))).map(e => {
          const r = e.recipeId ? recipeById(e.recipeId) : null;
          const pre = slotOf(e) !== 'dinner' ? slotInfo(slotOf(e)).label + ': ' : '';
          return pre + esc(r ? r.title : e.text || '') + (e.servings ? ` (${e.servings} pers.)` : '');
        }).join('<br>') || '&nbsp;'}</td></tr>`;
    }).join('')}
    </tbody></table>
    <p class="pdate">Printet ${fmtDate(isoDate())}</p>`, 'Madplan-uge-' + isoWeekNo(monday));
}

/* ---------------- AI: foreslaa en uge-madplan ---------------- */
async function aiSuggestWeek() {
  const monday = S.weekStart || mondayOf();
  const dates = weekDatesOf(monday);
  const free = dates.filter(d => !K('planEntry').some(e => e.date === d && slotOf(e) === 'dinner'));
  if (!free.length) return toast('Alle ugens dage har allerede noget på madplanen', true);
  /* samme kategori-filter som "Udfyld fra biblioteket", saa de to knapper
   * opfoerer sig ens - ellers kan AI'en foreslaa saucer og drikkevarer */
  const valgte = fillCats();
  const minStj = fillMinStars();
  let recipes = K('recipe').filter(r => valgte.includes(r.category || '') && opfylderStjerner(r, minStj));
  /* for smalt valg: slaek foerst paa kategorierne, saa paa stjernerne */
  if (recipes.length < 2) recipes = K('recipe').filter(r => opfylderStjerner(r, minStj));
  if (recipes.length < 2) recipes = K('recipe');
  if (recipes.length < 2) return toast('Tilføj nogle opskrifter først, så AI\'en har noget at vælge imellem', true);

  toast('AI\'en sammensætter en madplan …');
  let list = recipes.map(r => ({
    id: r.id, title: r.title, category: r.category || '',
    min: recipeTotalMin(r),
    rating: r.rating || 0, lastCooked: r.lastCooked || null
  }));
  /* huti (v55): hvad husstanden har - ét kald, og null (= som foer) hvis huti ikke
   * er forbundet eller ikke svarer. Ingen nye forsoeg, ingen loekke. */
  const huti = await hutiMadplanKontekst(list);
  if (huti) list = huti.list;
  const sys = `Du sammensætter en ugentlig aftensmads-plan ud fra brugerens egne opskrifter.
Vælg varieret (ikke to ens retter i træk, bland kategorier), foretræk højt vurderede opskrifter og
retter der ikke er lavet for nylig. Hverdagsretter bør være hurtige; weekend må gerne tage længere tid.${huti ? '\n' + HUTI_MADPLAN_REGEL : ''}
Svar KUN med JSON: [{"date": "YYYY-MM-DD", "recipeId": "..."}] – én pr. dato, brug KUN de givne datoer og recipeId'er.`;
  try {
    const r = await api('/api/ai', {
      body: {
        system: sys,
        messages: [{ role: 'user', content: `Datoer der skal fyldes: ${free.join(', ')}\n\n${huti ? huti.tekst + '\n\n' : ''}Opskrifter:\n` + JSON.stringify(list) }],
        maxTokens: 2048
      }
    });
    const plan = parseAiJson(r.text, true);
    if (!plan) throw new Error('AI-svaret kunne ikke læses.' + aiSvarUddrag(r.text));
    const items = [];
    for (const p of plan) {
      if (!free.includes(p.date) || !recipeById(p.recipeId)) continue;
      if (items.some(i => i.date === p.date)) continue;
      items.push({ id: uid(), kind: 'planEntry', date: p.date, slot: 'dinner', recipeId: p.recipeId, text: '', servings: null });
    }
    if (!items.length) throw new Error('AI\'en foreslog ingen brugbare dage');
    await saveBulk(items);
    const medHuti = huti ? items.filter(i => huti.bruger[i.recipeId]).length : 0;
    toast(`Madplan foreslået for ${items.length} dage${medHuti ? ` – ${medHuti} bruger noget fra huti` : ''} – ret til som du vil`);
    render();
  } catch (e) {
    toast('Kunne ikke lave madplan: ' + e.message, true);
  }
}

/* ---------------- huti: fryseren, koeleskabet og spisekammeret (v55) ----------------
 * huti er husstandens inventar. Serveren (app/huti.js) spoerger hutis MCP-server med en
 * personlig noegle, der aldrig forlader serveren; fladen ser kun de rensede varer.
 * ALT fra huti escapes her alligevel - navne, steder og ord er utrovaerdigt input.
 *
 *  - Madplanen: knappen »🧊 Brug det, vi har« -> forslag (what_can_i_cook-matcheren paa
 *    serveren, spis snart foerst) -> »Læg på …« med laegPaaDag(), den samme vej som
 *    soegepanelet bruger. Hver ret paa madplanen faar maerket »fra huti: …«.
 *  - Kvik-visningen: maerket + »Tag ud i huti« (kun med en skrivenoegle, kun efter klik).
 *  - Indkoebslisten: linjer, huti har, vises i en dialog - brugeren vaelger, om de
 *    springes over eller kommer med (saa med maerket »har i huti: …«). Intet fjernes stille.
 *  - »🧊 Hent fra huti« (v56): hutis aabne indkoebsposter KOPIERES til Kokkeris liste med
 *    maerket »fra huti«. Kokkeri skriver aldrig tilbage - forbindelsen gaar én vej.
 *
 * Kaldene rammer /api/huti/*. Fejl giver en toast eller en linje - ALDRIG en ny runde
 * kald: S.hutiPlan husker noeglen for det, der er spurgt om, ogsaa naar det fejlede
 * (huti-broen fik en kaldeloekke af praecis den slags, se huti/claude-noter/kokkeri-broen.md). */

const hutiSat = () => !!(S.settings && S.settings.hutiSet);
const hutiKanSkrive = () => !!(S.settings && S.settings.hutiCanWrite);

/* Varerne (sidst hentede) slaas op pr. id - svarene har kun id'er pr. ret/linje. */
function hutiHusk(items) {
  S.hutiVarer = {};
  for (const v of items || []) S.hutiVarer[v.id] = v;
}
const hutiVare = id => (S.hutiVarer || {})[id] || null;
const hutiVarerAf = ids => (ids || []).map(hutiVare).filter(Boolean);

/* »2 poser« / »1 stk« - tom, naar huti ikke kender maengden. */
const HUTI_ENTAL = { poser: 'pose', portioner: 'portion', bokse: 'boks', pakker: 'pakke' };
function hutiMaengde(v) {
  if (v.quantity == null) return '';
  const n = String(v.quantity).replace('.', ',');
  const enhed = v.quantity === 1 && HUTI_ENTAL[v.unit] ? HUTI_ENTAL[v.unit] : v.unit;
  return enhed ? `${n} ${enhed}` : `${n} ×`;
}
/* »hjortekølle (spis snart, Fryser › Skuffe 2)« - escapet. */
function hutiVareTekst(v, medMaengde) {
  const om = [v.soon ? (v.pastLimit ? 'spis nu' : 'spis snart') : '', v.place || ''].filter(Boolean).join(', ');
  const m = medMaengde ? hutiMaengde(v) : '';
  return `${m ? esc(m) + ' ' : ''}${esc(v.name)}${om ? ` <span class="muted">(${esc(om)})</span>` : ''}`;
}
/* Maerket »fra huti: …« under en ret (madplan, forslag, kvik-visning). */
function hutiFraHtml(varer, maks) {
  if (!varer || !varer.length) return '';
  const vis = varer.slice(0, maks || 3);
  const snart = varer.some(v => v.soon);
  return `<div class="pmeta hutifra${snart ? ' snart' : ''}" title="Det har I i huti">🧊 fra huti: ${vis.map(v => hutiVareTekst(v)).join('; ')}`
    + `${varer.length > vis.length ? ` <span class="muted">+${varer.length - vis.length}</span>` : ''}</div>`;
}

/* ---------- madplanens maerker ---------- */

/* Hvilke af ugens retter bruger noget fra huti? Hentes én gang pr. (uge, retter) - ogsaa ved fejl. */
function hutiPlanNoegle(entries) {
  return [...new Set(entries.filter(e => e.recipeId).map(e => e.recipeId))].sort().join(',');
}
function hutiPlanMaerke(e) {
  if (!hutiSat() || !e.recipeId || !S.hutiPlan || !S.hutiPlan.matches) return '';
  return hutiFraHtml(hutiVarerAf(S.hutiPlan.matches[e.recipeId]), 2);
}
async function hutiOpdaterPlan(entries) {
  if (!hutiSat()) return;
  const noegle = hutiPlanNoegle(entries);
  if (!noegle || (S.hutiPlan && S.hutiPlan.noegle === noegle)) return;
  S.hutiPlan = { noegle, matches: null, henter: true };
  try {
    const d = await api('/api/huti/opskrifter', { body: { ids: noegle.split(',') } });
    hutiHusk(d.items);
    S.hutiPlan = { noegle, matches: d.matches || {} };
  } catch (e) {
    S.hutiPlan = { noegle, matches: null, fejl: e.message };
    return;                          // ingen render: siden er tegnet, og vi spoerger ikke igen
  }
  if (S.view === 'plan') render();
}

/* ---------- »Brug det, vi har« ---------- */

function hutiFrieDage(dates, slot) {
  return dates.filter(d => !K('planEntry').some(e => e.date === d && slotOf(e) === slot));
}
async function hutiForslagModal() {
  const monday = S.weekStart || mondayOf();
  const dates = weekDatesOf(monday);
  const st = { slot: lsGet('kk_hutislot', 'dinner') === 'lunch' ? 'lunch' : 'dinner', kunKat: lsGet('kk_hutikat', '1') === '1', d: null, fejl: '', lagt: {} };
  const tegn = m => {
    const d = st.d;
    const frie = hutiFrieDage(dates, st.slot);
    const dagValg = valgt => dates.map(x => `<option value="${x}"${x === valgt ? ' selected' : ''}>${esc(WEEKDAYS_DA[ugedagNr(x)])} ${esc(fmtDate(x))}${frie.includes(x) ? '' : ' (optaget)'}</option>`).join('');
    let krop;
    if (st.fejl) krop = `<p class="warn">${esc(st.fejl)}</p><div class="rowflex"><button class="btn small" id="hfIgen">Prøv igen</button></div>`;
    else if (!d) krop = '<p class="muted">Henter fra huti …</p>';
    else {
      const snartOrd = d.words.filter(w => w.soon);
      krop = `<p class="small" style="margin:0 0 8px"><b>${d.total}</b> madvarer i huti, <b>${d.eatSoon}</b> skal spises snart.`
        + `${snartOrd.length ? ` Spis snart: ${snartOrd.slice(0, 8).map(w => `<span class="chip small hutichip snart">${esc(w.word)}</span>`).join(' ')}` : ''}</p>`
        + (d.recipes.length ? `<div class="hutiforslag">${d.recipes.map(r => {
          const lokal = recipeById(r.id);
          const tid = lokal ? recipeTotalMin(lokal) : 0;
          const lagt = st.lagt[r.id];
          return `<div class="hutiret" data-hr="${esc(r.id)}">
            <div class="grow" style="min-width:0">
              <b>${esc(r.title || '(uden titel)')}</b>
              <span class="small muted">${[r.category, tid ? fmtMin(tid) : '', `bruger ${r.matched} af jeres varer`].filter(Boolean).map(esc).join(' · ')}</span>
              ${r.soon ? '<span class="chip small hutichip snart">spis snart</span>' : ''}
              ${hutiFraHtml(hutiVarerAf(r.from), 3)}
            </div>
            <div class="rowflex hutilaeg">
              ${lagt ? `<span class="good small">✓ lagt på ${esc(lagt)}</span>` : `<select data-hd="${esc(r.id)}" aria-label="Dag">${dagValg(frie.find(x => x >= isoDate()) || frie[0] || dates[0])}</select>
              <button class="btn small primary" data-hl="${esc(r.id)}">Læg på</button>`}
            </div>
          </div>`;
        }).join('')}</div>`
          : '<p class="muted">Ingen opskrifter i biblioteket bruger det, der er i huti' + (st.kunKat && st.slot !== 'lunch' ? ' – prøv uden kategorifilteret' : '') + '.</p>');
    }
    m.querySelector('#hfKrop').innerHTML = krop;
    const igen = m.querySelector('#hfIgen');
    if (igen) igen.onclick = () => hent(m, true);
    m.querySelectorAll('[data-hl]').forEach(b => b.onclick = async () => {
      const id = b.dataset.hl;
      const dag = m.querySelector(`[data-hd="${CSS.escape(id)}"]`).value;
      await laegPaaDag(dag, { recipeId: id }, st.slot);   // samme vej som soegepanelet
      st.lagt[id] = WEEKDAYS_DA[ugedagNr(dag)].toLowerCase() + ' ' + fmtDate(dag);
      tegn(m);
    });
  };
  const hent = async (m, frisk) => {
    st.fejl = ''; st.d = null; tegn(m);
    try {
      st.d = await api('/api/huti/forslag', { body: { meal: st.slot === 'lunch' ? 'lunch' : '', categories: st.kunKat ? fillCats() : null, frisk: !!frisk } });
      hutiHusk(st.d.items);
    } catch (e) { st.fejl = 'huti: ' + e.message; }
    if (document.body.contains(m)) tegn(m);
  };
  const kat = fillCats();
  openModal(`<h2>🧊 Brug det, vi har</h2>
    <p class="small muted" style="margin-top:0">Retter fra biblioteket, der bruger det, I har i fryseren, køleskabet og spisekammeret i huti –
      dem med noget, der skal spises snart, øverst. Vælg en dag, og læg retten på madplanen for uge ${isoWeekNo(monday)}.</p>
    <div class="rowflex" style="margin-bottom:8px">
      <select id="hfSlot" aria-label="Måltid">${SLOTS.filter(s => s.id === 'dinner' || s.id === 'lunch').map(s => `<option value="${s.id}"${st.slot === s.id ? ' selected' : ''}>${s.ico} ${s.label}</option>`).join('')}</select>
      <label class="chk"><input type="checkbox" id="hfKat"${st.kunKat ? ' checked' : ''}>
        <span class="small">Kun ${esc(kat.length ? kat.slice(0, 3).join(', ') + (kat.length > 3 ? ' …' : '') : 'de valgte kategorier')}</span></label>
      <button class="btn small" id="hfFrisk" title="Hent beholdningen fra huti igen">↻ Hent igen</button>
    </div>
    <div id="hfKrop"></div>
    <div class="actions"><button class="btn primary" id="hfLuk">Færdig</button></div>`, m => {
    m.querySelector('#hfLuk').onclick = () => { closeModal(); render(); };
    m.querySelector('#hfSlot').onchange = e => { st.slot = e.target.value; lsSet('kk_hutislot', st.slot); hent(m); };
    m.querySelector('#hfKat').onchange = e => { st.kunKat = e.target.checked; lsSet('kk_hutikat', st.kunKat ? '1' : '0'); hent(m); };
    m.querySelector('#hfFrisk').onclick = () => hent(m, true);
    hent(m);
  }, true);
}

/* ---------- »✨ Foreslå madplan (AI)« med hutis beholdning ----------
 * Madplan-AI'en er ét /api/ai-kald uden vaerktoejer (opskriftslisten staar i prompten),
 * saa huti kommer med som KONTEKST: beholdningen som tekst, og hver opskrift, der bruger
 * noget fra huti, faar feltet `huti` (raavareordene, »(spis snart)« paa dem, der haster).
 * Matchet er serverens (/api/huti/forslag = what_can_i_cook-matcheren), saa AI'en ser
 * det samme som »Brug det, vi har«. Maerkerne paa de lagte dage kommer af sig selv
 * (hutiPlanMaerke), fordi retterne nu staar paa madplanen. */
const HUTI_MADPLAN_REGEL = `Husstanden har mad i fryseren, køleskabet og spisekammeret (appen huti) – den står over opskrifterne.
Opskrifter med feltet "huti" bruger noget af det. Prioritér FØRST opskrifter, der bruger varer markeret "(spis snart)",
dernæst andre opskrifter med "huti", og fyld resten op med andre retter. Brug hver vare, der skal spises snart, højst
én gang, med mindre der er meget af den. Vælg stadig kun opskrifter fra listen, og hold variationen.`;
async function hutiMadplanKontekst(list) {
  if (!hutiSat()) return null;
  let d;
  /* ét klik = ét friskt opslag */
  try { d = await api('/api/huti/forslag', { body: { limit: 60, frisk: true } }); } catch (e) {
    console.warn('huti svarede ikke - madplanen laves uden:', e.message);
    return null;
  }
  hutiHusk(d.items);
  const bruger = {};
  for (const r of d.recipes || []) {
    const ord = [...new Set(hutiVarerAf(r.from).map(v => (v.word || v.name) + (v.soon ? ' (spis snart)' : '')))];
    if (ord.length) bruger[r.id] = ord;
  }
  const varer = (d.items || []).slice(0, 60).map(v => `- ${v.name}${hutiMaengde(v) ? ', ' + hutiMaengde(v) : ''}${v.soon ? ' – SPIS SNART' : ''}`);
  return {
    bruger,
    list: list.map(x => (bruger[x.id] ? Object.assign({}, x, { huti: bruger[x.id] }) : x)),
    tekst: `I huti (${d.total} madvarer, ${d.eatSoon} skal spises snart):\n${varer.join('\n')}`
  };
}

/* ---------- kvik-visningen: maerke + »Tag ud i huti« ---------- */

async function hutiKvikVis(m, r) {
  const boks = m.querySelector('#qvHuti');
  if (!boks || !hutiSat()) return;
  boks.innerHTML = '<p class="small muted" style="margin:8px 0 0">🧊 Spørger huti …</p>';
  let varer = [];
  try {
    const d = await api('/api/huti/opskrifter', { body: { ids: [r.id] } });
    hutiHusk(d.items);
    varer = hutiVarerAf((d.matches || {})[r.id]);
  } catch (e) {
    boks.innerHTML = `<p class="small warn" style="margin:8px 0 0">🧊 huti: ${esc(e.message)}</p>`;
    return;
  }
  if (!varer.length) { boks.innerHTML = '<p class="small muted" style="margin:8px 0 0">🧊 Intet fra huti i den her ret.</p>'; return; }
  boks.innerHTML = hutiFraHtml(varer, 6) + (hutiKanSkrive()
    ? `<div class="rowflex" style="margin-top:6px">${varer.slice(0, 6).map(v => `<button class="btn small" data-tagud="${v.id}"
        title="Træk én portion/pose fra i huti, når retten laves">➖ Tag ud i huti: ${esc(v.name)}</button>`).join('')}</div>`
    : '');
  boks.querySelectorAll('[data-tagud]').forEach(b => b.onclick = async () => {
    const v = hutiVare(+b.dataset.tagud);
    if (!v) return;
    if (!await confirmBox(`Tæl »${v.name}« én ned i huti (én portion/pose/stk – ${v.place || 'huti'})?`, 'Tag ud')) return;
    b.disabled = true;
    try {
      const svar = await api('/api/huti/tag-ud', { body: { stockId: v.id } });
      const rest = svar.stock && svar.stock.quantity != null ? ` – ${hutiMaengde(svar.stock)} tilbage` : '';
      toast(`Taget ud i huti: ${v.name}${rest}`);
      b.textContent = '✓ Taget ud';
      S.hutiPlan = null;               // maerkerne hentes igen naeste gang
    } catch (e) { b.disabled = false; toast('huti: ' + e.message, true); }
  });
}

/* ---------- indkoebslisten: har huti det? ---------- */

/* items: shopItem-udkast. -> de items, der skal gemmes (nogle med `huti`-maerket), eller
 * null, hvis brugeren fortryder. Uden huti, eller hvis huti ikke svarer, kommer alt med. */
async function hutiFiltrerIndkoeb(items) {
  if (!hutiSat() || !items.length) return items;
  let d;
  try { d = await api('/api/huti/linjer', { body: { lines: items.map(i => i.text) } }); } catch (e) {
    toast('huti kunne ikke spørges – alt kommer på listen (' + e.message + ')', true);
    return items;
  }
  hutiHusk(d.items);
  const ramt = items.map((it, i) => ({ it, varer: hutiVarerAf((d.matches || [])[i]) })).filter(x => x.varer.length);
  if (!ramt.length) return items;
  const harTekst = varer => 'har i huti: ' + varer.slice(0, 3).map(v => (hutiMaengde(v) ? hutiMaengde(v) + ' ' : '') + v.name).join(', ');
  return new Promise(resolve => {
    let svaret = false;
    const svar = v => { if (!svaret) { svaret = true; resolve(v); } };
    openModal(`<h2>🧊 Det har I allerede i huti</h2>
      <p class="small muted" style="margin-top:0">${ramt.length} af ${items.length} varer ligger i huti. Sæt flueben ved dem, der skal
        springes over – resten kommer på listen med et mærke, så I kan se, at de findes.</p>
      <ul class="hutilinjer">${ramt.map((x, i) => `<li><label class="chk">
        <input type="checkbox" data-hs="${i}" checked>
        <span><b>${esc(x.it.text)}</b><br><span class="small">🧊 ${x.varer.slice(0, 3).map(v => hutiVareTekst(v, true)).join('; ')}</span></span>
      </label></li>`).join('')}</ul>
      <div class="rowflex"><button class="btn small" id="hsAlle">Spring alle over</button><button class="btn small" id="hsIngen">Tag alle med</button></div>
      <div class="actions">
        <button class="btn" id="hsAnnuller">Annullér</button>
        <button class="btn primary" id="hsOk">Læg på listen</button>
      </div>`, m => {
      const bokse = () => [...m.querySelectorAll('[data-hs]')];
      m.querySelector('#hsAlle').onclick = () => bokse().forEach(b => { b.checked = true; });
      m.querySelector('#hsIngen').onclick = () => bokse().forEach(b => { b.checked = false; });
      m.querySelector('#hsAnnuller').onclick = () => { closeModal(); svar(null); };
      m.querySelector('#hsOk').onclick = () => {
        const spring = new Set();
        bokse().forEach(b => {
          const x = ramt[+b.dataset.hs];
          if (b.checked) spring.add(x.it);
          else x.it.huti = harTekst(x.varer).slice(0, 200);
        });
        closeModal();
        const ud = items.filter(it => !spring.has(it));
        ud.hutiSprunget = spring.size;
        svar(ud);
      };
    });
    /* lukkes modalen paa anden vis (klik udenfor), er det en fortrydelse */
    const vagt = setInterval(() => { if (!document.querySelector('#hsOk')) { clearInterval(vagt); svar(null); } }, 400);
  });
}

/* ---------- »🧊 Hent fra huti« paa indkoebslisten (v56) ----------
 * /api/huti/indkoeb giver hutis AABNE poster, renset: { hutiId, text, line, quantity, unit, aisle, source }.
 * De KOPIERES til Kokkeris liste (shopItem med group »fra huti«, kilde 'huti' og hutiId).
 * Kokkeri skriver intet tilbage - afkrydsning her aendrer ikke hutis liste.
 * Dubletter: en post, hvis hutiId allerede staar AABEN paa listen, kan ikke vaelges; en post med
 * samme normaliserede tekst som en aaben vare er ikke afkrydset; en post, der er hentet foer og
 * siden krydset af her, er heller ikke afkrydset. Ét klik = ét kald - ingen nye forsoeg. */
const HUTI_GRUPPE = 'fra huti';
const hutiNormTekst = s => String(s || '').normalize('NFC').toLocaleLowerCase('da').replace(/\s+/g, ' ').trim();
function hutiNavnAf(tekst) {
  try { return hutiNormTekst(parseShopText(tekst).name || tekst); } catch (e) { return hutiNormTekst(tekst); }
}
/** poster fra huti + Kokkeris shopItems -> [{ p, status, valgt }].
 *  status: 'ny' | 'paa_listen' (hutiId aaben her - kan ikke vaelges) | 'samme_tekst' | 'hentet_foer'. */
function hutiIndkoebPlan(poster, eksisterende) {
  const aktive = (eksisterende || []).filter(i => i && !i.deleted);
  const aabne = aktive.filter(i => !i.done);
  const aabenId = new Set(aabne.filter(i => i.hutiId).map(i => +i.hutiId));
  const hentetId = new Set(aktive.filter(i => i.hutiId).map(i => +i.hutiId));
  const tekster = new Set();
  for (const i of aabne) { tekster.add(hutiNormTekst(i.text)); tekster.add(hutiNavnAf(i.text)); }
  const set = new Set();
  return (poster || []).map(p => {
    let status = 'ny';
    if (p.hutiId && aabenId.has(+p.hutiId)) status = 'paa_listen';
    else if (tekster.has(hutiNormTekst(p.line || p.text)) || tekster.has(hutiNormTekst(p.text)) || set.has(hutiNormTekst(p.text))) status = 'samme_tekst';
    else if (p.hutiId && hentetId.has(+p.hutiId)) status = 'hentet_foer';
    set.add(hutiNormTekst(p.text));
    return { p, status, valgt: status === 'ny' };
  });
}
/** De valgte poster -> nye shopItems (afdelingen: Kokkeris eget gaet, ellers hutis oversatte). */
function hutiIndkoebItems(valgte) {
  const nu = new Date().toISOString();
  return valgte.map(p => ({
    id: uid(), kind: 'shopItem', text: String(p.line || p.text).slice(0, 200), group: HUTI_GRUPPE,
    section: guessSection(p.line || p.text) || p.aisle || '', done: false, createdAt: nu,
    kilde: 'huti', hutiId: p.hutiId || null
  }));
}
/** Laeg de valgte paa listen - tjekker listen IGEN lige foer (to klik / to faner). -> antal lagt paa. */
async function hutiIndkoebLaegPaa(valgte) {
  const plan = hutiIndkoebPlan(valgte, K('shopItem'));
  const nye = hutiIndkoebItems(plan.filter(x => x.status !== 'paa_listen').map(x => x.p));
  if (nye.length) await saveBulk(nye);
  return nye.length;
}
const HUTI_STATUS_TEKST = { paa_listen: 'står allerede på listen', samme_tekst: 'en vare med samme navn står på listen', hentet_foer: 'hentet før og krydset af her' };
function hutiHentIndkoebModal() {
  const st = { d: null, fejl: '', plan: [] };
  const tegn = m => {
    const krop = m.querySelector('#hiKrop');
    const ok = m.querySelector('#hiOk');
    if (st.fejl) {
      krop.innerHTML = `<p class="warn">${esc(st.fejl)}</p><div class="rowflex"><button class="btn small" id="hiIgen">Prøv igen</button></div>`;
      krop.querySelector('#hiIgen').onclick = () => hent(m);
      ok.disabled = true;
      return;
    }
    if (!st.d) { krop.innerHTML = '<p class="muted">Henter hutis indkøbsliste …</p>'; ok.disabled = true; return; }
    if (!st.plan.length) { krop.innerHTML = '<p class="muted">hutis indkøbsliste er tom.</p>'; ok.disabled = true; return; }
    krop.innerHTML = `<ul class="hutilinjer hutiindkoeb">${st.plan.map((x, i) => `<li class="${x.status === 'paa_listen' ? 'muted' : ''}"><label class="chk">
        <input type="checkbox" data-hi="${i}"${x.valgt ? ' checked' : ''}${x.status === 'paa_listen' ? ' disabled' : ''}>
        <span><b>${esc(x.p.line || x.p.text)}</b>${x.p.aisle ? ` <span class="small muted">· ${esc(x.p.aisle)}</span>` : ''}${
          HUTI_STATUS_TEKST[x.status] ? `<br><span class="small muted">${esc(HUTI_STATUS_TEKST[x.status])}</span>` : ''}</span>
      </label></li>`).join('')}</ul>
      <div class="rowflex"><button class="btn small" id="hiAlle">Vælg alle</button><button class="btn small" id="hiIngen">Fravælg alle</button></div>`;
    const bokse = () => [...krop.querySelectorAll('[data-hi]:not([disabled])')];
    const tael = () => { const n = bokse().filter(b => b.checked).length; ok.disabled = !n; ok.textContent = n ? `Tilføj ${n}` : 'Tilføj'; };
    bokse().forEach(b => b.onchange = tael);
    krop.querySelector('#hiAlle').onclick = () => { bokse().forEach(b => { b.checked = true; }); tael(); };
    krop.querySelector('#hiIngen').onclick = () => { bokse().forEach(b => { b.checked = false; }); tael(); };
    tael();
  };
  const hent = async m => {
    st.fejl = ''; st.d = null; tegn(m);
    try {
      st.d = await api('/api/huti/indkoeb', { body: {} });
      st.plan = hutiIndkoebPlan(st.d.items || [], K('shopItem'));
    } catch (e) { st.fejl = 'huti: ' + e.message; }
    if (document.body.contains(m)) tegn(m);
  };
  openModal(`<h2>🧊 Hent fra huti</h2>
    <p class="small muted" style="margin-top:0">Posterne på hutis indkøbsliste <b>kopieres</b> over på Kokkeris liste med mærket »fra huti«.
      Kokkeri ændrer intet i huti – krydser I en vare af her, står den stadig på hutis liste.</p>
    <div id="hiKrop"></div>
    <div class="actions">
      <button class="btn" id="hiAnnuller">Annullér</button>
      <button class="btn primary" id="hiOk" disabled>Tilføj</button>
    </div>`, m => {
    m.querySelector('#hiAnnuller').onclick = () => closeModal();
    const ok = m.querySelector('#hiOk');
    ok.onclick = async () => {
      const valgte = [...m.querySelectorAll('[data-hi]:checked:not([disabled])')].map(b => st.plan[+b.dataset.hi].p);
      if (!valgte.length) return;
      ok.disabled = true;
      try {
        const n = await hutiIndkoebLaegPaa(valgte);
        closeModal();
        toast(n ? `${n} ${n === 1 ? 'vare' : 'varer'} hentet fra huti` : 'Varerne står allerede på listen');
        render();
      } catch (e) { ok.disabled = false; toast(e.message, true); }
    };
    hent(m);
  });
}

/* ---------- indstillinger ---------- */

/* Panelet selv staar i p9_settings.js (fanen Integrationer) - tests/faner.test.mjs
 * tegner skabelonen alene og vil se hvert afsnit dér. Her er kun bindingerne. */
function hutiIndstillingerBind() {
  const msg = t => { const el = $('#hutiMsg'); if (el) el.textContent = t; };
  const efter = d => { if (d && d.settings) S.settings = Object.assign(S.settings, d.settings); S.hutiPlan = null; };
  const tal = d => `${d.total} madvarer, ${d.eatSoon} skal spises snart${d.canWrite ? ' · nøglen kan tage ud' : ''}`;
  const gem = $('#hutiSave');
  if (gem) gem.onclick = async () => {
    gem.disabled = true; msg('Prøver huti …');
    try {
      const d = await api('/api/huti/forbind', { body: { url: $('#hutiUrl').value.trim(), key: $('#hutiKey').value.trim() } });
      efter(d);
      toast('huti er forbundet ✓ – ' + tal(d));
      render();
    } catch (e) { gem.disabled = false; msg(''); toast('huti: ' + e.message, true); }
  };
  const test = $('#hutiTest');
  if (test) test.onclick = async () => {
    test.disabled = true; msg('Prøver huti …');
    try {
      const d = await api('/api/huti/test', { body: {} });
      efter(d);
      toast('huti svarer ✓ – ' + tal(d));
      render();
    } catch (e) {
      test.disabled = false; msg('');
      toast('huti: ' + e.message, true);
      try { S.settings = Object.assign(S.settings, await api('/api/settings')); } catch (e2) {}
      render();
    }
  };
  const ryd = $('#hutiClear');
  if (ryd) ryd.onclick = async () => {
    if (!await confirmBox('Afbryd forbindelsen til huti? Nøglen slettes i Kokkeri, og knappen »Brug det, vi har« forsvinder.', 'Afbryd')) return;
    try { efter(await api('/api/huti/afbryd', { body: {} })); toast('Forbindelsen til huti er afbrudt'); } catch (e) { toast(e.message, true); }
    render();
  };
}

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
        placeholder="${S.settings.hutiSet ? 'Søg i vinene fra huti – eller skriv selv' : ''}"></label>
    ${S.settings.hutiSet ? '<div id="mrVinListe" class="vinvalg" hidden></div>' : ''}
    <div class="actions"><button class="btn" id="mrLuk">Annullér</button>
      <button class="btn primary" id="mrGem">${x ? 'Gem' : 'Tilføj'}</button></div>`, el => {
    const f = id => el.querySelector(id);
    if (S.settings.hutiSet) vinVaelger(f('#mrVin'), f('#mrVinListe'));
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

/* ---------------- Indkøbsliste ---------------- */
/* Grupperes pr. butiksafdeling (standard) eller pr. opskrift. Afdelingen
 * gaettes regelbaseret ved tilfoejelse; AI kan sortere resten. */

function shopSectionOf(i) { return i.section || guessSection(i.text) || 'Andet'; }
function shopGroupBy() {
  try { return localStorage.getItem('kk_shopgroup') || 'section'; } catch (e) { return 'section'; }
}
/* vis hvilken opskrift varen kom fra? Paa mobil fylder det meget, saa det
 * kan slaas fra. (I "Pr. opskrift" er navnet allerede overskriften.) */
function shopShowGroup() {
  try { return localStorage.getItem('kk_shopgrp') !== '0'; } catch (e) { return true; }
}

/* ---------------- tilbud pr. vare (v49) ----------------
 * Serveren matcher varerne mod ugens tilbud i brugerens butikker
 * (/api/tilbud/varer - tilbudForVarer i mcp.js). Svaret huskes, til listen
 * aendrer sig; tilbuddene selv caches 3 timer paa serveren.
 * Filteret: '' = alle varer, '*' = kun varer paa tilbud, ellers et butiksnavn. */
function tilbudSlaaetTil() { return !!(S.settings.tilbud && (S.settings.tilbud.butikker || []).length); }
function tilbudFilter() {
  try { return localStorage.getItem('kk_tilbudfilter') || ''; } catch (e) { return ''; }
}
function tilbudFor(i) { return (S.tilbudVarer && S.tilbudVarer[i.id]) || []; }
/* Det tilbud, chippen viser: filterets butik - ellers det billigste. */
function tilbudVist(i) {
  const t = tilbudFor(i), f = tilbudFilter();
  return f && f !== '*' ? t.find(o => o.butik === f) : t[0];
}
function tilbudVisesVare(i) {
  const f = tilbudFilter();
  if (!f || !S.tilbudVarer) return true;
  return f === '*' ? tilbudFor(i).length > 0 : tilbudFor(i).some(o => o.butik === f);
}
const kr = v => v == null ? '' : String(v).replace('.', ',') + ' kr';

async function hentTilbudForListen() {
  if (!tilbudSlaaetTil()) { S.tilbudVarer = null; return; }
  const varer = K('shopItem').filter(i => !i.done).map(i => ({ id: i.id, text: i.text }));
  const noegle = varer.map(v => v.id + v.text).join('|') + '#' + JSON.stringify(S.settings.tilbud.butikker);
  if (noegle === S.tilbudNoegle || S.tilbudHenter) return;
  S.tilbudHenter = true;
  try {
    const r = await api('/api/tilbud/varer', { body: { varer } });
    S.tilbudVarer = r.tilbud || {};
    S.tilbudNoegle = noegle;
  } catch (e) {
    S.tilbudNoegle = noegle;     // proev ikke igen ved hver optegning
    S.tilbudFejl = e.message;
  }
  S.tilbudHenter = false;
  if (S.view === 'shopping') render();
}

function tilbudChipHtml(i) {
  if (i.done) return '';
  const vist = tilbudVist(i);
  if (!vist) return '';
  const alle = tilbudFor(i);
  const titel = alle.map(o => `${o.butik}: ${o.titel} – ${kr(o.pris)}${o.foerpris ? ' (før ' + kr(o.foerpris) + ')' : ''}${o.til ? ', til ' + fmtDate(o.til) : ''}`).join('\n');
  return `<button type="button" class="tilbudchip" data-tilbud="${i.id}" title="${esc(titel)}">🏷️ ${esc(vist.butik)} ${esc(kr(vist.pris))}${
    alle.length > 1 ? ` <span class="tilbudmere">+${alle.length - 1}</span>` : ''}</button>`;
}
function tilbudDetaljeHtml(i) {
  if (!S.tilbudAaben || S.tilbudAaben !== i.id) return '';
  return `<li class="tilbuddetalje">${tilbudFor(i).map(o => `<span>🏷️ <b>${esc(o.butik)}</b> ${esc(o.titel)} – <b>${esc(kr(o.pris))}</b>${
    o.foerpris ? ` <s class="muted">${esc(kr(o.foerpris))}</s>` : ''}${o.maengde ? ` <span class="muted">· ${esc(o.maengde)}</span>` : ''}${
    o.til ? ` <span class="muted">· til ${esc(fmtDate(o.til))}</span>` : ''}</span>`).join('')}</li>`;
}
function tilbudFilterHtml(open) {
  if (!tilbudSlaaetTil()) return '';
  if (!S.tilbudVarer) return `<div class="rowflex tilbudfilter"><span class="small muted">🏷️ Henter tilbud …</span></div>`;
  const f = tilbudFilter();
  const paaTilbud = open.filter(i => tilbudFor(i).length);
  const prButik = new Map();
  for (const i of paaTilbud) for (const o of tilbudFor(i)) prButik.set(o.butik, (prButik.get(o.butik) || 0) + 1);
  const chip = (vaerdi, tekst) => `<span class="chip chipbtn${f === vaerdi ? ' sel' : ''}" data-tilbudfilter="${esc(vaerdi)}">${tekst}</span>`;
  return `<div class="rowflex tilbudfilter">
    <span class="small muted">🏷️ Tilbud:</span>
    ${chip('', 'Alle varer')}
    ${chip('*', `På tilbud (${paaTilbud.length})`)}
    ${[...prButik.entries()].sort((a, b) => b[1] - a[1]).map(([b, n]) => chip(b, `${esc(b)} (${n})`)).join('')}
  </div>`;
}

RENDER.shopping = () => {
  const bySection = shopGroupBy() === 'section';
  const items = K('shopItem').slice();
  const keyOf = i => bySection ? shopSectionOf(i) : (i.group || 'Andet');
  const sortKey = i => bySection
    ? String(SHOP_SECTIONS.indexOf(shopSectionOf(i))).padStart(2, '0')
    : (i.group || 'zzz');
  items.sort((a, b) => sortKey(a).localeCompare(sortKey(b), 'da') ||
    String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  const open = items.filter(i => !i.done), done = items.filter(i => i.done);
  if (tilbudSlaaetTil()) hentTilbudForListen();
  const f = tilbudFilter();
  const vistAaben = open.filter(tilbudVisesVare);

  const visGruppe = shopShowGroup();
  const listHtml = arr => {
    let out = '', lastGroup = null;
    for (const i of arr) {
      const g = keyOf(i);
      if (g !== lastGroup) { out += `<li class="shopgroup">${esc(g)}</li>`; lastGroup = g; }
      out += `<li class="${i.done ? 'done' : ''}" data-shop="${i.id}">
        <input type="checkbox" ${i.done ? 'checked' : ''}>
        <span class="shopmain">
          <span class="txt">${esc(i.text)}</span>
          ${bySection && i.group && visGruppe ? `<span class="grp">${esc(i.group)}</span>` : ''}
          ${i.huti && !i.done ? `<span class="hutimaerke" title="Lagt på listen, selv om huti har det">🧊 ${esc(i.huti)}</span>` : ''}
          ${i.kilde === 'huti' && bySection && !visGruppe ? '<span class="grp hutikilde" title="Kopieret fra hutis indkøbsliste">🧊 fra huti</span>' : ''}
        </span>
        ${tilbudChipHtml(i)}
        <button class="iconbtn" data-del="${i.id}" title="Fjern">✕</button>
      </li>${tilbudDetaljeHtml(i)}`;
    }
    return out;
  };

  const pantry = K('pantryItem').slice().sort((a, b) =>
    String(a.expires || '9999').localeCompare(String(b.expires || '9999')) ||
    String(a.text).localeCompare(String(b.text), 'da'));
  const soon = addDays(isoDate(), 7);

  return pageHead('Indkøbsliste', `${open.length} varer mangler`,
      `<div class="rowflex shoptools">
        <button class="btn" id="shopPrint">🖨️ Print</button>
        <button class="btn" id="shopMerge" ${open.length > 1 ? '' : 'disabled'}>🧮 Læg ens varer sammen</button>
        ${S.settings.aiKeySet && open.length ? `<button class="btn" id="shopAiSort" title="AI gennemgår alle ${open.length} varer og flytter dem, der ligger i en forkert afdeling">✨ Sortér med AI</button>` : ''}
        ${hutiSat() ? '<button class="btn" id="shopHuti" title="Kopiér posterne fra hutis indkøbsliste hertil">🧊 Hent fra huti</button>' : ''}
        ${S.settings.haSet ? '<button class="btn" id="shopHa">🏠 Send til Home Assistant</button>' : ''}
        ${S.settings.todoistSet ? '<button class="btn" id="shopTd">✅ Send til Todoist</button>' : ''}
        ${S.settings.dodaSet ? '<button class="btn" id="shopDoda">☑️ Send til doda</button>' : ''}
        <button class="btn" id="shopClearDone" ${done.length ? '' : 'disabled'}>Ryd afkrydsede</button>
        <button class="btn danger" id="shopClearAll" ${items.length ? '' : 'disabled'}>Tøm listen</button>
      </div>`) + `
  <div class="rowflex" style="margin-bottom:4px">
    <span class="chip chipbtn${bySection ? ' sel' : ''}" data-grp="section">Pr. afdeling</span>
    <span class="chip chipbtn${bySection ? '' : ' sel'}" data-grp="recipe">Pr. opskrift</span>
    ${bySection ? `<span class="chip chipbtn${visGruppe ? ' sel' : ''}" id="shopToggleGrp"
      title="Vis eller skjul hvilken opskrift varen kom fra">🏷️ Vis opskrift</span>` : ''}
  </div>
  ${tilbudFilterHtml(open)}
  <div class="panelbox">
    <div class="rowflex">
      <input id="shopNew" placeholder="Tilføj vare – fx 2 L mælk" style="flex:1;min-width:200px">
      <button class="btn primary" id="shopAdd">Tilføj</button>
    </div>
    ${f && S.tilbudVarer ? `<p class="small muted" style="margin:10px 0 0">Viser ${vistAaben.length} af ${open.length} varer – ${
      f === '*' ? 'dem, der er på tilbud et sted' : `dem, der er på tilbud i ${esc(f)}`}.</p>` : ''}
    <ul class="shoplist">${listHtml(vistAaben) || (open.length && f
      ? '<li class="muted" style="border:0">Ingen af varerne er på tilbud her lige nu.</li>'
      : '<li class="muted" style="border:0">Listen er tom 🎉</li>')}</ul>
    ${done.length ? `<h3 class="muted">Afkrydset (${done.length})</h3><ul class="shoplist">${listHtml(done)}</ul>` : ''}
  </div>

  <div class="panelbox">
    <h2 style="margin-top:0">🏺 Forråd <span class="muted small">– varer du har hjemme, springes over på indkøbslisten</span></h2>
    <div class="rowflex">
      <input id="pantryNew" placeholder="fx pasta, olivenolie, hvidløg …" style="flex:1;min-width:180px">
      <input id="pantryExp" type="date" title="Udløbsdato (valgfri)">
      <button class="btn" id="pantryAdd">Tilføj til forråd</button>
    </div>
    ${pantry.length ? `<ul class="shoplist">${pantry.map(p => `
      <li data-pantry="${p.id}">
        <span class="txt" style="cursor:default">${esc(p.text)}</span>
        ${p.expires ? `<span class="small nowrap ${p.expires < isoDate() ? 'warn' : p.expires <= soon ? '' : 'muted'}"
          style="${p.expires <= soon && p.expires >= isoDate() ? 'color:var(--amber)' : ''}">
          ${p.expires < isoDate() ? '⚠️ udløbet ' : 'udløber '}${fmtDate(p.expires)}</span>` : ''}
        <button class="iconbtn" data-pdel="${p.id}" title="Fjern">✕</button>
      </li>`).join('')}</ul>`
    : '<p class="small muted" style="margin-bottom:0">Forrådet er tomt. Tilføj basisvarer som salt, olie og pasta, så ryger de ikke med på indkøbslisten hver gang.</p>'}
  </div>`;
};

RENDER.shopping_bind = () => {
  $$('[data-tilbudfilter]').forEach(c => c.onclick = () => {
    try { localStorage.setItem('kk_tilbudfilter', c.dataset.tilbudfilter); } catch (e) {}
    S.tilbudAaben = null;
    render();
  });
  $$('[data-tilbud]').forEach(c => c.onclick = e => {
    e.stopPropagation();
    S.tilbudAaben = S.tilbudAaben === c.dataset.tilbud ? null : c.dataset.tilbud;
    render();
  });
  $$('[data-grp]').forEach(c => c.onclick = () => {
    try { localStorage.setItem('kk_shopgroup', c.dataset.grp); } catch (e) {}
    render();
  });
  const tg = $('#shopToggleGrp');
  if (tg) tg.onclick = () => {
    try { localStorage.setItem('kk_shopgrp', shopShowGroup() ? '0' : '1'); } catch (e) {}
    render();
  };

  const add = async () => {
    const el = $('#shopNew');
    const text = el.value.trim();
    if (!text) return;
    await saveItem({
      id: uid(), kind: 'shopItem', text, group: '', section: guessSection(text),
      done: false, createdAt: new Date().toISOString()
    }, true);
    render();
    setTimeout(() => { const n = $('#shopNew'); if (n) n.focus(); }, 30);
  };
  $('#shopAdd').onclick = add;
  $('#shopNew').onkeydown = e => { if (e.key === 'Enter') add(); };

  $$('[data-shop]').forEach(li => {
    const it = K('shopItem').find(x => x.id === li.dataset.shop);
    if (!it) return;
    const toggle = async () => { it.done = !it.done; await saveItem(it, true); render(); };
    li.querySelector('input').onchange = toggle;
    li.querySelector('.txt').onclick = toggle;
  });
  $$('[data-del]').forEach(b => b.onclick = async e => {
    e.stopPropagation();
    const it = K('shopItem').find(x => x.id === b.dataset.del);
    if (it) { it.deleted = true; await saveItem(it, true); render(); }
  });

  $('#shopMerge').onclick = async () => {
    const n = await mergeShoppingItems();
    toast(n ? `${n} varer lagt sammen` : 'Ingen ens varer at lægge sammen');
    render();
  };
  const aiSort = $('#shopAiSort');
  if (aiSort) aiSort.onclick = () => aiSortSections(aiSort);
  const hh = $('#shopHuti');
  if (hh) hh.onclick = () => hutiHentIndkoebModal();
  const ha = $('#shopHa');
  if (ha) ha.onclick = async () => {
    ha.disabled = true;
    ha.textContent = '🏠 Sender …';
    try {
      const r = await api('/api/ha/push-shopping', { body: {} });
      toast(`${r.pushed} varer sendt til Home Assistant` + (r.failed ? ` (${r.failed} fejlede)` : ''));
    } catch (e) { toast(e.message, true); }
    render();
  };
  const td = $('#shopTd');
  if (td) td.onclick = async () => {
    td.disabled = true;
    td.textContent = '✅ Sender …';
    try {
      const r = await api('/api/todoist/push-shopping', { body: {} });
      toast(`${r.pushed} varer sendt til Todoist` + (r.failed ? ` (${r.failed} fejlede)` : ''));
    } catch (e) { toast(e.message, true); }
    render();
  };

  const doda = $('#shopDoda');
  if (doda) doda.onclick = async () => {
    doda.disabled = true;
    doda.textContent = '☑️ Sender …';
    try {
      /* Afdelingen gaettes i browseren (guessSection) - send den med, saa
       * noten i doda siger "Koed & fisk" ligesom listen her. */
      const afdelinger = {};
      for (const i of K('shopItem')) if (!i.done) afdelinger[i.id] = shopSectionOf(i);
      const r = await api('/api/doda/push-shopping', { body: { afdelinger } });
      toast(`${r.pushed} varer sendt til doda` + (r.failed ? ` (${r.failed} fejlede)` : ''));
    } catch (e) { toast(e.message, true); }
    render();
  };

  $('#shopClearDone').onclick = async () => {
    const done = K('shopItem').filter(i => i.done);
    await saveBulk(done.map(i => Object.assign(i, { deleted: true })));
    render();
  };
  $('#shopClearAll').onclick = async () => {
    if (!await confirmBox('Tøm hele indkøbslisten?', 'Tøm')) return;
    await saveBulk(K('shopItem').map(i => Object.assign(i, { deleted: true })));
    render();
  };
  $('#shopPrint').onclick = printShoppingList;

  /* forraad */
  const pAdd = async () => {
    const text = $('#pantryNew').value.trim();
    if (!text) return;
    await saveItem({
      id: uid(), kind: 'pantryItem', text, expires: $('#pantryExp').value || '',
      createdAt: new Date().toISOString()
    }, true);
    render();
    setTimeout(() => { const n = $('#pantryNew'); if (n) n.focus(); }, 30);
  };
  $('#pantryAdd').onclick = pAdd;
  $('#pantryNew').onkeydown = e => { if (e.key === 'Enter') pAdd(); };
  $$('[data-pdel]').forEach(b => b.onclick = async () => {
    const p = K('pantryItem').find(x => x.id === b.dataset.pdel);
    if (p) { p.deleted = true; await saveItem(p, true); render(); }
  });
};

function printShoppingList() {
  const bySection = shopGroupBy() === 'section';
  /* v49: Print foelger tilbudsfilteret - "hvad skal koebes i Kvickly" paa papir */
  const items = K('shopItem').filter(i => !i.done && tilbudVisesVare(i));
  const f = S.tilbudVarer ? tilbudFilter() : '';
  const keyOf = i => bySection ? shopSectionOf(i) : (i.group || 'Andet');
  const sortKey = i => bySection
    ? String(SHOP_SECTIONS.indexOf(shopSectionOf(i))).padStart(2, '0') : (i.group || 'zzz');
  let lastGroup = null, rows = '';
  for (const i of items.slice().sort((a, b) => sortKey(a).localeCompare(sortKey(b), 'da'))) {
    const g = keyOf(i);
    if (g !== lastGroup) { rows += `<h2>${esc(g)}</h2>`; lastGroup = g; }
    const o = f ? tilbudVist(i) : null;
    rows += `<p style="margin:2px 0">☐ ${esc(i.text)}${o ? ` <small>– tilbud: ${esc(o.titel)} ${esc(kr(o.pris))}</small>` : ''}</p>`;
  }
  const overskrift = f === '*' ? 'Indkøbsliste – varer på tilbud' : f ? 'Indkøbsliste – tilbud i ' + f : 'Indkøbsliste';
  printSheet(`${printLogoHtml()}<h1>${esc(overskrift)}</h1>${rows}<p class="pdate">${fmtDate(isoDate())}</p>`, 'Indkoebsliste');
}

/* Afdelingssvaret: {"1": "Kolonial", ...}. Laeses par for par i stedet for som
 * ét JSON-objekt (v48) - saa et klippet svar, en kommentar efter objektet
 * eller et manglende komma ikke smider ALT vaek; varer uden svar roeres ikke.
 * Kun afdelinger fra SHOP_SECTIONS godtages. */
function afdelingsSvar(text) {
  const s = String(text || '').replace(/<think>[\s\S]*?<\/think>/gi, '');
  const map = {};
  for (const m of s.matchAll(/"?(\d{1,3})"?\s*[:=]\s*"([^"\n]{2,40})"/g)) {
    if (SHOP_SECTIONS.includes(m[2].trim())) map[m[1]] = m[2].trim();
  }
  return map;
}

/* v47: AI GENNEMGAAR HELE LISTEN - ikke kun de varer, reglerne ikke kender.
 * Reglerne gaetter forkert paa sammensatte ord (flormelis -> Frost foer v47),
 * og en afdeling, der én gang er gemt paa varen, bliver staaende. Varerne
 * sendes nummereret (ens tekster og AI'ens stavning kan ikke forvirre
 * opslaget), og kun de varer, AI'en flytter, gemmes. */
async function aiSortSections(btn) {
  const varer = K('shopItem').filter(i => !i.done);
  if (!varer.length) return;
  btn.disabled = true;
  btn.textContent = '✨ Gennemgår …';
  try {
    const sys = `Du sorterer dagligvarer i supermarkeds-afdelinger i en dansk butik. Du får en nummereret
liste med varer og den afdeling, varen ligger i nu. Svar KUN med ét JSON-objekt, der mapper HVERT nummer
til præcis én af disse afdelinger: ${JSON.stringify(SHOP_SECTIONS)}.
Tænk på, hvor varen står i butikken: flormelis og majsmel er Kolonial, kyllingebouillon er Krydderier,
frosne ærter er Frost. Ret de varer, der ligger forkert – behold dem, der ligger rigtigt.
Format: {"1": "afdeling", "2": "afdeling", ...}`;
    const flyttet = [];
    let uset = 0;
    /* 40 ad gangen med rigeligt loft (v48): 113 varer i ét hug blev klippet
     * midt i svaret, og saa kunne intet laeses. */
    for (let fra = 0; fra < varer.length; fra += 40) {
      const bid = varer.slice(fra, fra + 40);
      btn.textContent = `✨ Gennemgår ${Math.min(fra + bid.length, varer.length)}/${varer.length} …`;
      const liste = bid.map((it, n) => `${n + 1}. ${it.text} (nu: ${shopSectionOf(it)})`).join('\n');
      const r = await api('/api/ai', {
        body: { system: sys, messages: [{ role: 'user', content: liste }], maxTokens: Math.min(8192, 800 + bid.length * 40), effort: 'low' }
      });
      const map = afdelingsSvar(r.text);
      if (!Object.keys(map).length) {
        console.warn('[sortér med AI] svaret kunne ikke læses:', r.stop, r.text);
        throw new Error((r.stop === 'max_tokens' || r.stop === 'length' ? 'AI-svaret blev skåret af.' : 'AI-svaret kunne ikke læses.') + aiSvarUddrag(r.text));
      }
      bid.forEach((it, n) => {
        const sec = map[String(n + 1)];
        if (!sec) { uset++; return; }
        if (!SHOP_SECTIONS.includes(sec) || sec === shopSectionOf(it)) return;
        flyttet.push({ it, til: sec });
        it.section = sec;
      });
    }
    if (flyttet.length) await saveBulk(flyttet.map(f => f.it));
    const vis = flyttet.slice(0, 3).map(f => `${parseShopText(f.it.text).name || f.it.text} → ${f.til}`).join(', ');
    const tjekket = varer.length - uset;
    toast((flyttet.length
      ? `AI gennemgik ${tjekket} varer og flyttede ${flyttet.length}: ${vis}${flyttet.length > 3 ? ' …' : ''}`
      : `AI gennemgik ${tjekket} varer – de ligger alle rigtigt`)
      + (uset ? ` (${uset} kom ikke med i svaret – tryk igen for at tjekke dem)` : ''));
  } catch (e) {
    toast('Kunne ikke sortere: ' + e.message, true);
  }
  render();
}

/* ---------------- Timere ---------------- */
/* Timerne lever i localStorage (kk_timers), saa de overlever en genindlaesning.
 * {id, label, totalMs, endsAt (epoch-ms), remainMs (ved pause), paused, ringing} */

function loadTimers() {
  try { S.timers = JSON.parse(localStorage.getItem('kk_timers') || '[]'); } catch (e) { S.timers = []; }
  if (!Array.isArray(S.timers)) S.timers = [];
}
function saveTimers() {
  try { localStorage.setItem('kk_timers', JSON.stringify(S.timers)); } catch (e) {}
}

function startTimer(ms, label) {
  S.timers.push({
    id: uid(), label: label || 'Timer', totalMs: ms,
    endsAt: Date.now() + ms, remainMs: null, paused: false, ringing: false
  });
  saveTimers();
  if ('Notification' in window && Notification.permission === 'default') {
    Notification.requestPermission().catch(() => {});
  }
  if (S.view === 'timers') render(); else renderNav();
  refreshCookTimers();
}
function timerRemainMs(t) {
  return t.paused ? t.remainMs : Math.max(0, t.endsAt - Date.now());
}
function fmtTimer(ms) {
  const s = Math.ceil(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(sec).padStart(2, '0');
}

/* ---- alarmlyd (WebAudio, ingen filer) ---- */
let audioCtx = null;
function beep() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    const now = audioCtx.currentTime;
    for (let i = 0; i < 3; i++) {
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = 'sine';
      o.frequency.value = 880;
      g.gain.setValueAtTime(0.0001, now + i * 0.25);
      g.gain.exponentialRampToValueAtTime(0.3, now + i * 0.25 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.25 + 0.2);
      o.connect(g).connect(audioCtx.destination);
      o.start(now + i * 0.25);
      o.stop(now + i * 0.25 + 0.22);
    }
  } catch (e) {}
}

let timerEngineStarted = false;
function startTimerEngine() {
  if (timerEngineStarted) return;
  timerEngineStarted = true;
  setInterval(() => {
    let changed = false, anyRinging = false;
    for (const t of S.timers) {
      if (!t.paused && !t.ringing && Date.now() >= t.endsAt) {
        t.ringing = true;
        changed = true;
        toast('⏰ ' + t.label + ' er færdig!');
        if ('Notification' in window && Notification.permission === 'granted') {
          try { new Notification('⏰ ' + t.label, { body: 'Timeren er færdig' }); } catch (e) {}
        }
      }
      if (t.ringing) anyRinging = true;
    }
    if (anyRinging && Math.floor(Date.now() / 1000) % 2 === 0) beep();
    if (changed) {
      saveTimers();
      if (S.view === 'timers' || S.view === 'dash') render(); else renderNav();
      refreshCookTimers();
    }
    /* opdater viste tider uden fuld gen-rendering */
    $$('[data-timerid]').forEach(card => {
      const t = S.timers.find(x => x.id === card.dataset.timerid);
      if (!t) return;
      const rem = timerRemainMs(t);
      const timeEl = card.querySelector('.ttime');
      if (timeEl) timeEl.textContent = t.ringing ? '0:00' : fmtTimer(rem);
      const bar = card.querySelector('.timerbar > div');
      if (bar) bar.style.width = (t.ringing ? 100 : Math.min(100, 100 - rem / t.totalMs * 100)) + '%';
    });
  }, 500);
}

RENDER.timers = () => {
  const presets = app().timerPresets || DEFAULT_APP.timerPresets;
  return pageHead('Timere', 'Køkkentimere – de kører videre, selv om du skifter side',
      `<button class="btn" id="wakePageBtn">📱 Hold skærmen tændt</button>`) + `
  <div class="panelbox">
    <div class="rowflex">
      ${presets.map(m => `<button class="btn" data-preset="${m}">${fmtMin(m)}</button>`).join('')}
      <span style="flex:1"></span>
      <input id="tmMin" type="number" min="1" placeholder="min" style="width:80px">
      <input id="tmLabel" placeholder="navn (fx pasta)" style="width:160px">
      <button class="btn primary" id="tmStart">▶ Start</button>
    </div>
  </div>
  ${S.timers.length ? `<div class="timergrid">
    ${S.timers.map(t => {
      const rem = timerRemainMs(t);
      return `<div class="timercard${t.ringing ? ' ringing' : ''}" data-timerid="${t.id}">
        <div class="tlabel">${esc(t.label)}</div>
        <div class="ttime">${t.ringing ? '0:00' : fmtTimer(rem)}</div>
        <div class="timerbar"><div style="width:${t.ringing ? 100 : Math.min(100, 100 - rem / t.totalMs * 100)}%"></div></div>
        <div class="tactions">
          ${t.ringing
            ? `<button class="btn primary" data-tstop="${t.id}">✓ OK</button>`
            : `<button class="btn small" data-tpause="${t.id}">${t.paused ? '▶' : '⏸'}</button>
               <button class="btn small" data-tplus="${t.id}">+1 min</button>
               <button class="btn small danger" data-tstop="${t.id}">✕</button>`}
        </div>
      </div>`;
    }).join('')}
  </div>` : '<p class="muted" style="margin-top:24px">Ingen aktive timere. Start én med knapperne ovenfor – eller klik på et minuttal inde i en opskrift.</p>'}
  <p class="small muted">💡 Slå "Hold skærmen tændt" til, mens du laver mad, så skærmen ikke låser (kræver https).</p>`;
};
RENDER.timers_bind = () => {
  $('#wakePageBtn').onclick = () => setWakeLock(!S.wakeOn);
  updateWakeBtn();
  $$('[data-preset]').forEach(b => b.onclick = () => { startTimer(+b.dataset.preset * 60000, fmtMin(+b.dataset.preset)); });
  const start = () => {
    const min = num($('#tmMin').value);
    if (!min || min <= 0) return toast('Angiv antal minutter', true);
    startTimer(min * 60000, $('#tmLabel').value.trim() || fmtMin(min));
  };
  $('#tmStart').onclick = start;
  $('#tmMin').onkeydown = e => { if (e.key === 'Enter') start(); };
  $('#tmLabel').onkeydown = e => { if (e.key === 'Enter') start(); };

  $$('[data-tstop]').forEach(b => b.onclick = () => {
    S.timers = S.timers.filter(t => t.id !== b.dataset.tstop);
    saveTimers();
    render();
  });
  $$('[data-tpause]').forEach(b => b.onclick = () => {
    const t = S.timers.find(x => x.id === b.dataset.tpause);
    if (!t) return;
    if (t.paused) { t.endsAt = Date.now() + t.remainMs; t.remainMs = null; t.paused = false; }
    else { t.remainMs = timerRemainMs(t); t.paused = true; }
    saveTimers();
    render();
  });
  $$('[data-tplus]').forEach(b => b.onclick = () => {
    const t = S.timers.find(x => x.id === b.dataset.tplus);
    if (!t) return;
    if (t.paused) t.remainMs += 60000; else t.endsAt += 60000;
    t.totalMs += 60000;
    saveTimers();
    render();
  });
};

function newTimerModal(label) {
  const presets = app().timerPresets || DEFAULT_APP.timerPresets;
  openModal(`<h2>⏱️ Ny timer</h2>
    <div class="rowflex">${presets.map(m => `<button class="btn" data-nt="${m}">${fmtMin(m)}</button>`).join('')}</div>
    <div class="rowflex" style="margin-top:12px">
      <input id="ntMin" type="number" min="1" placeholder="minutter" style="width:110px">
      <input id="ntLabel" placeholder="navn" value="${esc(label || '')}" style="flex:1">
      <button class="btn primary" id="ntStart">▶ Start</button>
    </div>
    <div class="actions"><button class="btn" id="ntCancel">Luk</button></div>`, m => {
    m.querySelector('#ntCancel').onclick = closeModal;
    m.querySelectorAll('[data-nt]').forEach(b => b.onclick = () => {
      startTimer(+b.dataset.nt * 60000, label || fmtMin(+b.dataset.nt));
      closeModal();
      toast('Timer startet');
    });
    const start = () => {
      const min = num(m.querySelector('#ntMin').value);
      if (!min || min <= 0) return toast('Angiv antal minutter', true);
      startTimer(min * 60000, m.querySelector('#ntLabel').value.trim() || fmtMin(min));
      closeModal();
      toast('Timer startet');
    };
    m.querySelector('#ntStart').onclick = start;
    m.querySelector('#ntMin').onkeydown = e => { if (e.key === 'Enter') start(); };
    m.querySelector('#ntMin').focus();
  });
}

/* ---------------- AI-assistent (panel i hoejre side) ----------------
 *
 * v41: assistenten bor ikke laengere paa sin egen side, men i et panel, der
 * aabnes fra ✨-knappen i toppen af HVER side (samme moenster som qlk og sagu).
 * Serveren (/api/ai/assistent) giver modellen MCP-serverens laese-vaerktoejer,
 * saa den kan soege i hele biblioteket, laese opskrifterne fuldt ud og linke
 * til dem som [Titel](/opskrift/<id>). Samtalen bor kun i hukommelsen (S.chat).
 */

const AI_GENVEJ = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? '⌘⌥A' : 'Ctrl+Alt+A';
const AI_HINTS = ['Hvad kan jeg lave med kylling og ris?',
  'Foreslå en hurtig hverdagsret fra mine opskrifter',
  'Hvilke af mine opskrifter er vegetariske?',
  'Hvad står der på madplanen i denne uge?',
  'Læg noget med kylling på madplanen i morgen, og sæt ingredienserne på indkøbslisten'];

function aiKnapHtml() {
  return `<button class="btn ai-knap" id="aiBtn" type="button" aria-label="Spørg assistenten"
    title="Spørg assistenten (${AI_GENVEJ})"><span class="ai-gnist">✨</span><span>Spørg</span></button>`;
}

/* Kaldes af render(): knappen staar fast i oeverste hoejre hjoerne af HVER
 * side (absolut i <main>), saa ingen RENDER-funktion skal huske den, og den
 * ikke drukner i en side med mange handlingsknapper (opskriften). */
function indsaetAiKnap() {
  const host = $('#app');
  if (!host || host.querySelector('#aiBtn')) return;
  host.insertAdjacentHTML('beforeend', aiKnapHtml());
  host.querySelector('#aiBtn').onclick = () => visAi(aiPanel().hidden);
}

function aiPanel() {
  let p = $('#aiPanel');
  if (p) return p;
  document.body.insertAdjacentHTML('beforeend', `<aside class="ai-panel" id="aiPanel" role="dialog" aria-labelledby="aiTitel" hidden>
    <div class="ai-hoved">
      <h2 id="aiTitel">✨ Køkkenassistent</h2>
      <button class="iconbtn" id="aiHist" type="button" title="Tidligere samtaler" aria-label="Tidligere samtaler">🕘</button>
      <button class="iconbtn" id="aiNy" type="button" title="Ny samtale" aria-label="Ny samtale">＋</button>
      <button class="iconbtn" id="aiLuk" type="button" title="Luk (Esc)" aria-label="Luk">✕</button>
    </div>
    <div class="ai-log" id="aiLog" aria-live="polite"></div>
    <form class="ai-form" id="aiForm">
      <textarea id="aiInput" rows="2" placeholder="Spørg om dine opskrifter… (Enter sender)"></textarea>
      <button class="btn primary" type="submit" id="aiSend">Send</button>
    </form>
  </aside>`);
  p = $('#aiPanel');
  p.querySelector('#aiLuk').onclick = () => visAi(false);
  p.querySelector('#aiNy').onclick = () => {
    if (S.chatBusy) return;
    S.chat = []; S.chatId = null; S.chatHistorik = null;
    tegnAi(); p.querySelector('#aiInput').focus();
  };
  p.querySelector('#aiHist').onclick = () => (S.chatHistorik ? (S.chatHistorik = null, tegnAi()) : visHistorik());
  const felt = p.querySelector('#aiInput');
  felt.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); p.querySelector('#aiForm').requestSubmit(); }
    if (e.key === 'Escape') { e.preventDefault(); visAi(false); }
  });
  p.querySelector('#aiForm').addEventListener('submit', e => {
    e.preventDefault();
    const v = felt.value.trim();
    if (v && !S.chatBusy) { felt.value = ''; sendChat(v); }
  });
  /* Ét klik-lyt for hele loggen - den tegnes om ved hvert svar. */
  p.addEventListener('click', async e => {
    const a = e.target.closest('a[data-ai-opskrift]');
    if (a) {
      e.preventDefault();
      if (!recipeById(a.dataset.aiOpskrift)) { toast('Opskriften findes ikke længere', true); return; }
      if (window.innerWidth < 1200) visAi(false);
      goto('recipeDetail', a.dataset.aiOpskrift);
      return;
    }
    const aabn = e.target.closest('[data-samtale]');
    if (aabn) { aabnSamtale(aabn.dataset.samtale); return; }
    const slet = e.target.closest('[data-slet-samtale]');
    if (slet) { sletSamtale(slet.dataset.sletSamtale); return; }
    if (e.target.closest('#aiTilbage')) { S.chatHistorik = null; tegnAi(); return; }
    const h = e.target.closest('[data-hint]');
    if (h) { sendChat(h.dataset.hint); return; }
    if (e.target.closest('#aiToSettings')) { visAi(false); goto('settings'); visSettingsFane('integrationer'); return; }
    const b = e.target.closest('[data-saverec]');
    if (b) {
      b.disabled = true;
      b.textContent = 'Læser opskriften …';
      try {
        const rec = await aiExtractRecipe(S.chat[+b.dataset.saverec].content, '', '');
        recipeModal(null, Object.assign(rec, { url: '' }));
      } catch (err) { toast(err.message, true); b.disabled = false; b.textContent = '💾 Gem som opskrift'; }
    }
  });
  return p;
}

function visAi(vis) {
  const p = aiPanel();
  /* Lukkes panelet, maa fokus ikke blive i det skjulte felt. */
  if (!vis && p.contains(document.activeElement)) document.activeElement.blur();
  p.hidden = !vis;
  document.body.classList.toggle('ai-aaben', vis);
  if (vis) {
    tegnAi();
    const f = p.querySelector('#aiInput'); if (f && !S.chatBusy) f.focus();
    if (!S.chatHentet) hentSenesteSamtale();
  }
}

/* ---------------- samtalerne gemmes paa serveren (v45) ----------------
 * En genindlaesning maa ikke slette det, man har skrevet. Samtalen gemmes
 * efter hvert spoergsmaal OG hvert svar (pr. bruger, tabellen ai_samtaler),
 * og panelet aabner med den seneste igen. 🕘 viser de tidligere. */
async function hentSenesteSamtale() {
  S.chatHentet = true;
  if (S.chat.length || S.chatBusy) return;      // man er allerede i gang
  try {
    const r = await api('/api/ai/samtaler');
    const seneste = (r.samtaler || [])[0];
    if (seneste && !S.chat.length && !S.chatBusy) await aabnSamtale(seneste.id, true);
  } catch (e) { /* ingen historik - en tom samtale virker fint */ }
}

async function gemSamtale() {
  if (!S.chat.length) return;
  if (!S.chatId) S.chatId = uid();
  try {
    await api('/api/ai/samtaler/' + S.chatId, { method: 'PUT', body: { beskeder: S.chat } });
  } catch (e) { toast('Samtalen blev ikke gemt: ' + e.message, true); }
}

async function aabnSamtale(id, stille) {
  if (S.chatBusy) return;
  try {
    const r = await api('/api/ai/samtaler/' + encodeURIComponent(id));
    S.chat = r.beskeder || [];
    S.chatId = r.id;
    S.chatHistorik = null;
    tegnAi();
  } catch (e) { if (!stille) toast(e.message, true); }
}

async function visHistorik() {
  S.chatHistorik = [];
  S.chatHistorikHenter = true;
  tegnAi();
  try { S.chatHistorik = (await api('/api/ai/samtaler')).samtaler || []; }
  catch (e) { S.chatHistorik = null; toast(e.message, true); }
  S.chatHistorikHenter = false;
  tegnAi();
}

async function sletSamtale(id) {
  if (!await confirmBox('Slet samtalen?', 'Slet')) return;
  try { await api('/api/ai/samtaler/' + encodeURIComponent(id), { method: 'DELETE', body: {} }); }
  catch (e) { return toast(e.message, true); }
  if (S.chatId === id) { S.chat = []; S.chatId = null; }
  if (S.chatHistorik) S.chatHistorik = S.chatHistorik.filter(x => x.id !== id);
  tegnAi();
}

/* "i dag 14:05", "i går 09:30", ellers datoen. */
function samtaleTid(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return '';
  const kl = d.toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' });
  const dage = Math.round((new Date(isoDate()) - new Date(isoDate(d))) / 864e5);
  return dage === 0 ? 'i dag ' + kl : dage === 1 ? 'i går ' + kl : fmtDate(iso);
}

function historikHtml() {
  if (!S.chatHistorik.length) return `<p class="muted">${S.chatHistorikHenter ? 'Henter …' : 'Ingen tidligere samtaler endnu.'}</p>
    <button class="btn small" id="aiTilbage" type="button">← Tilbage</button>`;
  return `<div class="ai-histhoved"><strong>Tidligere samtaler</strong>
      <button class="btn small" id="aiTilbage" type="button">← Tilbage</button></div>
    <ul class="ai-historik">${S.chatHistorik.map(x => `<li class="${x.id === S.chatId ? 'on' : ''}">
      <button type="button" class="ai-histlink" data-samtale="${esc(x.id)}">
        <span class="ai-histtitel">${esc(x.titel)}</span><span class="small muted">${esc(samtaleTid(x.opdateret))}</span></button>
      <button type="button" class="iconbtn" data-slet-samtale="${esc(x.id)}" title="Slet samtalen" aria-label="Slet samtalen">🗑</button>
    </li>`).join('')}</ul>`;
}

/* Modellens tekst: escapet, saa lidt markdown. Links til /opskrift/<id> bliver
 * interne (goto), andre http(s)-links aabner i en ny fane. */
function aiTekst(s) {
  let h = esc(s);
  h = h.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  h = h.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  h = h.replace(/\[([^\]\n]+)\]\(\/opskrift\/([0-9a-zA-Z-]{6,64})\)/g,
    '<a href="/opskrift/$2" data-ai-opskrift="$2" class="ai-opskrift">$1</a>');
  h = h.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  h = h.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>');
  h = h.replace(/^#{1,4} (.+)$/gm, '<strong>$1</strong>');
  h = aiLister(h);
  return h.trim().replace(/\n{2,}/g, '<br><br>').replace(/\n/g, '<br>').replace(/<br>(<[uo]l[ >])|(<\/[uo]l>)<br>/g, '$1$2');
}

/* Lister i modellens tekst (v54): punkter (- * •) og numre (1. 2)) - ogsaa
 * INDRYKKEDE underpunkter. Foer blev kun punkter helt ude i venstre kant til
 * en liste, saa "  - Placering: …" under en vin stod som tekst med bindestreg.
 * Hver blok af listelinjer bliver én (evt. indlejret) liste paa én linje, saa
 * linjeskiftene ikke bliver til <br> inde i den. */
const AI_LISTELINJE = /^( *)([-*•]|(\d{1,3})[.)]) +(.*)$/;
function aiLister(h) {
  const linjer = h.split('\n'), ud = [];
  for (let i = 0; i < linjer.length;) {
    if (!AI_LISTELINJE.test(linjer[i])) { ud.push(linjer[i++]); continue; }
    const blok = [];
    for (; i < linjer.length && AI_LISTELINJE.test(linjer[i]); i++) {
      const m = linjer[i].match(AI_LISTELINJE);
      blok.push({ ind: m[1].length, nr: m[3] ? +m[3] : 0, tekst: m[4] });
    }
    ud.push(aiListeHtml(blok));
  }
  return ud.join('\n');
}
function aiListeHtml(blok) {
  let html = '';
  const stak = [];                               // aabne lister: { ind, tag }
  for (const p of blok) {
    const tag = p.nr ? 'ol' : 'ul';
    while (stak.length && p.ind < stak[stak.length - 1].ind) html += '</li></' + stak.pop().tag + '>';
    /* samme niveau, anden slags liste (1. -> -): luk den gamle */
    if (stak.length && p.ind === stak[stak.length - 1].ind && stak[stak.length - 1].tag !== tag) html += '</li></' + stak.pop().tag + '>';
    const top = stak[stak.length - 1];
    if (!top || p.ind > top.ind) {
      /* "2." efter en tom linje skal hedde 2, ikke starte forfra paa 1 */
      html += p.nr > 1 ? `<ol start="${p.nr}">` : `<${tag}>`;
      stak.push({ ind: p.ind, tag });
    } else html += '</li>';
    html += '<li>' + p.tekst;
  }
  while (stak.length) html += '</li></' + stak.pop().tag + '>';
  return html;
}

const AI_VAERKTOEJ_NAVN = {
  search_recipes: 'Søgte i opskrifterne', get_recipe: 'Læste opskriften',
  what_can_i_cook: 'Søgte efter råvarer', get_meal_plan: 'Læste madplanen',
  get_shopping_list: 'Læste indkøbslisten',
  add_to_meal_plan: 'Lagde på madplanen', add_to_shopping_list: 'Føjede til indkøbslisten',
  get_offers: 'Kiggede på tilbud', recipes_on_offer: 'Fandt opskrifter på tilbud',
  get_wine_cellar: 'Kiggede i vinkælderen', set_wine_for_meal: 'Satte vin til retten'
};
const AI_SKRIVER = new Set(['add_to_meal_plan', 'add_to_shopping_list']);
function aiKaldHtml(k) {
  const x = k.input || {};
  const r = x.id || x.recipe_id ? recipeById(x.id || x.recipe_id) : null;
  const del = [x.date ? fmtDate(x.date) : '',
    r ? r.title : x.query || x.text || (Array.isArray(x.ingredients) ? x.ingredients.join(', ') : '')
      || (Array.isArray(x.items) ? x.items.join(', ') : '')
      || (x.from && x.to ? x.from + ' – ' + x.to : '') || x.category || ''].filter(Boolean).join(' · ');
  const skriver = AI_SKRIVER.has(k.name);
  const ikon = k.error ? '⚠️' : skriver ? '✅' : '🔎';
  return `<div class="ai-trin${skriver && !k.error ? ' skrev' : ''}${k.error ? ' daarlig' : ''}">${ikon} ${esc(AI_VAERKTOEJ_NAVN[k.name] || k.name)}${
    k.error ? ' – mislykkedes' : ''}${del ? ` <span class="muted">· ${esc(del)}</span>` : ''}</div>`;
}

/* Assistenten har lagt noget ind paa serveren: hent de datatyper igen, saa
 * madplanen, indkoebslisten og menuens taeller viser det med det samme.
 * render() scroller ikke, saa man bliver staaende, hvor man er. */
async function aiHentIgen(kinds) {
  for (const kind of kinds || []) {
    try {
      const svar = await api('/api/items?kind=' + encodeURIComponent(kind));
      S.items = S.items.filter(x => x.kind !== kind).concat(svar.items || []);
    } catch (e) { toast('Kunne ikke hente ' + kind + ' igen: ' + e.message, true); }
  }
  reindex();
  render();
}

function tegnAi() {
  const p = $('#aiPanel');
  if (!p || p.hidden) return;
  const log = p.querySelector('#aiLog');
  const form = p.querySelector('#aiForm');
  if (!S.settings.aiKeySet) {
    form.hidden = true;
    log.innerHTML = `<div class="ai-tom">
      <p><strong>Assistenten er ikke sat op endnu</strong></p>
      <p class="muted">Tilføj en Claude API-nøgle – eller din egen lokale AI-server (LM Studio/Ollama) –
      under Indstillinger, så kan assistenten søge i dine opskrifter, foreslå retter og hjælpe med madplanen.</p>
      <button class="btn" id="aiToSettings" type="button">⚙️ Gå til Indstillinger</button></div>`;
    return;
  }
  form.hidden = false;
  if (S.chatHistorik) {
    log.innerHTML = historikHtml();
    log.scrollTop = 0;
    return;
  }
  const linjer = S.chat.map((m, i) => {
    if (m.role === 'user') return `<div class="msg user">${esc(m.content)}</div>`;
    const trin = (m.tools || []).map(aiKaldHtml).join('');
    const gem = /ingredienser/i.test(m.content) && /fremgangsmåde/i.test(m.content)
      ? `<div class="msgact"><button class="btn small" type="button" data-saverec="${i}">💾 Gem som opskrift</button></div>` : '';
    return trin + `<div class="msg ai${m.fejl ? ' fejl' : ''}">${aiTekst(m.content)}${gem}</div>`;
  });
  if (!S.chat.length) {
    linjer.push(`<div class="ai-tom"><p>Hej! Jeg er din køkkenassistent 👨‍🍳 Jeg kan søge i og læse alle dine
      ${K('recipe').length} opskrifter, din madplan og indkøbsliste, sende dig direkte links –
      og lægge retter på madplanen og varer på indkøbslisten.</p>
      <div class="chathints">${AI_HINTS.map(h => `<span class="chip chipbtn" data-hint="${esc(h)}">${esc(h)}</span>`).join('')}</div></div>`);
  }
  if (S.chatBusy) linjer.push('<div class="msg ai thinking">Slår op og tænker …</div>');
  log.innerHTML = linjer.join('');
  log.scrollTop = log.scrollHeight;
  p.querySelector('#aiSend').disabled = !!S.chatBusy;
}

/* Det brugeren ser lige nu - saa "denne opskrift" giver mening for modellen. */
function aiKontekst() {
  let side = (VIEWS.find(v => v.id === S.view) || {}).label || '';
  if (S.view === 'recipeDetail') {
    const r = recipeById(S.viewArg);
    if (r) side = `opskriften "${r.title}" (id ${r.id})`;
  }
  return { idag: isoDate(), ugedag: WEEKDAYS_DA[(new Date().getDay() + 6) % 7], side };
}

async function sendChat(text) {
  if (S.chatBusy) return;
  S.chat.push({ role: 'user', content: text });
  S.chatBusy = true;
  S.chatHistorik = null;
  tegnAi();
  gemSamtale();                 // spoergsmaalet overlever en genindlaesning, mens der svares
  try {
    const r = await api('/api/ai/assistent', {
      body: {
        messages: S.chat.filter(m => !m.fejl).map(m => ({ role: m.role, content: m.content })),
        kontekst: aiKontekst()
      }
    });
    S.chat.push({ role: 'assistant', content: r.text || '(tomt svar)', tools: r.tools || [] });
    if (r.aendret && r.aendret.length) await aiHentIgen(r.aendret);
  } catch (e) {
    S.chat.push({ role: 'assistant', content: '⚠️ ' + e.message, fejl: true });
  }
  S.chatBusy = false;
  tegnAi();
  gemSamtale();
}

/* ⌘⌥A / Ctrl+Alt+A aabner og lukker panelet - samme genvej som i qlk og sagu.
 * e.code, ikke e.key: Alt+A giver "å" paa et dansk Mac-tastatur. */
document.addEventListener('keydown', e => {
  if (!S.me || e.code !== 'KeyA' || !e.altKey || e.shiftKey) return;
  const mac = AI_GENVEJ === '⌘⌥A';
  if (mac ? !(e.metaKey && !e.ctrlKey) : !(e.ctrlKey && !e.metaKey)) return;
  e.preventDefault();
  visAi(aiPanel().hidden);
});

/* /assistent (gamle bogmaerker, menupunktet, kommandopaletten) aabner panellet
 * oven paa overblikket - siden findes ikke laengere. */
RENDER.assistant = () => {
  S.view = 'dash';
  setTimeout(() => visAi(true), 0);
  return RENDER.dash();
};

/* ---------------- Indstillinger ---------------- */
/* Fanerne (RUNE-ERFARINGER 9f): siden var vokset til ti afsnit i én stribe,
 * og man rullede forbi fire integrationer for at naa sin egen konto.
 *
 * ALT tegnes, ét vises. Fanerne skjuler med `hidden` - de udelader intet fra
 * dokumentet. Grunden er BINDINGERNE: settings_bind() binder knap fyrre
 * elementer op paa deres id. Tegnede vi kun den aabne fane, fandtes de
 * fleste ikke, og hver binding skulle laves om til noget, der koerer igen
 * ved hvert faneskift - den slags omskrivning taber en knap UDEN at noget
 * fejler.
 *
 * Gem-knapperne: hvert afsnit har sin egen, og den laeser kun sine egne
 * felter. Der er ingen samlet knap, der skal naa ind i en lukket fane.
 *
 * Tredje felt = kun for administratorer. */
const SETTINGS_FANER = [
  ['app', 'App'],
  ['integrationer', 'Integrationer'],
  ['data', 'Data'],
  ['konto', 'Konto'],
  ['brugere', 'Brugere', true]
];

RENDER.settings = () => {
  const A = app();
  return pageHead('Indstillinger', 'App, integrationer, backup, konto og brugere') + `

  <div class="faner" role="tablist">
    ${SETTINGS_FANER.filter(([, , admin]) => !admin || S.me.isAdmin)
      .map(([id, navn]) => `<button class="fanebtn" role="tab" data-fane="${id}">${navn}</button>`).join('')}
  </div>

  <div class="fane" data-fane="app">
  <div class="panelbox">
    <h2 style="margin-top:0">App</h2>
    <div class="formgrid">
      <label class="fld"><span>Appens navn</span><input id="setTitle" value="${esc(A.appTitle)}"></label>
      <label class="fld"><span>Standard-portioner</span><input id="setServ" type="number" min="1" value="${A.defaultServings}"></label>
      <label class="fld"><span>Timer-forvalg (minutter, komma-adskilt)</span>
        <input id="setPresets" value="${esc((A.timerPresets || []).join(', '))}"></label>
    </div>
    <label class="fld"><span>Kategorier (én pr. linje)</span>
      <textarea id="setCats" rows="5">${esc((A.categories || []).join('\n'))}</textarea></label>
    <div class="rowflex" style="margin-top:10px">
      <button class="btn small" id="logoPick">${S.settings.logo ? 'Skift logo…' : 'Upload logo…'}</button>
      ${S.settings.logo ? '<button class="btn small danger" id="logoDel">Fjern logo</button>' : ''}
      <input id="logoFile" type="file" accept="image/*" hidden>
      <span style="flex:1"></span>
      <button class="btn primary" id="setSave">Gem indstillinger</button>
    </div>
  </div>
  </div>

  <div class="fane" data-fane="integrationer">
  <div class="panelbox">
    <h2 style="margin-top:0">✨ AI-assistent</h2>
    <p class="small muted">Nøgle og adresse gemmes kun på serveren og sendes aldrig til browseren.
      Status: ${S.settings.aiKeySet
        ? (S.settings.aiProvider === 'openai'
            ? '<span class="good">egen server ✓</span> <span class="muted">(' + esc(S.settings.aiUrl) + ')</span>'
            : '<span class="good">Claude-nøgle er sat ✓</span>')
        : '<span class="warn">ikke sat op</span>'}</p>
    <label class="fld" style="max-width:420px"><span>Udbyder</span>
      <select id="aiProv">
        <option value="claude"${S.settings.aiProvider !== 'openai' ? ' selected' : ''}>Claude API (Anthropic)</option>
        <option value="openai"${S.settings.aiProvider === 'openai' ? ' selected' : ''}>Egen server – OpenAI-kompatibel (LM Studio, Ollama …)</option>
      </select></label>
    <div id="aiClaudeFields" ${S.settings.aiProvider === 'openai' ? 'hidden' : ''}>
      <p class="small muted" style="margin:10px 0 0">Opret en API-nøgle på
        <a href="https://console.anthropic.com" target="_blank" rel="noopener">console.anthropic.com</a>.</p>
      <div class="formgrid" style="grid-template-columns:2fr 1fr">
        <label class="fld"><span>API-nøgle ${S.settings.aiKeySet && S.settings.aiProvider !== 'openai' ? '(udfyld kun for at skifte)' : ''}</span>
          <input id="aiKey" type="password" placeholder="sk-ant-…" autocomplete="off"></label>
        <label class="fld"><span>Model (tom = standard)</span>
          <input id="aiModel" placeholder="claude-sonnet-5" value="${esc(S.settings.aiModel || '')}"></label>
      </div>
    </div>
    <div id="aiLocalFields" ${S.settings.aiProvider === 'openai' ? '' : 'hidden'}>
      <p class="small muted" style="margin:10px 0 0">Peg på en OpenAI-kompatibel server på dit netværk –
        fx LM Studio (<b>Developer → Start server</b>) eller Ollama. Alt kører så lokalt og gratis.</p>
      <div class="formgrid" style="grid-template-columns:2fr 1fr">
        <label class="fld"><span>Serverens adresse (inkl. /v1)</span>
          <input id="aiUrl" placeholder="http://din-server:1234/v1" value="${esc(S.settings.aiUrl || '')}"></label>
        <label class="fld"><span>Model (tom = første på serveren)</span>
          <input id="aiModelLocal" placeholder="fx qwen/qwen3-27b" value="${esc(S.settings.aiModel || '')}"></label>
      </div>
    </div>
    <div class="rowflex" style="margin-top:10px">
      <button class="btn primary" id="aiSave">Gem AI</button>
      ${S.settings.aiKeySet && S.settings.aiProvider !== 'openai' ? '<button class="btn small danger" id="aiClearKey">Fjern nøglen</button>' : ''}
    </div>
  </div>

  <div class="panelbox" id="tilbudBox">
    <h2 style="margin-top:0">🏷️ Tilbud fra eTilbudsavis</h2>
    <p class="small muted">Vælg de butikker, du handler i, så kan AI-assistenten se ugens tilbud og lægge
      en madplan ud fra dem – fx <i>»lav en madplan for næste uge ud fra tilbuddene«</i>. Tilbuddene hentes fra
      eTilbudsavis' åbne data. Det er en uofficiel tjeneste, som kan ændre sig uden varsel; resten af Kokkeri
      påvirkes ikke, hvis den holder op med at svare.</p>
    <div class="formgrid" style="grid-template-columns:1fr 1fr">
      <label class="fld"><span>Postnummer <span id="tbBy" class="muted">${esc(S.settings.tilbud && S.settings.tilbud.by || '')}</span></span>
        <input id="tbPostnr" inputmode="numeric" maxlength="4" placeholder="fx 8000" value="${esc(S.settings.tilbud && S.settings.tilbud.postnr || '')}"></label>
      <label class="fld"><span>Afstand til butikkerne</span>
        <select id="tbRadius">${[5, 10, 20, 50].map(k => `<option value="${k}"${(S.settings.tilbud && S.settings.tilbud.radiusKm || 20) === k ? ' selected' : ''}>${k} km</option>`).join('')}</select></label>
    </div>
    <p class="small" style="margin:12px 0 6px"><b>Hvor handler du?</b> <span class="muted" id="tbAntal"></span></p>
    <div class="chathints" id="tbButikker"><span class="small muted">Henter butikkerne …</span></div>
    <label class="fld" style="max-width:420px"><span>Tilføj en anden butik</span>
      <input id="tbAndet" list="tbAlle" placeholder="Skriv navnet …" autocomplete="off"><datalist id="tbAlle"></datalist></label>
    <div class="rowflex" style="margin-top:10px">
      <button class="btn primary" id="tbSave">Gem tilbud</button>
      <button class="btn small" id="tbTest">Prøv: hvad er på tilbud med kylling?</button>
      <span class="small muted" id="tbTestSvar"></span>
    </div>
  </div>

  <div class="panelbox">
    <h2 style="margin-top:0">🏠 Home Assistant</h2>
    <p class="small muted">Send indkøbslisten til en todo-liste i Home Assistant med ét klik fra
      Indkøbsliste-siden. Opret en langtids-token under din HA-profil (Sikkerhed → Long-lived access tokens)
      og en todo-liste (Indstillinger → Enheder → Hjælpere → Indkøbsliste).
      Status: ${S.settings.haSet ? '<span class="good">forbundet ✓</span>' : '<span class="warn">ikke sat op</span>'}</p>
    <div class="formgrid">
      <label class="fld"><span>HA-adresse (fx http://homeassistant.local:8123)</span>
        <input id="haUrl" value="${esc(S.settings.haUrl || '')}" placeholder="http://…"></label>
      <label class="fld"><span>Token ${S.settings.haSet ? '(udfyld kun for at skifte)' : ''}</span>
        <input id="haToken" type="password" autocomplete="off"></label>
      <label class="fld"><span>Todo-enhed (fx todo.indkobsliste)</span>
        <input id="haEntity" value="${esc(S.settings.haEntity || '')}" placeholder="todo.…"></label>
    </div>
    <div class="rowflex">
      <button class="btn primary" id="haSave">Gem Home Assistant</button>
      ${S.settings.haSet ? '<button class="btn small danger" id="haClear">Fjern forbindelsen</button>' : ''}
    </div>
  </div>

  <div class="panelbox">
    <h2 style="margin-top:0">✅ Todoist</h2>
    <p class="small muted">Send indkøbslisten til Todoist med ét klik fra Indkøbsliste-siden.
      Hent dit API-token i Todoist under Indstillinger → Integrationer → Udvikler.
      Butiksafdeling og opskrift følger med som note på opgaven.
      Status: ${S.settings.todoistSet ? '<span class="good">forbundet ✓</span>' : '<span class="warn">ikke sat op</span>'}</p>
    <div class="formgrid">
      <label class="fld"><span>API-token ${S.settings.todoistSet ? '(udfyld kun for at skifte)' : ''}</span>
        <input id="tdToken" type="password" autocomplete="off" placeholder="fx 0123456789abcdef…"></label>
      <label class="fld"><span>Projekt</span>
        <span class="rowflex">
          <select id="tdProject" style="flex:1"><option value="${esc(S.settings.todoistProject || '')}">${S.settings.todoistProject ? 'Gemt projekt (hent listen for at skifte)' : 'Indbakke (standard)'}</option></select>
          <button class="btn small" id="tdLoad" ${S.settings.todoistSet ? '' : 'disabled'}>Hent</button>
        </span></label>
    </div>
    <div class="rowflex">
      <button class="btn primary" id="tdSave">Gem Todoist</button>
      ${S.settings.todoistSet ? '<button class="btn small danger" id="tdClear">Fjern forbindelsen</button>' : ''}
    </div>
  </div>

  <div class="panelbox">
    <h2 style="margin-top:0">☑️ doda</h2>
    <p class="small muted">Send indkøbslisten til doda med ét klik fra Indkøbsliste-siden – hver vare bliver en
      opgave under <i>Next</i> i det projekt, du vælger, med butiksafdeling og opskrift som note.
      Lav en nøgle i doda under Settings → Keys; scopet <b>capture</b> er nok.
      Status: ${S.settings.dodaSet ? '<span class="good">forbundet ✓</span>' : '<span class="warn">ikke sat op</span>'}</p>
    <div class="formgrid">
      <label class="fld"><span>dodas adresse (fx https://doda.dk)</span>
        <input id="dodaUrl" value="${esc(S.settings.dodaUrl || '')}" placeholder="https://…" inputmode="url" autocapitalize="none" spellcheck="false"></label>
      <label class="fld"><span>Nøgle ${S.settings.dodaSet ? '(udfyld kun for at skifte)' : ''}</span>
        <input id="dodaKey" type="password" autocomplete="off"></label>
      <label class="fld"><span>Projekt</span>
        <span class="rowflex">
          <input id="dodaProject" list="dodaProjList" value="${esc(S.settings.dodaProject || '')}" placeholder="Indkøb" style="flex:1">
          <datalist id="dodaProjList"></datalist>
          <button class="btn small" id="dodaLoad" type="button" ${S.settings.dodaSet ? '' : 'disabled'}>Hent</button>
        </span></label>
      <label class="fld"><span>Kontekst (valgfri, fx indkøb)</span>
        <input id="dodaContext" value="${esc(S.settings.dodaContext || '')}" placeholder="fx indkøb" autocapitalize="none"></label>
    </div>
    <div class="rowflex">
      <button class="btn primary" id="dodaSave">Gem doda</button>
      ${S.settings.dodaSet ? '<button class="btn small danger" id="dodaClear">Fjern forbindelsen</button>' : ''}
    </div>
  </div>

  <div class="panelbox">
    <h2 style="margin-top:0">🧊 huti (fryser, køleskab, spisekammer og vin)</h2>
    <ul class="small muted hutipunkter">
      <li><b>Madplanen</b> kan bruge det, I har i fryseren, køleskabet og spisekammeret: <b>🧊 Brug det, vi har</b> og ✨ AI-madplanen
        (det, der skal spises snart, først), og indkøbslisten viser, hvad I allerede har.</li>
      <li><b>Indkøbslisten</b> kan hente hutis indkøbsliste: <b>🧊 Hent fra huti</b> kopierer posterne hertil – Kokkeri ændrer intet i huti.</li>
      <li><b>Vin og champagne</b> fra <i>Flasker</i> i huti: søg i dem i vinfeltet på madplanen og i en menu, og få
        <b>🍷 Vinforslag</b> på en opskrift (kræver AI-assistenten). Kræver huti v61 eller nyere.</li>
    </ul>
    <p class="small muted">En <b>læsenøgle</b> er nok. Lav en personlig læsenøgle i huti under
      <i>Indstillinger → Forbindelser (Adgangsnøgler)</i>. Kun en administrator kan forbinde, teste og afbryde.</p>
    <details class="small muted hutidetaljer"><summary>»Tag ud i huti« og skrivenøgler</summary>
      <p style="margin:6px 0">Knappen »Tag ud i huti« kræver en skrivenøgle (<i>Read and change</i>). Den giver Kokkeris server
        alle hutis skriveværktøjer, selv om Kokkeri kun bruger <code>take_stock</code> (kun madvarer, kun når nogen klikker) – vælg den kun,
        hvis I vil have den knap. Forbindelsen er fælles for alle Kokkeris brugere, og nøglen forlader aldrig Kokkeris server.</p>
    </details>
    <p class="small muted">Status: ${!S.settings.hutiSet ? '<span class="warn">ikke forbundet</span>'
        : S.settings.hutiStatus && S.settings.hutiStatus.ok
          ? `<span class="good">forbundet ✓</span> – ${+S.settings.hutiStatus.total || 0} madvarer, ${+S.settings.hutiStatus.eatSoon || 0} skal spises snart${S.settings.hutiStatus.canWrite ? ' · kan tage ud' : ' · kun læse'}`
          : S.settings.hutiStatus && S.settings.hutiStatus.kode ? '<span class="warn">forbundet, men sidste test fejlede</span>' : '<span class="good">forbundet</span>'}</p>
    ${S.me.isAdmin ? `<div class="formgrid">
      <label class="fld"><span>hutis adresse</span>
        <input id="hutiUrl" value="${esc(S.settings.hutiUrl || '')}" placeholder="https://huti.example.dk" inputmode="url" autocapitalize="none" spellcheck="false"></label>
      <label class="fld"><span>Nøgle (huti_…) ${S.settings.hutiKeySet ? '(udfyld kun for at skifte – en ny adresse kræver den igen)' : ''}</span>
        <input id="hutiKey" type="password" autocomplete="off" placeholder="huti_…"></label>
    </div>
    <div class="rowflex">
      <button class="btn primary" id="hutiSave">${S.settings.hutiSet ? 'Gem huti' : 'Forbind huti'}</button>
      ${S.settings.hutiSet ? '<button class="btn" id="hutiTest">Test</button><button class="btn small danger" id="hutiClear">Afbryd</button>' : ''}
      <span class="small" id="hutiMsg"></span>
    </div>` : `<div class="formgrid">
      <label class="fld"><span>hutis adresse</span>
        <input id="hutiUrl" value="${esc(S.settings.hutiUrl || '')}" placeholder="ikke forbundet" disabled></label>
    </div>
    <p class="small muted">Kun en administrator kan ændre forbindelsen til huti.</p>`}
  </div>

  <div class="panelbox">
    <h2 style="margin-top:0">📅 Madplan i din kalender</h2>
    <p class="small muted">Abonnér på madplanen i Apple/Google Kalender med dette link:</p>
    <div class="rowflex">
      <input id="icalUrl" readonly value="${esc(location.origin + '/api/madplan.ics?token=' + (S.settings.icalToken || ''))}" style="flex:1;min-width:260px">
      <button class="btn small" id="icalCopy">Kopiér</button>
    </div>
  </div>

  <div class="panelbox">
    <h2 style="margin-top:0">Claude-adgang (MCP)</h2>
    <p class="small muted">Lad Claude læse og skrive i dine opskrifter, din madplan og din
      indkøbsliste. <b>claude.ai</b> forbinder du med knappen »Add custom connector« og
      adressen herunder – du bliver sendt hertil for at godkende. <b>Claude Code</b> og
      <b>Claude Desktop</b> bruger i stedet en nøgle fra <b>Adgangsnøgler</b> herunder.</p>
    <div id="accessBox" class="muted small">Henter …</div>
  </div>

  <div class="panelbox">
    <h2 style="margin-top:0">🔑 Adgangsnøgler</h2>
    <p class="small muted">Nøgler til andre apps og scripts, der skal læse eller ændre Kokkeri – fx Claude Code, Claude Desktop,
      qlk (»Send til Kokkeri«) eller dit eget script. Giv hver app sin egen nøgle, så du kan tilbagekalde den alene.
      Vælg <i>Kun læsning</i>, når appen ikke skal ændre noget.</p>
    <div id="tokenBox" class="muted small">Henter …</div>
  </div>
  </div>

  <div class="fane" data-fane="data">
  <div class="panelbox">
    <h2 style="margin-top:0">Backup & import</h2>
    <div class="rowflex">
      <button class="btn" id="bakJson">⬇️ Download backup (JSON)</button>
      ${S.me.isAdmin ? '<button class="btn" id="bakDb">⬇️ Download database (.db)</button>' : ''}
      ${S.me.isAdmin ? '<button class="btn" id="bakRestore">⬆️ Gendan fra JSON…</button><input id="bakFile" type="file" accept=".json" hidden>' : ''}
    </div>
    <h3>🌶️ Flyt fra Paprika</h3>
    <p class="small muted">Eksportér hele dit bibliotek i Paprika (Indstillinger → Export → Paprika Recipe Format)
      og vælg <b>.paprikarecipes</b>-filen her. Opskrifter, billeder, tider, kategorier og vurderinger følger med;
      dubletter (samme titel) springes over.</p>
    <button class="btn" id="papImport">⬆️ Importér Paprika-eksport…</button>
    <input id="papFile" type="file" accept=".paprikarecipes,.paprikarecipe" hidden>
    <span class="small muted" id="papStatus"></span>
  </div>

  ${S.me.isAdmin ? `<div class="panelbox" style="border-color:var(--red)">
    <h2 style="margin-top:0">🗑️ Ryd data</h2>
    <p class="small muted">Sletter indhold permanent – brugere, kategorier, AI-nøgle og øvrige
      indstillinger bevares. Tag en backup først, hvis du er i tvivl.</p>
    <button class="btn danger" id="wipeOpen">Vælg hvad der skal slettes…</button>
  </div>` : ''}
  </div>

  <div class="fane" data-fane="konto">
  <div class="panelbox">
    <h2 style="margin-top:0">Min konto</h2>
    <p class="small muted">Logget ind som <b>${esc(S.me.username)}</b>${S.me.isAdmin ? ' (administrator)' : ''}</p>
    <h3>Passkeys</h3>
    ${(S.me.passkeys || []).length ? `<table class="data" style="max-width:480px"><tbody>
      ${S.me.passkeys.map(pk => `<tr><td>🔑 ${esc(pk.label)}</td><td class="small muted">${fmtDate(pk.created)}</td>
        <td class="right"><button class="iconbtn" data-pkdel="${esc(pk.id)}">✕</button></td></tr>`).join('')}
    </tbody></table>` : '<p class="small muted">Ingen passkeys endnu.</p>'}
    <button class="btn small" id="pkAdd">➕ Tilføj passkey til denne enhed</button>
    <h3>Skift kodeord</h3>
    <div class="formgrid" style="max-width:560px">
      <label class="fld"><span>Nuværende kodeord</span><input id="pwCur" type="password" autocomplete="current-password"></label>
      <label class="fld"><span>Nyt kodeord</span><input id="pwNew" type="password" autocomplete="new-password"></label>
      <label class="fld"><span>&nbsp;</span><button class="btn" id="pwSave">Skift kodeord</button></label>
    </div>
    <h3>Genoprettelseskoder</h3>
    <p class="small muted">Glemmer du kodeordet, kan du sætte et nyt med en af koderne under »Glemt kodeord?«
      på login-siden. Hver kode virker én gang.</p>
    <p class="small ${S.me.recoveryLeft ? 'muted' : 'warn'}" id="recStatus">${S.me.recoveryLeft
      ? `Du har <b>${S.me.recoveryLeft}</b> ubrugt${S.me.recoveryLeft === 1 ? ' kode' : 'e koder'}. Laver du nye, holder de gamle op med at virke.`
      : '⚠️ Du har ingen koder.'}</p>
    <div class="formgrid" style="max-width:560px">
      <label class="fld"><span>Nuværende kodeord</span><input id="recCur" type="password" autocomplete="current-password"></label>
      <label class="fld"><span>&nbsp;</span><button class="btn" id="recNew">Lav ${S.me.recoveryLeft ? 'nye ' : ''}koder</button></label>
    </div>
  </div>
  </div>

  ${S.me.isAdmin ? `<div class="fane" data-fane="brugere">
  <div class="panelbox">
    <h2 style="margin-top:0">Brugere (admin)</h2>
    <div id="adminUsers" class="muted small">Henter …</div>
  </div>
  </div>` : ''}`;
};

/* Faneskiftet.
 *
 * Valget bor i localStorage, ikke i S: det afhaenger af, hvad man sidst var i
 * gang med paa DENNE maskine, ikke af kontoen - samme begrundelse som temaet.
 * Findes den oenskede fane ikke (»Brugere« for en, der ikke er admin), falder
 * vi tilbage til den foerste; ellers aabner man indstillingerne og ser en tom
 * side. Kaldes ogsaa udefra (kommandopaletten), naar et bestemt felt skal frem. */
function visSettingsFane(id) {
  const faner = $$('#app .fane').map(el => el.dataset.fane);
  if (!faner.length) return;
  const valgt = faner.includes(id) ? id : faner[0];
  $$('#app .fane').forEach(el => { el.hidden = el.dataset.fane !== valgt; });
  $$('#app .fanebtn').forEach(el => {
    const paa = el.dataset.fane === valgt;
    el.classList.toggle('on', paa);
    el.setAttribute('aria-selected', paa ? 'true' : 'false');
  });
  try { localStorage.setItem('kk_settings_fane', valgt); } catch (e) {}
  /* sideoversigten viser kun den synlige fanes kort */
  if (typeof byggToc === 'function') byggToc();
  /* Fanen staar ogsaa i adressen (/indstillinger/data), saa et genindlaes
   * lander paa den. Et faneskift RETTER adressen - det er ikke et sideskift,
   * og tilbage-knappen skal foere ud af indstillingerne, ikke gennem fanerne.
   * Staar adressen endnu ikke paa indstillingerne (vi er midt i goto), maa der
   * IKKE rettes: det ville skrive over den forrige sides post i historikken.
   * render() skriver selv den nye post lige bagefter. */
  if (S.view === 'settings' && S.viewArg !== valgt) {
    S.viewArg = valgt;
    const her = ruteForSti(location.pathname);
    if (her && her.side === 'settings') synkAdresse(true);
  }
}
function bindSettingsFaner() {
  let gemt = null;
  try { gemt = localStorage.getItem('kk_settings_fane'); } catch (e) {}
  // adressens fane vinder over den gemte - det er den, der blev bedt om
  visSettingsFane(S.viewArg || gemt);
  $$('#app .fanebtn').forEach(el => el.onclick = () => {
    visSettingsFane(el.dataset.fane);
    // en fane man skifter til, skal begynde ved sin foerste overskrift
    window.scrollTo(0, 0);
  });
}

/* ---------------- Claude-adgang (forbundne apps) og Adgangsnoegler ----------------
 * v56: noeglerne har deres eget kort (#tokenBox) lige efter Claude-adgang (#accessBox).
 * Samme /api/access-kald fylder begge - logikken og ruterne er uaendrede. */
async function tegnAdgang() {
  const box = $('#accessBox');
  const tbox = $('#tokenBox');
  if (!box) return;
  let d;
  try { d = await api('/api/access'); } catch (e) {
    box.textContent = 'Kunne ikke hente adgangen.';
    if (tbox) tbox.textContent = 'Kunne ikke hente nøglerne.';
    return;
  }
  box.innerHTML = `
    <div class="fld" style="max-width:560px">
      <span class="small muted">Adresse til connector</span>
      <div class="rowflex"><input id="mcpUrl" readonly value="${esc(d.mcpUrl)}" style="flex:1;min-width:0">
        <button class="btn small" id="mcpCopy">Kopiér</button></div>
    </div>
    <h3>Forbundne apps</h3>
    ${d.connections.length ? `<div class="kilder">${d.connections.map(c => `<div class="kilde">
        <div class="kildenavn"><b>${esc(c.name)}</b></div>
        <div class="kildetal small muted">forbundet ${fmtDate(String(c.last_token || '').slice(0, 10))}</div>
        <button class="btn small danger" data-conndel="${esc(c.id)}">Fjern</button></div>`).join('')}</div>`
      : '<p class="small muted">Ingen apps er forbundet endnu.</p>'}`;
  if (tbox) tbox.innerHTML = `
    ${d.tokens.length ? `<div class="kilder">${d.tokens.map(t => `<div class="kilde">
        <div class="kildenavn"><b>${esc(t.label || 'Uden navn')}</b>
          <span class="muted small">${t.scope === 'read' ? 'kun læsning' : 'fuld adgang'}</span></div>
        <div class="kildetal small muted">${t.last_used ? 'brugt ' + fmtDate(t.last_used.slice(0, 10)) : 'aldrig brugt'}</div>
        <button class="btn small danger" data-tokdel="${esc(t.id)}">Slet</button></div>`).join('')}</div>`
      : '<p class="small muted">Ingen nøgler endnu.</p>'}
    <div class="rowflex" style="margin-top:10px">
      <input id="tokLabel" placeholder="Navn, fx »Claude på laptoppen« eller »qlk«" style="max-width:260px;flex:1 1 200px;min-width:0">
      <select id="tokScope">
        <option value="full">Fuld adgang</option>
        <option value="read">Kun læsning</option>
      </select>
      <button class="btn small" id="tokNew">Lav nøgle</button>
    </div>`;

  $('#mcpCopy').onclick = () => { $('#mcpUrl').select(); document.execCommand('copy'); toast('Adressen er kopieret'); };
  $$('[data-conndel]').forEach(b => b.onclick = async () => {
    if (!await confirmBox('Fjern forbindelsen? Appen mister adgangen med det samme.')) return;
    await api('/api/access/connection/revoke', { body: { clientId: b.dataset.conndel } });
    toast('Forbindelsen er fjernet');
    tegnAdgang();
  });
  $$('[data-tokdel]').forEach(b => b.onclick = async () => {
    if (!await confirmBox('Slet nøglen? Det, der bruger den, mister adgangen.')) return;
    await api('/api/access/token/revoke', { body: { id: b.dataset.tokdel } });
    toast('Nøglen er slettet');
    tegnAdgang();
  });
  $('#tokNew').onclick = async () => {
    const r = await api('/api/access/token', { body: { label: $('#tokLabel').value, scope: $('#tokScope').value } });
    /* Klarteksten findes kun her og nu - serveren gemmer kun en hash. */
    openModal(`<h2>🔑 Nøglen er lavet</h2>
      <p class="small muted">Kopiér den nu – den kan ikke vises igen. Serveren gemmer kun et aftryk af den.</p>
      <textarea readonly rows="3" style="width:100%;font-family:ui-monospace,monospace">${esc(r.token)}</textarea>
      <p class="small muted">I Claude Code: <code>claude mcp add --transport http kokkeri ${esc(d.mcpUrl)} --header "Authorization: Bearer DIN_NØGLE"</code></p>
      <div class="actions"><button class="btn primary" id="tokOk">Færdig</button></div>`,
      m => { m.querySelector('#tokOk').onclick = () => { closeModal(); tegnAdgang(); }; }, true);
  };
}

RENDER.settings_bind = () => {
  bindSettingsFaner();
  let logoData = undefined; // undefined = uaendret, '' = fjern
  $('#logoPick').onclick = () => $('#logoFile').click();
  $('#logoFile').onchange = async e => {
    const f = e.target.files[0];
    if (!f) return;
    logoData = await blobToScaledDataUrl(f, 400, { png: true }); // PNG bevarer transparens
    $('#logoPick').textContent = 'Logo valgt ✓';
  };
  const ld = $('#logoDel');
  if (ld) ld.onclick = () => { logoData = ''; ld.disabled = true; };

  $('#setSave').onclick = async () => {
    const patch = Object.assign({}, S.settings.app || {}, {
      appTitle: $('#setTitle').value.trim() || 'Kokkeri',
      defaultServings: parseInt($('#setServ').value, 10) || 4,
      timerPresets: $('#setPresets').value.split(',').map(s => parseInt(s, 10)).filter(n => n > 0),
      categories: $('#setCats').value.split('\n').map(s => s.trim()).filter(Boolean)
    });
    const settings = { app: patch };
    if (logoData !== undefined) settings.logo = logoData;
    await saveSettings(settings);
    render();
  };

  $('#aiProv').onchange = () => {
    const local = $('#aiProv').value === 'openai';
    $('#aiClaudeFields').hidden = local;
    $('#aiLocalFields').hidden = !local;
  };
  $('#aiSave').onclick = async () => {
    const local = $('#aiProv').value === 'openai';
    const settings = { ai_provider: local ? 'openai' : 'claude' };
    if (local) {
      settings.ai_url = $('#aiUrl').value.trim().replace(/\/+$/, '');
      settings.ai_model = $('#aiModelLocal').value.trim();
    } else {
      const key = $('#aiKey').value.trim();
      if (key) settings.ai_key = key;
      settings.ai_model = $('#aiModel').value.trim();
    }
    await saveSettings(settings);
    render();
  };
  const clearKey = $('#aiClearKey');
  if (clearKey) clearKey.onclick = async () => {
    if (!await confirmBox('Fjern AI-nøglen fra serveren?', 'Fjern')) return;
    await saveSettings({ ai_key: '' });
    render();
  };

  bindTilbud();

  $('#haSave').onclick = async () => {
    const settings = {
      ha_url: $('#haUrl').value.trim().replace(/\/+$/, ''),
      ha_entity: $('#haEntity').value.trim()
    };
    const token = $('#haToken').value.trim();
    if (token) settings.ha_token = token;
    await saveSettings(settings);
    render();
  };

  $('#tdLoad').onclick = async () => {
    const btn = $('#tdLoad');
    btn.disabled = true;
    btn.textContent = 'Henter …';
    try {
      const r = await api('/api/todoist/projects');
      const sel = $('#tdProject');
      const cur = S.settings.todoistProject || '';
      sel.innerHTML = '<option value="">Indbakke (standard)</option>' +
        r.projects.map(p2 => `<option value="${esc(p2.id)}"${p2.id === cur ? ' selected' : ''}>${esc(p2.name)}</option>`).join('');
      toast('Hentede ' + r.projects.length + ' projekter – vælg ét og tryk Gem');
    } catch (e) { toast(e.message, true); }
    btn.disabled = false;
    btn.textContent = 'Hent';
  };
  $('#tdSave').onclick = async () => {
    const settings = { todoist_project: $('#tdProject').value };
    const token = $('#tdToken').value.trim();
    if (token) settings.todoist_token = token;
    await saveSettings(settings);
    render();
  };

  $('#dodaLoad').onclick = async () => {
    const btn = $('#dodaLoad');
    btn.disabled = true;
    btn.textContent = 'Henter …';
    try {
      const r = await api('/api/doda/projects');
      $('#dodaProjList').innerHTML = r.projects.map(n => `<option value="${esc(n)}">`).join('');
      toast(r.projects.length ? `Hentede ${r.projects.length} projekter – vælg ét i feltet` : 'doda har ingen projekter endnu – skriv et navn, så oprettes det');
    } catch (e) { toast(e.message, true); }
    btn.disabled = false;
    btn.textContent = 'Hent';
  };
  $('#dodaSave').onclick = async () => {
    const settings = {
      doda_url: $('#dodaUrl').value.trim().replace(/\/+$/, ''),
      doda_project: $('#dodaProject').value.trim().replace(/"/g, ''),
      doda_context: $('#dodaContext').value.trim()
    };
    const key = $('#dodaKey').value.trim();
    if (key) settings.doda_key = key;
    await saveSettings(settings);
    if (S.settings.dodaSet) {
      /* Proev forbindelsen med det samme - ellers opdages en forkert noegle
       * foerst ved koekkenbordet. */
      try {
        await api('/api/doda/test', { body: {} });
        toast('doda er forbundet ✓');
      } catch (e) { toast('doda: ' + e.message, true); }
    }
    render();
  };
  /* Fjern forbindelsen (v47): tokenet slettes paa serveren, og knappen
   * forsvinder fra Indkoebslisten. Adresse/projekt ryger med, saa en senere
   * forbindelse starter forfra. */
  const haClear = $('#haClear');
  if (haClear) haClear.onclick = async () => {
    if (!await confirmBox('Fjern forbindelsen til Home Assistant?', 'Fjern')) return;
    await saveSettings({ ha_token: '', ha_url: '', ha_entity: '' });
    render();
  };
  const tdClear = $('#tdClear');
  if (tdClear) tdClear.onclick = async () => {
    if (!await confirmBox('Fjern forbindelsen til Todoist? Knappen forsvinder fra Indkøbslisten.', 'Fjern')) return;
    await saveSettings({ todoist_token: '', todoist_project: '' });
    render();
  };
  const dodaClear = $('#dodaClear');
  if (dodaClear) dodaClear.onclick = async () => {
    if (!await confirmBox('Fjern forbindelsen til doda?', 'Fjern')) return;
    await saveSettings({ doda_key: '', doda_url: '' });
    render();
  };

  if ($('#hutiUrl')) hutiIndstillingerBind();

  const wipeBtn = $('#wipeOpen');
  if (wipeBtn) wipeBtn.onclick = wipeModal;

  $('#papImport').onclick = () => $('#papFile').click();
  $('#papFile').onchange = async e => {
    const f = e.target.files[0];
    if (!f) return;
    const status = $('#papStatus');
    const btn = $('#papImport');
    btn.disabled = true;
    status.textContent = 'Læser filen …';
    try {
      const res = await importPaprikaFile(f, (i, total) => {
        status.textContent = `Importerer ${i} af ${total} …`;
      });
      toast(`Paprika-import: ${res.imported} nye opskrifter` +
        (res.skipped ? `, ${res.skipped} dubletter sprunget over` : '') +
        (res.failed ? `, ${res.failed} fejlede` : ''));
      status.textContent = '';
      render();
    } catch (err2) {
      status.textContent = '';
      btn.disabled = false;
      toast('Import fejlede: ' + err2.message, true);
    }
  };

  $('#icalCopy').onclick = () => {
    $('#icalUrl').select();
    navigator.clipboard.writeText($('#icalUrl').value).then(() => toast('Link kopieret'));
  };

  /* Serveren streamer backuppen og saetter selv filnavnet (Content-Disposition).
   * Hentet med api() + JSON.stringify laa den i hukommelsen tre gange. */
  $('#bakJson').onclick = () => { location.href = '/api/backup'; };
  const bdb = $('#bakDb');
  if (bdb) bdb.onclick = () => { location.href = '/api/backup.db'; };
  const brs = $('#bakRestore');
  if (brs) {
    brs.onclick = () => $('#bakFile').click();
    $('#bakFile').onchange = async e => {
      const f = e.target.files[0];
      if (!f) return;
      let data;
      try { data = JSON.parse(await f.text()); } catch (err) { return toast('Filen er ikke gyldig JSON', true); }
      if (!Array.isArray(data.items)) return toast('Ligner ikke en Kokkeri-backup', true);
      const replace = await confirmBox(`Gendan ${data.items.length} elementer fra backup? Vælg "Erstat alt" for at overskrive alt eksisterende.`, 'Erstat alt');
      /* I portioner: en backup med billeder fylder hundredvis af megabyte, og
       * ét POST ville baade ramme serverens graense og fylde hukommelsen.
       * Foerste kald rydder (hvis "erstat alt") og saetter indstillingerne. */
      let gendannet = 0;
      try {
        await api('/api/restore', { body: { begin: true, settings: data.settings || null, replace } });
        for (let i = 0; i < data.items.length; i += 50) {
          const del = data.items.slice(i, i + 50);
          const r = await api('/api/restore', { body: { items: del } });
          gendannet += r.restored || 0;
          toast(`Gendanner … ${Math.min(i + 50, data.items.length)} af ${data.items.length}`);
        }
      } catch (err) { return toast('Gendannelsen stoppede: ' + err.message, true); }
      toast('Gendannede ' + gendannet + ' elementer');
      const items = await api('/api/items?fields=card');
      S.items = items.items || [];
      S.hydrated = false;
      reindex();
      hydrateItems();
      render();
    };
  }

  $('#pkAdd').onclick = passkeyRegister;
  $$('[data-pkdel]').forEach(b => b.onclick = async () => {
    if (!await confirmBox('Fjern denne passkey?', 'Fjern')) return;
    const r = await api('/api/webauthn/credentials/' + encodeURIComponent(b.dataset.pkdel), { method: 'DELETE', body: {} });
    S.me = r.me;
    render();
  });

  $('#pwSave').onclick = async () => {
    try {
      await api('/api/password', { body: { current: $('#pwCur').value, password: $('#pwNew').value } });
      toast('Kodeordet er skiftet');
      $('#pwCur').value = $('#pwNew').value = '';
    } catch (e) { toast(e.message, true); }
  };

  $('#recNew').onclick = async () => {
    try {
      const r = await api('/api/recovery-codes', { body: { current: $('#recCur').value } });
      S.me = r.me;
      render();
      visGenoprettelseskoder(r.codes);
    } catch (e) { toast(e.message, true); }
  };

  tegnAdgang();
  if (S.me.isAdmin) loadAdminUsers();
};

/* Koderne findes kun her og nu - serveren har kun deres hash. */
function visGenoprettelseskoder(koder) {
  const tekst = `Kokkeri – genoprettelseskoder for ${S.me.username}\n${location.origin}\n\n${koder.join('\n')}\n\nHver kode virker én gang.\n`;
  openModal(`<h2>🛟 Dine genoprettelseskoder</h2>
    <p>Gem dem et sikkert sted uden for Kokkeri, fx i din kodeordshusker. <b>De vises kun denne ene gang.</b></p>
    <pre id="recKoder" style="font-size:16px;line-height:1.7;columns:2;user-select:all">${koder.map(esc).join('\n')}</pre>
    <div class="actions">
      <button class="btn" id="recHent">⬇️ Hent som fil</button>
      <button class="btn" id="recKopi">📋 Kopiér</button>
      <button class="btn primary" id="recLuk">Jeg har gemt dem</button>
    </div>`, m => {
    m.querySelector('#recLuk').onclick = closeModal;
    m.querySelector('#recKopi').onclick = async () => {
      /* clipboard findes ikke over http */
      try { await navigator.clipboard.writeText(tekst); toast('Koderne er kopieret'); }
      catch (e) { toast('Kunne ikke kopiere – markér koderne, eller hent dem som fil', true); }
    };
    m.querySelector('#recHent').onclick = () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([tekst], { type: 'text/plain;charset=utf-8' }));
      a.download = 'kokkeri-genoprettelseskoder.txt';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    };
  });
}

async function loadAdminUsers() {
  const host = $('#adminUsers');
  if (!host) return;
  try {
    const r = await api('/api/admin/users');
    host.className = '';
    host.innerHTML = `
      <label class="chk" style="margin-bottom:10px"><input type="checkbox" id="admAllowReg" ${r.allowRegistration ? 'checked' : ''}>
        Tillad registrering af nye brugere</label>
      ${r.allowRegistration ? `<p class="small warn" id="admRegAdvarsel">⚠️ Registreringen er åben: enhver kan oprette en konto og se/bruge huti-forbindelsen
        (og de andre fælles integrationer). Slå den fra, når husstanden er oprettet.</p>` : ''}
      <div class="tablewrap"><table class="data"><thead>
        <tr><th>Bruger</th><th>Oprettet</th><th>Passkeys</th><th>Rolle</th><th></th></tr></thead><tbody>
        ${r.users.map(u => `<tr>
          <td>${esc(u.username)}${u.id === S.me.id ? ' <span class="muted small">(dig)</span>' : ''}</td>
          <td class="small muted">${fmtDate(u.created)}</td>
          <td>${u.passkeys}</td>
          <td>${u.isAdmin ? '<span class="chip on">admin</span>' : '<span class="chip">bruger</span>'}</td>
          <td class="right nowrap">
            <button class="btn small" data-admpw="${u.id}">Nyt kodeord</button>
            <button class="btn small" data-admrole="${u.id}" data-isadmin="${u.isAdmin ? 1 : 0}">${u.isAdmin ? 'Fjern admin' : 'Gør til admin'}</button>
            ${u.id !== S.me.id ? `<button class="btn small danger" data-admdel="${u.id}" data-name="${esc(u.username)}">Slet</button>` : ''}
          </td></tr>`).join('')}
      </tbody></table></div>`;
    $('#admAllowReg').onchange = async e => {
      await api('/api/admin/settings', { body: { allowRegistration: e.target.checked } });
      toast('Gemt');
      loadAdminUsers();                 // advarslen foelger med
    };
    $$('[data-admpw]').forEach(b => b.onclick = async () => {
      const pw = prompt('Nyt kodeord (mindst 8 tegn):');
      if (!pw) return;
      try { await api(`/api/admin/users/${b.dataset.admpw}/password`, { body: { password: pw } }); toast('Kodeord sat'); }
      catch (e) { toast(e.message, true); }
    });
    $$('[data-admrole]').forEach(b => b.onclick = async () => {
      try {
        await api(`/api/admin/users/${b.dataset.admrole}/role`, { body: { isAdmin: b.dataset.isadmin !== '1' } });
        loadAdminUsers();
      } catch (e) { toast(e.message, true); }
    });
    $$('[data-admdel]').forEach(b => b.onclick = async () => {
      if (!await confirmBox(`Slet brugeren "${b.dataset.name}"?`)) return;
      try { await api('/api/admin/users/' + b.dataset.admdel, { method: 'DELETE', body: {} }); loadAdminUsers(); }
      catch (e) { toast(e.message, true); }
    });
  } catch (e) {
    host.textContent = 'Kunne ikke hente brugere: ' + e.message;
  }
}

/* ---------------- ryd data (admin) ----------------
 * To spaerringer mod uheld: man skal vaelge datatyperne aktivt, OG skrive
 * KOKKERI. Ordet tjekkes ogsaa server-side. */
const WIPE_KINDS = [
  { kind: 'recipe', navn: 'Opskrifter', ico: '📖' },
  { kind: 'planEntry', navn: 'Madplan', ico: '📅' },
  { kind: 'menu', navn: 'Madplan-skabeloner', ico: '📋' },
  { kind: 'festmenu', navn: 'Menuer', ico: '🥂' },
  { kind: 'shopItem', navn: 'Indkøbsliste', ico: '🛒' },
  { kind: 'pantryItem', navn: 'Forråd', ico: '🏺' },
  { kind: 'crawlSeen', navn: 'Hentede sider (huskes ved masse-import)', ico: '📚' }
];
function wipeModal() {
  const antal = k => K(k).length;
  openModal(`<h2>🗑️ Ryd data</h2>
    <p class="small muted">Vælg hvad der skal slettes. Det kan <b>ikke</b> fortrydes –
      hverken brugere, kategorier eller andre indstillinger røres.</p>
    <div style="margin:12px 0">
      ${WIPE_KINDS.map(w => `<label class="chk" style="padding:5px 0">
        <input type="checkbox" data-wk="${w.kind}">
        <span>${w.ico} ${w.navn} <span class="muted small">(${antal(w.kind)})</span></span></label>`).join('')}
    </div>
    <div class="rowflex" style="margin-bottom:12px">
      <button class="btn small" id="wipeAll">Markér alt</button>
      <button class="btn small" id="wipeNone">Fjern markering</button>
      <span style="flex:1"></span>
      <button class="btn small" id="wipeBackup">⬇️ Tag backup først</button>
    </div>
    <label class="fld"><span>Skriv <b>KOKKERI</b> for at bekræfte</span>
      <input id="wipeWord" autocomplete="off" placeholder="KOKKERI"></label>
    <p class="small warn" id="wipeMsg" style="min-height:18px"></p>
    <div class="actions">
      <button class="btn" id="wipeCancel">Annullér</button>
      <button class="btn danger" id="wipeGo" disabled>Slet permanent</button>
    </div>`, m => {
    const word = m.querySelector('#wipeWord');
    const go = m.querySelector('#wipeGo');
    const bokse = () => [...m.querySelectorAll('[data-wk]')];
    const valgte = () => bokse().filter(b => b.checked).map(b => b.dataset.wk);
    const opdater = () => {
      const n = valgte().length;
      const ordOk = word.value.trim().toUpperCase() === 'KOKKERI';
      go.disabled = !n || !ordOk;
      go.textContent = n ? `Slet ${valgte().reduce((a, k) => a + K(k).length, 0)} elementer permanent` : 'Slet permanent';
      m.querySelector('#wipeMsg').textContent = !n ? 'Vælg mindst én datatype'
        : (!ordOk ? 'Skriv KOKKERI for at låse op' : '');
    };
    bokse().forEach(b => b.onchange = opdater);
    word.oninput = opdater;
    m.querySelector('#wipeAll').onclick = () => { bokse().forEach(b => b.checked = true); opdater(); };
    m.querySelector('#wipeNone').onclick = () => { bokse().forEach(b => b.checked = false); opdater(); };
    m.querySelector('#wipeBackup').onclick = () => { location.href = '/api/backup'; };
    m.querySelector('#wipeCancel').onclick = closeModal;
    go.onclick = async () => {
      const kinds = valgte();
      go.disabled = true;
      try {
        const r = await api('/api/wipe', { body: { kinds, confirm: word.value.trim() } });
        S.items = S.items.filter(it => !kinds.includes(it.kind));
        reindex();
        closeModal();
        toast(`${r.deleted} elementer slettet`);
        render();
      } catch (e) {
        m.querySelector('#wipeMsg').textContent = e.message;
        go.disabled = false;
      }
    };
    opdater();
    word.focus();
  });
}

/* start appen */

/* ---------------- tilbud fra eTilbudsavis (v44) ----------------
 * Butikslisten hentes fra serveren (der cacher den et doegn). Dagligvarekaederne
 * vises som knapper; alt andet (ca. 300 kaeder - ogsaa byggemarkeder) kan
 * tilfoejes ved navn. Valget gemmes som settings `tilbud` (JSON). */
const DAGLIGVARE_RE = /^(netto|rema 1000|føtex|bilka|lidl|365discount|brugsen|superbrugsen|kvickly|meny|spar|løvbjerg|min købmand|abc lavpris|let-køb|salling|irma|nemlig|coop\.dk mad)$/i;

function bindTilbud() {
  const box = $('#tilbudBox');
  if (!box) return;
  const gemt = S.settings.tilbud || {};
  const tb = {
    postnr: gemt.postnr || '', by: gemt.by || '', lat: gemt.lat, lng: gemt.lng,
    radiusKm: gemt.radiusKm || 20, butikker: (gemt.butikker || []).slice()
  };
  let alle = [];
  const valgt = id => tb.butikker.some(b => b.id === id);
  const tegn = () => {
    const vis = alle.filter(b => DAGLIGVARE_RE.test(b.navn));
    for (const b of tb.butikker) if (!vis.some(v => v.id === b.id)) vis.push({ id: b.id, navn: b.navn });
    $('#tbButikker').innerHTML = vis.length ? vis.map(b =>
      `<button type="button" class="chip chipbtn${valgt(b.id) ? ' sel' : ''}" data-tbid="${esc(b.id)}" data-tbnavn="${esc(b.navn)}">${valgt(b.id) ? '✓ ' : ''}${esc(b.navn)}</button>`).join('')
      : '<span class="small muted">Kunne ikke hente butikkerne.</span>';
    $('#tbAntal').textContent = tb.butikker.length ? '(' + tb.butikker.length + ' valgt)' : '(ingen valgt endnu)';
    $$('#tbButikker [data-tbid]').forEach(c => c.onclick = () => {
      const id = c.dataset.tbid;
      tb.butikker = valgt(id) ? tb.butikker.filter(b => b.id !== id) : tb.butikker.concat({ id, navn: c.dataset.tbnavn });
      tegn();
    });
  };
  api('/api/tilbud/butikker').then(r => {
    alle = r.butikker || [];
    $('#tbAlle').innerHTML = alle.map(b => `<option value="${esc(b.navn)}">`).join('');
    tegn();
  }).catch(e => { tegn(); toast('Butikkerne: ' + e.message, true); });

  const andet = $('#tbAndet');
  andet.onchange = () => {
    const b = alle.find(x => x.navn.toLowerCase() === andet.value.trim().toLowerCase());
    if (!b) return toast('Kender ikke en butik ved det navn', true);
    if (!valgt(b.id)) tb.butikker.push({ id: b.id, navn: b.navn });
    andet.value = '';
    tegn();
  };
  const postnr = $('#tbPostnr');
  postnr.oninput = async () => {
    const v = postnr.value.trim();
    if (!/^\d{4}$/.test(v)) { if (!v) { tb.postnr = ''; tb.by = ''; tb.lat = tb.lng = null; $('#tbBy').textContent = ''; } return; }
    $('#tbBy').textContent = '…';
    try {
      const r = await api('/api/tilbud/postnr?nr=' + v);
      Object.assign(tb, { postnr: r.postnr, by: r.by, lat: r.lat, lng: r.lng });
      $('#tbBy').textContent = r.by;
    } catch (e) { $('#tbBy').textContent = ''; toast(e.message, true); }
  };
  $('#tbRadius').onchange = e => { tb.radiusKm = +e.target.value; };
  $('#tbSave').onclick = async () => {
    await saveSettings({ tilbud: JSON.stringify(tb) });
    tegn();
  };
  $('#tbTest').onclick = async () => {
    const svar = $('#tbTestSvar');
    if (JSON.stringify(tb.butikker) !== JSON.stringify((S.settings.tilbud || {}).butikker || [])) {
      svar.textContent = 'Gem først dine butikker.';
      return;
    }
    svar.textContent = 'Henter …';
    try {
      const r = await api('/api/tilbud/soeg?q=kylling');
      const t = (r.tilbud || []).sort((a, b) => (a.pris ?? 1e9) - (b.pris ?? 1e9));
      svar.textContent = t.length
        ? `${t.length} tilbud. Billigst: ${t[0].butik} – ${t[0].titel} ${String(t[0].pris).replace('.', ',')} kr`
        : 'Ingen kylling på tilbud i dine butikker lige nu.';
    } catch (e) { svar.textContent = '⚠️ ' + e.message; }
  };
}


boot();
