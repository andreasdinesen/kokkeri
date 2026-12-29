/* v65: vin og champagne fra huti (vaerktoejet wine_cellar) i stedet for Cellarius.
 *  - rensVin: hutis svar er utrovaerdigt; whisky kommer aldrig med
 *  - ende til ende mod en falsk huti og en falsk AI: vinfeltets liste, vinforslag paa en
 *    opskrift, MCP-vaerktoejet get_wine_cellar, en huti uden wine_cellar, og en huti, der er nede
 *   node --test tests/vin.test.mjs      (port 9166) */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startFalskHuti, LAESENOEGLE, HEMMELIG_KROP, VINE } from './falsk_huti.mjs';

const H = createRequire(import.meta.url)('../app/huti.js');
const ROD = path.resolve(import.meta.dirname, '..');
const PORT = 9166;

test('rensVin: utrovaerdigt svar', () => {
  assert.equal(H.rensVin({ id: 1, type: 'whisky', name: 'Stauning' }), null);
  assert.equal(H.rensVin({ id: 'x', type: 'wine', name: 'A' }), null);
  assert.equal(H.rensVin({ id: 1, type: 'wine', name: ' ' }), null);
  const v = H.rensVin({ id: 1, type: 'wine', producer: '<img src=x onerror=alert(1)>Vietti', name: 'Barolo\u0000', vintage: 'NV', colour: '<b>', bottles: 'mange', place: '<i>Reol</i>', drinkTo: 1e9 });
  assert.deepEqual([v.producer, v.name, v.vintage, v.colour, v.bottles, v.place, v.drinkTo], ['Vietti', 'Barolo', null, '', 1, 'Reol', null]);
  assert.equal(H.rensVin({ id: 1, type: 'champagne', name: 'X', colour: 'red' }).colour, 'sparkling');
});

test('ende til ende', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kk-vin-'));
  const falsk = await startFalskHuti();
  const prompter = [];
  const ai = http.createServer((req, res) => {
    let krop = '';
    req.on('data', d => { krop += d; });
    req.on('end', () => {
      prompter.push(JSON.parse(krop).messages.map(m => m.content).join('\n'));
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ model: 'falsk', choices: [{ finish_reason: 'stop', message: { content:
        '{"foods":["game","hest"],"suggestions":[{"nr":1,"why":"Kraftig til vildt"},{"nr":1},{"nr":99}]}' } }] }));
    });
  });
  await new Promise(ok => ai.listen(0, '127.0.0.1', ok));
  let log = '';
  const p = spawn(process.execPath, ['app/server.js'], { cwd: ROD, stdio: ['ignore', 'pipe', 'pipe'],
    env: Object.assign({}, process.env, { BIND_PORT: String(PORT), DATA_DIR: dir, KOKKERI_HUTI_TIMEOUT_MS: '700' }) });
  p.stderr.on('data', d => { log += d; });
  await new Promise((ok, nej) => {
    const tid = setTimeout(() => nej(new Error('Kokkeri startede ikke:\n' + log)), 10000);
    p.stdout.on('data', d => { log += d; if (log.includes('lytter')) { clearTimeout(tid); ok(); } });
  });
  t.after(async () => { p.kill(); await falsk.stop(); ai.closeAllConnections(); ai.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  let cookie = '';
  const api = async (sti, body, headere) => {
    const r = await fetch(`http://127.0.0.1:${PORT}${sti}`, { method: body ? 'POST' : 'GET',
      headers: Object.assign({ cookie }, body ? { 'content-type': 'application/json' } : {}, headere), body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie');
    if (sc && !cookie) cookie = sc.split(';')[0];
    const tekst = await r.text();
    let j = null;
    try { j = JSON.parse(tekst); } catch (e) { /* tom */ }
    return { status: r.status, j, tekst };
  };
  const forbind = () => api('/api/huti/forbind', { url: falsk.base, key: LAESENOEGLE });
  await api('/api/register', { username: 'ejer', password: 'hemmeligt-kodeord' });
  await api('/api/items/bulk', { items: [{ id: 'opskr-hjort-01', kind: 'recipe', title: 'Hjortegryde', category: 'Hovedret', ingredients: ['1 hjortekølle', '2 dl piskefløde'] }] });
  await api('/api/settings', { settings: { ai_provider: 'openai', ai_url: `http://127.0.0.1:${ai.address().port}`, ai_model: 'falsk' } });

  await t.test('uden huti: 409 not_set', async () => {
    const r = await api('/api/vin/kaelder');
    assert.deepEqual([r.status, r.j.kode], [409, 'not_set']);
  });
  await t.test('vinlisten: samme vin to steder er én linje; champagne med; vinduet regnet ud', async () => {
    assert.equal((await forbind()).status, 200);
    const { wines } = (await api('/api/vin/kaelder')).j;
    assert.equal(wines.length, 2);
    assert.deepEqual([wines[0].bottles, wines[0].places, wines[0].window], [4, ['Kælder › Vinreol', 'Køkken'], 'in_window']);
    assert.deepEqual([wines[1].type, wines[1].colour, wines[1].window], ['champagne', 'sparkling', 'drink_soon']);
  });
  await t.test('vinforslag: kun flasker fra listen, ingen dubletter eller ukendte koder', async () => {
    const r = await api('/api/vin/forslag', { recipeId: 'opskr-hjort-01' });
    assert.equal(r.status, 200, r.tekst);
    assert.deepEqual([r.j.foods, r.j.suggestions.length, r.j.suggestions[0].name, r.j.suggestions[0].why], [['game'], 1, 'Barolo', 'Kraftig til vildt']);
    assert.equal(r.j.cellarUrl, falsk.base + '/bottles');
    assert.match(prompter.at(-1), /Hjortegryde[\s\S]*Barolo 2020[\s\S]*Bollinger Special Cuvée – champagne, Brut/);
  });
  await t.test('MCP: get_wine_cellar', async () => {
    const n = await api('/api/access/token', { label: 'x', scope: 'read', password: 'hemmeligt-kodeord' });
    const raa = JSON.stringify(n.j).match(/"(kok_[^"]+)"/);
    assert.ok(raa, n.tekst);
    const kald = async a => (await api('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_wine_cellar', arguments: a } }, { authorization: 'Bearer ' + raa[1], cookie: '' })).j.result;
    assert.equal((await kald({ dish: 'lam' })).structuredContent.wines.length, 2);
    assert.deepEqual((await kald({ type: 'champagne' })).structuredContent.wines.map(v => v.producer), ['Bollinger']);
  });
  await t.test('tom kaelder, huti uden wine_cellar, huti nede', async () => {
    falsk.vine = []; await forbind();
    assert.equal((await api('/api/vin/forslag', { text: 'lam' })).j.empty, true);
    falsk.vine = null; await forbind();
    let r = await api('/api/vin/kaelder');
    assert.deepEqual([r.status, r.j.kode], [424, 'no_cellar']);
    falsk.vine = VINE(); await forbind(); falsk.tilstand = '500';
    r = await api('/api/vin/kaelder');
    assert.deepEqual([r.status, r.j.kode], [424, 'failed']);
    assert.ok(!r.tekst.includes(HEMMELIG_KROP));
    assert.ok(!log.includes(LAESENOEGLE) && !/\[fejl\]/.test(log));
  });
  await t.test('de gamle Cellarius-adresser er vaek, og noeglen kan ikke gemmes laengere', async () => {
    assert.equal((await api('/api/cellarius/kaelder')).status, 404);
    const s = await api('/api/settings');
    assert.ok(!/cellarius/i.test(s.tekst));
  });
});
