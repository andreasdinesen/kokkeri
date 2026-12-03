/* Glas-skinnet og indlejring i en iframe.
 *
 * Tre ting, der hver især går stille i stykker:
 *   1. glas.css maa ALDRIG roere standardudseendet - hver regel skal vaere
 *      afgraenset til :root[data-skin="glas"] eller :root[data-embed].
 *   2. Login-cookien: partitioneret (CHIPS) KUN i en ramme over https - ellers
 *      den almindelige SameSite=Lax. Forkert den ene vej logges man aldrig ind i
 *      rammen; forkert den anden vej er cookien ikke laengere Lax paa topniveau.
 *   3. I en ramme maa der ikke registreres en service worker: dens fetch(req)
 *      sender ikke den partitionerede cookie med (maalt i Chromium: /api/items
 *      svarede 401 gennem arbejderen, mens /api/me svarede 200 direkte).
 *
 * Selve iframe-loginnet er proevet i en rigtig browser paa tvaers af to sites
 * (topside 127.0.0.1, Kokkeri localhost): login i rammen, stadig logget ind
 * efter genindlaesning, cookien partitioneret under topsiden, og Kokkeri som
 * topniveau-side ser IKKE den session.
 *
 *   node --test tests/glas.test.mjs */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROD = path.resolve(import.meta.dirname, '..');
const laes = (f) => fs.readFileSync(path.join(ROD, f), 'utf8');

function udsnit(kilde, start) {
  const i0 = kilde.indexOf(start);
  if (i0 < 0) throw new Error('findes ikke: ' + start);
  let d = 0;
  for (let j = kilde.indexOf('{', i0); j < kilde.length; j++) {
    if (kilde[j] === '{') d++;
    else if (kilde[j] === '}' && --d === 0) return kilde.slice(i0, j + 1);
  }
  throw new Error('klammerne gaar ikke op');
}

test('glas.css: hver regel er afgraenset - standardudseendet roeres ikke', () => {
  const css = laes('app/public/glas.css').replace(/\/\*[\s\S]*?\*\//g, '');
  /* selektorer = teksten foran hver {, minus @-blokkene selv og deres indre deklarationer */
  const selektorer = [];
  const re = /([^{};]+)\{/g;
  let m;
  while ((m = re.exec(css))) {
    const s = m[1].trim();
    if (!s || s.startsWith('@')) continue;
    selektorer.push(...s.split(',').map((x) => x.trim()).filter(Boolean));
  }
  const tilladt = /^(:root\[data-skin="glas"\]|:root\[data-embed\]|#tabbar$)/;
  const loese = selektorer.filter((s) => !tilladt.test(s));
  assert.deepEqual(loese, [], 'selektorer uden afgraensning: ' + loese.join(' | '));
  assert.ok(selektorer.length > 80, `kun ${selektorer.length} selektorer fundet - laeser testen den rigtige fil?`);
});

test('index.html linker glas.css med samme versionsstempel som style.css', () => {
  const html = laes('app/public/index.html');
  const s = /style\.css\?v=(\d+)/.exec(html), g = /glas\.css\?v=(\d+)/.exec(html);
  assert.ok(s && g, 'begge stylesheets skal vaere linket');
  assert.equal(g[1], s[1]);
  assert.ok(html.indexOf('glas.css') > html.indexOf('style.css'), 'glas.css skal komme EFTER style.css');
});

test('sessionsCookie: partitioneret kun i en ramme over https', () => {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(udsnit(laes('app/server.js'), 'function sessionsCookie(') + '\nthis.f = sessionsCookie;', ctx);
  const f = ctx.f;
  const ramme = f('abc', 60, true, true);
  assert.match(ramme, /SameSite=None/);
  assert.match(ramme, /; Secure/);
  assert.match(ramme, /; Partitioned/);
  assert.match(ramme, /HttpOnly/);
  for (const [secure, indlejret] of [[true, false], [false, true], [false, false]]) {
    const c = f('abc', 60, secure, indlejret);
    assert.match(c, /SameSite=Lax/, `secure=${secure} indlejret=${indlejret}`);
    assert.doesNotMatch(c, /Partitioned|SameSite=None/, `secure=${secure} indlejret=${indlejret}`);
    assert.equal(/; Secure/.test(c), secure);
  }
});

test('logout sletter begge slags cookie', () => {
  const srv = laes('app/server.js');
  const blok = srv.slice(srv.indexOf("p === '/api/logout'"), srv.indexOf("p === '/api/logout'") + 600);
  assert.match(blok, /sessionsCookie\('', 0, ctx\.secure, false\)/);
  assert.match(blok, /sessionsCookie\('', 0, ctx\.secure, true\)/);
});

test('frontenden beder om rammen-cookien, og serveren laeser headeren', () => {
  assert.match(laes('app/parts/p1_core.js'), /if \(I_RAMME\) o\.headers\['X-Kokkeri-Ramme'\] = '1';/);
  assert.match(laes('app/server.js'), /indlejret: req\.headers\['x-kokkeri-ramme'\] === '1'/);
});

test('ingen service worker i en ramme', () => {
  const html = laes('app/public/index.html');
  const i = html.indexOf("navigator.serviceWorker.register('/sw.js')");
  const vagt = html.lastIndexOf('I_RAMME', i);
  assert.ok(i > 0 && vagt > 0 && i - vagt < 400, 'register() skal staa i else-grenen efter I_RAMME-tjekket');
});

test('serveren udleverer glas.css og fonten, og intet andet fra /fonts', () => {
  const srv = laes('app/server.js');
  const m = /if \(req\.method === 'GET' && (\/\^\\\/\(app[^\n]*?\$\/)\.test\(p\)\)/.exec(srv);
  assert.ok(m, 'statik-reglen ikke fundet');
  const re = new Function('return ' + m[1])();
  for (const ok of ['/glas.css', '/fonts/inter-latin-wght-normal.woff2', '/style.css']) assert.ok(re.test(ok), ok);
  for (const nej of ['/fonts/../server.js', '/fonts/Inter-OFL.txt', '/fonts/x.woff2/../../a', '/glas.css.map']) assert.ok(!re.test(nej), nej);
  assert.ok(fs.existsSync(path.join(ROD, 'app/public/fonts/inter-latin-wght-normal.woff2')));
  assert.ok(fs.existsSync(path.join(ROD, 'app/public/fonts/Inter-OFL.txt')), 'fontens licens skal foelge med');
});
