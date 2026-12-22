/* Glemt kodeord: genoprettelseskoder og noedudgangen (app/gendan.js).
 *   node --test tests/gendan.test.mjs      (port 9163, eller KK_PROEVE_PORT_GENDAN)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROD = path.resolve(import.meta.dirname, '..');
const PORT = parseInt(process.env.KK_PROEVE_PORT_GENDAN || '9163', 10);
const KODE_RE = /[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}/;

function start(dir) {
  const p = spawn(process.execPath, ['app/server.js'], { cwd: ROD, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, BIND_PORT: String(PORT), DATA_DIR: dir } });
  const s = { log: '', stop: () => new Promise(ok => { p.once('exit', ok); p.kill(); }) };
  return new Promise((ok, nej) => {
    const t = setTimeout(() => { p.kill(); nej(new Error('startede ikke:\n' + s.log)); }, 10000);
    const paa = d => { s.log += d; if (s.log.includes('lytter')) { clearTimeout(t); ok(s); } };
    p.stdout.on('data', paa); p.stderr.on('data', paa);
  });
}
async function kald(sti, krop, cookie = '') {
  const r = await fetch(`http://127.0.0.1:${PORT}${sti}`, { method: krop ? 'POST' : 'GET',
    headers: { cookie, ...(krop ? { 'content-type': 'application/json' } : {}) }, body: krop && JSON.stringify(krop) });
  return { status: r.status, json: await r.json(), cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
}
const nyMappe = t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kk-gendan-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test('genoprettelseskoder: lav, brug én gang, gamle sessioner ryger', async t => {
  const dir = nyMappe(t);
  const s = await start(dir);
  t.after(() => s.stop());
  const a = await kald('/api/register', { username: 'anna', password: 'gammelt-kodeord' });
  const b = await kald('/api/register', { username: 'bo', password: 'bos-kodeord' });
  assert.equal(a.json.me.recoveryLeft, 0);

  assert.equal((await kald('/api/recovery-codes', { current: 'gammelt-kodeord' })).status, 401, 'kræver login');
  assert.equal((await kald('/api/recovery-codes', { current: 'forkert' }, a.cookie)).status, 401, 'kræver kodeordet');
  const foerste = (await kald('/api/recovery-codes', { current: 'gammelt-kodeord' }, a.cookie)).json.codes;
  const lavet = await kald('/api/recovery-codes', { current: 'gammelt-kodeord' }, a.cookie);
  const koder = lavet.json.codes;
  assert.equal(new Set(koder).size, 8);
  assert.equal(lavet.json.me.recoveryLeft, 8);

  const db = new DatabaseSync(path.join(dir, 'kokkeri.db'), { readOnly: true });
  const gemt = JSON.stringify(db.prepare('SELECT * FROM recovery_codes').all());
  db.close();
  for (const k of koder) assert.ok(!gemt.includes(k) && !gemt.includes(k.replace(/-/g, '')), 'kun hash i databasen');

  const prov = (username, code, password = 'helt-nyt-kodeord') => kald('/api/recover', { username, code, password });
  assert.equal((await prov('anna', foerste[0])).status, 401, 'de gamle koder er døde');
  assert.equal((await prov('bo', koder[0])).status, 401, 'en andens kode');
  const ukendt = await prov('findes-ikke', koder[0]);
  assert.deepEqual([ukendt.status, ukendt.json], [401, (await prov('anna', 'AAAA-AAAA-AAAA')).json], 'røber ikke, om brugeren findes');
  assert.equal((await prov('anna', '')).status, 401);
  assert.equal((await prov('anna', koder[0], 'kort')).status, 400);

  /* samme kode virker stadig (det korte kodeord brugte den ikke) - tastet sjusket */
  const ok = await prov('Anna', ' ' + koder[0].toLowerCase().replace(/-/g, ' '));
  assert.equal(ok.status, 200);
  assert.equal(ok.json.me.recoveryLeft, 7);
  assert.equal((await kald('/api/me', null, ok.cookie)).status, 200, 'logget ind');
  assert.equal((await kald('/api/me', null, a.cookie)).status, 401, 'den gamle session er lukket');
  assert.equal((await kald('/api/me', null, b.cookie)).status, 200, 'andre brugere er urørte');
  assert.equal((await prov('anna', koder[0])).status, 401, 'virker kun én gang');
  assert.equal((await kald('/api/login', { username: 'anna', password: 'gammelt-kodeord' })).status, 401);
  assert.equal((await kald('/api/login', { username: 'anna', password: 'helt-nyt-kodeord' })).status, 200);

  let sidste;
  for (let i = 0; i < 16; i++) sidste = await prov(i % 2 ? 'anna' : 'ANNA', 'AAAA-AAAA-AAAA');
  assert.equal(sidste.status, 429, 'gætteri bremses, også med store bogstaver');
});

test('nødudgangen: filen giver én kode i loggen, slettes, og koden udløber', async t => {
  const dir = nyMappe(t);
  const fil = path.join(dir, 'glemt-kodeord.txt');
  let s = await start(dir);
  t.after(() => s.stop());
  await kald('/api/register', { username: 'anna', password: 'gammelt-kodeord' });
  await kald('/api/register', { username: 'bo', password: 'bos-kodeord' });
  const genstart = async indhold => { await s.stop(); if (indhold !== null) fs.writeFileSync(fil, indhold); s = await start(dir); };

  await genstart('findes-ikke');
  assert.match(s.log, /findes ikke/);
  assert.doesNotMatch(s.log, KODE_RE);
  assert.doesNotMatch(s.log, /\[fejl\]/);

  await genstart('\uFEFFBo\r\n');
  assert.match(s.log, /Engangskode til bo:/);
  const boKode = s.log.match(KODE_RE)[0];
  assert.ok(!fs.existsSync(fil), 'filen er slettet');
  const db = new DatabaseSync(path.join(dir, 'kokkeri.db'));
  db.prepare('UPDATE recovery_codes SET expires_at = ?').run(new Date(Date.now() - 1000).toISOString());
  db.close();
  assert.equal((await kald('/api/recover', { username: 'bo', code: boKode, password: 'nyt-kodeord' })).status, 401, 'udløbet');

  await genstart('');                       // tom fil = den eneste administrator
  assert.match(s.log, /Engangskode til anna:/);
  const kode = s.log.match(KODE_RE)[0];
  await genstart(null);
  assert.doesNotMatch(s.log, KODE_RE, 'ingen ny kode ved næste genstart');
  const r = await kald('/api/recover', { username: 'anna', code: kode, password: 'nyt-kodeord' });
  assert.equal(r.status, 200);
  assert.equal(r.json.me.isAdmin, true);
});
