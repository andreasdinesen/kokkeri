'use strict';
/* Kokkeri – selvstændig server til Yggdrasil Panel
 * Node.js (>=22) uden npm-afhængigheder: node:http + node:sqlite + node:crypto.
 * Funktioner: brugere, sessions, kodeord (scrypt), passkeys (WebAuthn),
 * fælles data-API (items pr. kind), indstillinger, backup/restore,
 * opskrift-import fra URL (schema.org/Recipe JSON-LD), billed-proxy,
 * AI-proxy (Claude API, nøglen bor kun på serveren) og iCal-feed af madplanen.
 * Alt data ligger i SQLite i /data. Bygget efter samme opskrift som beanledger. */

const http = require('node:http');
const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');

const BIND_PORT = parseInt(process.env.BIND_PORT || '3000', 10);
const DATA_DIR = process.env.DATA_DIR || process.cwd();
const APP_DIR = __dirname;
const PUBLIC_DIR = path.join(APP_DIR, 'public');
/* Sidernes adresser deles med frontenden og sw.js - se app/shared/ruter.js. */
const ruter = require('./shared/ruter.js');
/* Netvagten (sikkerhedsreviewet 14/10-2026): ALLE kald til en adresse, en bruger har
 * angivet, gaar gennem den - DNS ved hvert kald, bundet til den tjekkede IP, hvert hop
 * i en viderestilling tjekket, interne adresser kun for admin. Se app/netvagt.js. */
const netvagt = require('./netvagt.js');
const APP_NAME = process.env.APP_NAME || 'Kokkeri';
const SESSION_DAYS = 90;
const DB_PATH = path.join(DATA_DIR, 'kokkeri.db');

/* Datatyper frontenden må gemme. Holdes som whitelist så API'et ikke kan
 * bruges som vilkårligt lager. */
const KINDS = new Set([
  'recipe',     // opskrift (titel, ingredienser, fremgangsmåde, kilde-URL ...)
  'recipeImage',// opskriftens foto (dataURL), id = opskriftens id. Ligger for sig selv,
                // saa listen kan hentes uden 100 KB billede pr. opskrift - se /api/image
  'planEntry',  // madplan-linje (dato + slot + opskrift eller fritekst)
  'shopItem',   // indkøbsliste-linje (tekst, evt. opskrift-reference, afdeling, afkrydset)
  'menu',       // gemt madplan-skabelon (ugedag+slot+opskrift pr. linje)
  'festmenu',   // menu til en anledning: flere retter + fælles indkøbsliste
  'pantryItem', // forråd (vare man har hjemme, evt. udløbsdato)
  'crawlSeen'   // side der ER hentet, men ikke havde en opskrift (springes over næste gang)
]);

/* ---------------- database ---------------- */
const db = new DatabaseSync(DB_PATH);
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  pass_salt TEXT NOT NULL,
  pass_hash TEXT NOT NULL,
  is_admin INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS credentials (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  jwk TEXT NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  label TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_items_kind ON items(kind);
/* Delings-siden slog shareToken op ved at parse ALLE opskrifter og .find()e.
 * Med et udtryks-indeks er det ét opslag - og /del/<token> kraever ikke login. */
CREATE INDEX IF NOT EXISTS idx_items_share ON items(json_extract(data, '$.shareToken'))
  WHERE json_extract(data, '$.shareToken') IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

/* --- adgangsnoegler og OAuth (MCP) ---
 * Access-tokens faar IKKE deres egen tabel: de ligger i tokens sammen med de
 * haandlavede noegler, bare med et client_id og et expires_at. Saa valideres de
 * ad PRAECIS samme vej (findToken) - én validering, ét sted at tilbagekalde. */
CREATE TABLE IF NOT EXISTS tokens (
  id TEXT PRIMARY KEY,
  hash TEXT NOT NULL UNIQUE,          -- sha256, aldrig klartekst
  user_id INTEGER NOT NULL,
  label TEXT,
  scope TEXT NOT NULL DEFAULT 'full', -- read | full
  client_id TEXT,                     -- sat = udstedt via OAuth, ikke i hånden
  created_at TEXT NOT NULL,
  last_used TEXT,
  expires_at INTEGER                  -- unix-sekunder; NULL = udloeber aldrig
);
CREATE INDEX IF NOT EXISTS idx_tokens_client ON tokens(client_id);
CREATE TABLE IF NOT EXISTS oauth_clients (
  id TEXT PRIMARY KEY, name TEXT NOT NULL,
  redirect_uris TEXT NOT NULL,        -- JSON-array, matches NOEJAGTIGT
  created_at INTEGER NOT NULL
);
-- AI-assistentens samtaler (v45): pr. bruger, saa en genindlaesning ikke
-- sletter dem. data = JSON-array af { role, content, tools?, fejl? }.
CREATE TABLE IF NOT EXISTS ai_samtaler (
  id TEXT PRIMARY KEY, user_id INTEGER NOT NULL,
  titel TEXT NOT NULL, data TEXT NOT NULL, opdateret TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_samtaler_bruger ON ai_samtaler(user_id, opdateret);
CREATE TABLE IF NOT EXISTS oauth_refresh (
  hash TEXT PRIMARY KEY,
  token_id TEXT NOT NULL, client_id TEXT NOT NULL,
  scope TEXT NOT NULL, user_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL, revoked_at INTEGER
);
`);

const gendan = require('./gendan.js').opret(db);   // glemt kodeord - se app/gendan.js

const q = {
  userByName: db.prepare('SELECT * FROM users WHERE lower(username) = lower(?)'),
  userById: db.prepare('SELECT * FROM users WHERE id = ?'),
  userCount: db.prepare('SELECT COUNT(*) AS n FROM users'),
  adminCount: db.prepare('SELECT COUNT(*) AS n FROM users WHERE is_admin = 1'),
  insertUser: db.prepare('INSERT INTO users (username, pass_salt, pass_hash, is_admin, created_at) VALUES (?,?,?,?,?)'),
  setPassword: db.prepare('UPDATE users SET pass_salt = ?, pass_hash = ? WHERE id = ?'),
  setAdmin: db.prepare('UPDATE users SET is_admin = ? WHERE id = ?'),
  deleteUser: db.prepare('DELETE FROM users WHERE id = ?'),
  allUsers: db.prepare(`SELECT u.id, u.username, u.is_admin, u.created_at,
      (SELECT COUNT(*) FROM credentials c WHERE c.user_id = u.id) AS passkeys
    FROM users u ORDER BY u.id`),
  insertSession: db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?,?,?,?)'),
  sessionByToken: db.prepare('SELECT * FROM sessions WHERE token = ?'),
  deleteSession: db.prepare('DELETE FROM sessions WHERE token = ?'),
  deleteUserSessions: db.prepare('DELETE FROM sessions WHERE user_id = ?'),
  purgeSessions: db.prepare('DELETE FROM sessions WHERE expires_at < ?'),
  credById: db.prepare('SELECT * FROM credentials WHERE id = ?'),
  credsByUser: db.prepare('SELECT id, label, created_at FROM credentials WHERE user_id = ? ORDER BY created_at'),
  insertCred: db.prepare('INSERT INTO credentials (id, user_id, jwk, counter, label, created_at) VALUES (?,?,?,?,?,?)'),
  updateCounter: db.prepare('UPDATE credentials SET counter = ? WHERE id = ?'),
  deleteCred: db.prepare('DELETE FROM credentials WHERE id = ? AND user_id = ?'),
  deleteUserCreds: db.prepare('DELETE FROM credentials WHERE user_id = ?'),
  samtaleListe: db.prepare('SELECT id, titel, opdateret, length(data) AS str FROM ai_samtaler WHERE user_id = ? ORDER BY opdateret DESC LIMIT 100'),
  samtaleHent: db.prepare('SELECT * FROM ai_samtaler WHERE id = ? AND user_id = ?'),
  samtaleGem: db.prepare(`INSERT INTO ai_samtaler (id, user_id, titel, data, opdateret) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET titel = excluded.titel, data = excluded.data, opdateret = excluded.opdateret
    WHERE ai_samtaler.user_id = excluded.user_id`),
  samtaleSlet: db.prepare('DELETE FROM ai_samtaler WHERE id = ? AND user_id = ?'),
  samtaleSletBruger: db.prepare('DELETE FROM ai_samtaler WHERE user_id = ?'),
  /* Hver bruger beholder de 100 nyeste - aeldre ryger, naar en ny gemmes. */
  samtaleRyd: db.prepare(`DELETE FROM ai_samtaler WHERE user_id = ? AND id NOT IN
    (SELECT id FROM ai_samtaler WHERE user_id = ? ORDER BY opdateret DESC LIMIT 100)`),
  itemsAll: db.prepare('SELECT kind, data FROM items WHERE deleted = 0'),
  itemsByKind: db.prepare('SELECT data FROM items WHERE kind = ? AND deleted = 0'),
  itemById: db.prepare('SELECT * FROM items WHERE id = ?'),
  /* Listerne sender de RAA JSON-strenge videre. data-kolonnen ER allerede JSON,
   * saa JSON.parse -> JSON.stringify var ren spildtid og en hukommelsesspids. */
  rawExcept: db.prepare(`SELECT data FROM items WHERE deleted = 0 AND kind NOT IN ('recipeImage', 'crawlSeen')`),
  rawByKind: db.prepare('SELECT data FROM items WHERE kind = ? AND deleted = 0'),
  imageById: db.prepare(`SELECT data, updated_at FROM items WHERE id = ? AND kind = 'recipeImage' AND deleted = 0`),
  recipeByShare: db.prepare(`SELECT data FROM items WHERE kind = 'recipe' AND deleted = 0
    AND json_extract(data, '$.shareToken') = ?`),
  recipeById: db.prepare(`SELECT data FROM items WHERE id = ? AND kind = 'recipe' AND deleted = 0`),
  upsertItem: db.prepare(`INSERT INTO items (id, kind, data, updated_at, deleted) VALUES (?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET kind = excluded.kind, data = excluded.data,
      updated_at = excluded.updated_at, deleted = excluded.deleted`),
  wipeItems: db.prepare('DELETE FROM items'),
  deleteByKind: db.prepare('DELETE FROM items WHERE kind = ?'),
  countByKind: db.prepare('SELECT COUNT(*) AS n FROM items WHERE kind = ? AND deleted = 0'),
  /* --- noegler og OAuth --- */
  insertToken: db.prepare(`INSERT INTO tokens (id, hash, user_id, label, scope, client_id, created_at, expires_at)
    VALUES (?,?,?,?,?,?,?,?)`),
  /* Udloebstjekket SKAL staa her: uden det lever et access-token evigt,
   * uanset hvad expires_in lovede klienten. */
  tokenByHash: db.prepare(`SELECT * FROM tokens WHERE hash = ?
    AND (expires_at IS NULL OR expires_at > ?)`),
  touchToken: db.prepare('UPDATE tokens SET last_used = ? WHERE id = ?'),
  deleteToken: db.prepare('DELETE FROM tokens WHERE id = ? AND user_id = ?'),
  deleteTokensForClient: db.prepare('DELETE FROM tokens WHERE client_id = ?'),
  /* Egne noegler i UI'et: OAuth-udstedte hoerer under "Forbundne apps". */
  ownTokens: db.prepare(`SELECT id, label, scope, created_at, last_used FROM tokens
    WHERE user_id = ? AND client_id IS NULL ORDER BY created_at DESC`),
  insertClient: db.prepare('INSERT INTO oauth_clients (id, name, redirect_uris, created_at) VALUES (?,?,?,?)'),
  clientById: db.prepare('SELECT id, name, redirect_uris FROM oauth_clients WHERE id = ?'),
  /* En registrering er IKKE en forbindelse: klienten registrerer sig ved hvert
   * forsoeg, ogsaa dem man siger nej til. Vis kun dem med et levende token. */
  connectedClients: db.prepare(`SELECT c.id, c.name, c.created_at,
      (SELECT MAX(t.created_at) FROM tokens t WHERE t.client_id = c.id) AS last_token
    FROM oauth_clients c
    WHERE EXISTS (SELECT 1 FROM tokens t WHERE t.client_id = c.id)
    ORDER BY c.created_at DESC`),
  deleteClient: db.prepare('DELETE FROM oauth_clients WHERE id = ?'),
  insertRefresh: db.prepare(`INSERT INTO oauth_refresh (hash, token_id, client_id, scope, user_id, created_at)
    VALUES (?,?,?,?,?,?)`),
  refreshByHash: db.prepare('SELECT * FROM oauth_refresh WHERE hash = ? AND revoked_at IS NULL'),
  revokeRefresh: db.prepare('UPDATE oauth_refresh SET revoked_at = ? WHERE hash = ?'),
  revokeRefreshForClient: db.prepare('UPDATE oauth_refresh SET revoked_at = ? WHERE client_id = ? AND revoked_at IS NULL'),
  purgeTokens: db.prepare('DELETE FROM tokens WHERE expires_at IS NOT NULL AND expires_at < ?'),
  /* Klienter der aldrig blev til en forbindelse ryddes efter en uge. */
  purgeClients: db.prepare(`DELETE FROM oauth_clients WHERE created_at < ?
    AND NOT EXISTS (SELECT 1 FROM tokens t WHERE t.client_id = oauth_clients.id)`),
  allSettings: db.prepare('SELECT key, value FROM settings'),
  getSetting: db.prepare('SELECT value FROM settings WHERE key = ?'),
  setSetting: db.prepare('INSERT INTO settings (key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
};

const nowIso = () => new Date().toISOString();
const setting = (key, dflt) => { const r = q.getSetting.get(key); return r ? r.value : dflt; };

/* kalender-token til iCal-abonnement (kalender-apps kan ikke sende cookies) */
if (!setting('ical_token', '')) {
  q.setSetting.run('ical_token', crypto.randomBytes(16).toString('hex'));
}

/* ---------------- billeder ligger for sig selv ----------------
 * Et foto fylder ~100 KB som dataURL. Laa det i opskriften, sendte /api/items
 * hele biblioteket med billeder og alt (248 MB ved 2534 opskrifter) ved hvert
 * login. Nu bor billedet i sit eget item med id "img-<opskriftens id>", og
 * opskriften har kun `imageVer` - et stempel der goer /api/image/<id>?v=<ver>
 * cachebar for evigt, samtidig med at et nyt foto giver en ny URL. */
const imgId = rid => 'img-' + rid;

function migrateImagesOut() {
  if (setting('images_split', '') === '1') return;
  const rows = db.prepare(`SELECT id, data FROM items WHERE kind = 'recipe' AND deleted = 0`).all();
  const stamp = nowIso();
  let n = 0;
  db.exec('BEGIN');
  try {
    for (const row of rows) {
      let r;
      try { r = JSON.parse(row.data); } catch (e) { continue; }
      if (typeof r.image !== 'string' || !r.image.startsWith('data:')) continue;
      const ver = String(Date.parse(r.updatedAt || '') || Date.now());
      q.upsertItem.run(imgId(row.id), 'recipeImage',
        JSON.stringify({ id: imgId(row.id), kind: 'recipeImage', dataUrl: r.image }), stamp, 0);
      delete r.image;
      delete r.imageRemote;
      r.imageVer = ver;
      q.upsertItem.run(row.id, 'recipe', JSON.stringify(r), r.updatedAt || stamp, 0);
      n++;
    }
    q.setSetting.run('images_split', '1');
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  if (n) console.log(`Kokkeri: flyttede ${n} billeder ud af opskrifterne (engangs-migrering)`);
}
migrateImagesOut();

/* dataURL -> {type, buf}. Ugyldigt input giver null frem for at kaste. */
function decodeDataUrl(s) {
  const m = /^data:([^;,]+)(;base64)?,/.exec(String(s || ''));
  if (!m) return null;
  const rest = s.slice(m[0].length);
  try {
    return { type: m[1], buf: m[2] ? Buffer.from(rest, 'base64') : Buffer.from(decodeURIComponent(rest), 'utf8') };
  } catch (e) { return null; }
}

/* ---------------- helpers ---------------- */
const b64u = buf => Buffer.from(buf).toString('base64url');
const fromB64u = s => Buffer.from(String(s || ''), 'base64url');
const sha256 = buf => crypto.createHash('sha256').update(buf).digest();

function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
}
function verifyPassword(user, password) {
  const h = Buffer.from(hashPassword(password, user.pass_salt), 'hex');
  const stored = Buffer.from(user.pass_hash, 'hex');
  return h.length === stored.length && crypto.timingSafeEqual(h, stored);
}
function createSession(res, userId, secure) {
  const token = crypto.randomBytes(32).toString('hex');
  const exp = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  q.insertSession.run(token, userId, nowIso(), exp);
  const cookie = [`kokkeri_session=${token}`, 'HttpOnly', 'Path=/', 'SameSite=Lax',
    `Max-Age=${SESSION_DAYS * 86400}`].concat(secure ? ['Secure'] : []).join('; ');
  res.setHeader('Set-Cookie', cookie);
}
function readCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach(p => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = p.slice(i + 1).trim();
  });
  return out;
}
function currentUser(req) {
  const token = readCookies(req).kokkeri_session;
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  const s = q.sessionByToken.get(token);
  if (!s) return null;
  if (s.expires_at < nowIso()) { q.deleteSession.run(token); return null; }
  const u = q.userById.get(s.user_id);
  if (!u) { q.deleteSession.run(token); return null; }
  u._token = token;
  return u;
}
function reqContext(req) {
  const proto = (String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim()) ||
    (req.socket.encrypted ? 'https' : 'http');
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost').split(',')[0].trim();
  const hostname = host.replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  return { origin: proto + '://' + host, rpId: hostname, secure: proto === 'https' };
}

/* simple rate limit for login attempts */
const attempts = new Map();
function rateLimited(key) {
  const now = Date.now();
  const a = attempts.get(key) || [];
  const recent = a.filter(t => now - t < 15 * 60e3);
  attempts.set(key, recent);
  return recent.length >= 15;
}
function noteAttempt(key) { (attempts.get(key) || attempts.set(key, []).get(key)).push(Date.now()); }

/* ---------------- CBOR (minimal decoder) ---------------- */
function cborDecodeFirst(buf) {
  let off = 0;
  function readLen(ai) {
    if (ai < 24) return ai;
    if (ai === 24) return buf[off++];
    if (ai === 25) { const v = buf.readUInt16BE(off); off += 2; return v; }
    if (ai === 26) { const v = buf.readUInt32BE(off); off += 4; return v; }
    if (ai === 27) { const v = Number(buf.readBigUInt64BE(off)); off += 8; return v; }
    throw new Error('cbor: unsupported length');
  }
  function read() {
    if (off >= buf.length) throw new Error('cbor: truncated');
    const ib = buf[off++], mt = ib >> 5, ai = ib & 31;
    if (mt === 7) {
      if (ai === 20) return false;
      if (ai === 21) return true;
      if (ai === 22 || ai === 23) return null;
      throw new Error('cbor: unsupported simple/float');
    }
    const len = readLen(ai);
    switch (mt) {
      case 0: return len;
      case 1: return -1 - len;
      case 2: { const v = buf.subarray(off, off + len); off += len; return Buffer.from(v); }
      case 3: { const v = buf.subarray(off, off + len).toString('utf8'); off += len; return v; }
      case 4: { const a = []; for (let i = 0; i < len; i++) a.push(read()); return a; }
      case 5: { const m = new Map(); for (let i = 0; i < len; i++) { const k = read(); m.set(k, read()); } return m; }
      default: throw new Error('cbor: unsupported major type');
    }
  }
  const v = read();
  return [v, off];
}

/* ---------------- WebAuthn ---------------- */
function coseToJwk(cose) {
  const kty = cose.get(1), alg = cose.get(3);
  if (kty === 2) { // EC2
    if (cose.get(-1) !== 1 || alg !== -7) throw new Error('Ukendt EC-kurve/algoritme');
    return { kty: 'EC', crv: 'P-256', x: b64u(cose.get(-2)), y: b64u(cose.get(-3)) };
  }
  if (kty === 3) { // RSA
    if (alg !== -257) throw new Error('Ukendt RSA-algoritme');
    return { kty: 'RSA', n: b64u(cose.get(-1)), e: b64u(cose.get(-2)) };
  }
  throw new Error('Ukendt nøgletype');
}
function parseAuthData(authData) {
  if (authData.length < 37) throw new Error('authData for kort');
  const out = {
    rpIdHash: authData.subarray(0, 32),
    flags: authData[32],
    counter: authData.readUInt32BE(33)
  };
  if (out.flags & 0x40) { // attested credential data
    const credIdLen = authData.readUInt16BE(53);
    out.credId = authData.subarray(55, 55 + credIdLen);
    const [cose] = cborDecodeFirst(authData.subarray(55 + credIdLen));
    out.cose = cose;
  }
  return out;
}
function verifyClientData(cdJson, expectType, expectChallenge, expectOrigin) {
  let cd;
  try { cd = JSON.parse(cdJson.toString('utf8')); } catch (e) { throw new Error('Ugyldig clientData'); }
  if (cd.type !== expectType) throw new Error('Forkert clientData-type');
  if (cd.challenge !== expectChallenge) throw new Error('Challenge matcher ikke');
  if (cd.origin !== expectOrigin) throw new Error('Origin matcher ikke (' + cd.origin + ' ≠ ' + expectOrigin + ')');
  return cd;
}
function verifyAssertionSignature(jwkJson, authData, cdJson, sig) {
  const key = crypto.createPublicKey({ key: JSON.parse(jwkJson), format: 'jwk' });
  const signed = Buffer.concat([authData, sha256(cdJson)]);
  return crypto.verify('sha256', signed, key, sig);
}

/* challenge store (in-memory, kortlivet) */
const challenges = new Map();
function issueChallenge(data) {
  const id = crypto.randomBytes(16).toString('hex');
  challenges.set(id, Object.assign({ exp: Date.now() + 5 * 60e3 }, data));
  if (challenges.size > 1000) {
    for (const [k, v] of challenges) if (v.exp < Date.now()) challenges.delete(k);
  }
  return id;
}
function takeChallenge(id) {
  const c = challenges.get(id);
  challenges.delete(id);
  if (!c || c.exp < Date.now()) return null;
  return c;
}

/* ---------------- HTTP plumbing ---------------- */
function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(body);
}
const err = (res, code, message) => send(res, code, { error: message });

/* Felterne oversigten, madplanen og soegningen har brug for. Resten af
 * opskriften (fremgangsmaade, noter, ernaering ...) hentes foerst naar man
 * aabner den - se GET /api/items/<id>. */
const KORT_FELTER = ['id', 'kind', 'title', 'category', 'sourceCategory', 'catChecked',
  'tags', 'rating', 'favorite', 'toTry', 'shareToken', 'servings', 'yieldText', 'prepMin', 'cookMin', 'totalMin',
  'timesCooked', 'lastCooked', 'createdAt', 'updatedAt', 'imageVer', 'url',
  'book', 'bookAuthor', 'bookPage'];

/* Skriver {"items":[...]} ud i bidder. Raekkerne ER allerede JSON-tekst i
 * data-kolonnen, saa de konkateneres direkte: ingen JSON.parse -> JSON.stringify
 * og ingen kaempe streng i heapen (det var 1,3 GB pr. kald ved 2534 opskrifter). */
function streamItems(res, rows, kunKort) {
  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.write('{"items":[');
  let bid = '', foerste = true;
  for (const row of rows) {
    let tekst = row.data;
    if (kunKort) {
      let o;
      try { o = JSON.parse(tekst); } catch (e) { continue; }
      if (o.kind === 'recipe') {
        const kort = {};
        for (const k of KORT_FELTER) if (o[k] !== undefined) kort[k] = o[k];
        kort.partial = true;          // frontenden ved, at resten mangler
        tekst = JSON.stringify(kort);
      }
    }
    bid += (foerste ? '' : ',') + tekst;
    foerste = false;
    if (bid.length > 262144) { res.write(bid); bid = ''; }
  }
  res.write(bid + ']}');
  res.end();
}

function readBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > (maxBytes || 25e6)) { reject(new Error('For stor forespørgsel')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch (e) { reject(new Error('Ugyldig JSON')); }
    });
    req.on('error', reject);
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2'
};
function serveStatic(res, relPath, dir = PUBLIC_DIR) {
  const full = path.normalize(path.join(dir, relPath));
  if (!full.startsWith(dir)) return err(res, 404, 'Ikke fundet');
  fs.readFile(full, (e, data) => {
    if (e) return err(res, 404, 'Ikke fundet');
    // no-store paa HTML: Cloudflare edge-cacher .js/.css i timevis (den ignorerer
    // no-cache), men ikke HTML - og HTML'en peger paa versionerede ?v=N-URL'er,
    // saa en ny release altid slaar igennem med det samme.
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(full)] || 'application/octet-stream',
      'Cache-Control': path.extname(full) === '.html' ? 'no-store' : 'no-cache',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(data);
  });
}

/* ---------------- validation ---------------- */
const USERNAME_RE = /^[a-zA-Z0-9._æøåÆØÅ-]{2,32}$/;
function validPassword(p) { return typeof p === 'string' && p.length >= 8 && p.length <= 200; }

/* Whitelist af setting-nøgler frontenden må skrive. `app` er hoved-JSON'en
 * med parametre; `logo` er et data-URL-billede. `ai_key` er Claude API-nøglen –
 * den gemmes her, men returneres ALDRIG til frontenden (kun aiKeySet: true). */
const SETTING_KEYS = new Set(['app', 'logo', 'allow_registration', 'ai_key', 'ai_model',
  'ai_provider', 'ai_url', 'ha_url', 'ha_token', 'ha_entity', 'todoist_token', 'todoist_project', 'tilbud',
  'doda_url', 'doda_key', 'doda_project', 'doda_context',
  'cellarius_url', 'cellarius_key', 'cellarius_account']);
const SETTING_MAX = { app: 200000, logo: 900000, allow_registration: 4, ai_key: 300, ai_model: 100,
  ai_provider: 20, ai_url: 300,
  ha_url: 300, ha_token: 2000, ha_entity: 200, todoist_token: 200, todoist_project: 120, tilbud: 20000,
  doda_url: 300, doda_key: 300, doda_project: 120, doda_context: 120,
  cellarius_url: 300, cellarius_key: 300, cellarius_account: 100 };

/* v33: "Frokost" kom til som standard-kategori. Frontenden fletter standarden
 * med de GEMTE indstillinger, og den gemte liste vinder - saa en installation,
 * der én gang har trykket Gem under Indstillinger, ville aldrig se den nye
 * kategori. Derfor én gang her, hvor vi kan naa den uden en indlogget bruger.
 * Markeret i settings, saa den ikke kommer igen, hvis man fjerner den igen med
 * vilje: det er brugerens liste, ikke vores. */
function migrateFrokostKategori() {
  if (setting('cat_frokost', '') === '1') return;
  let a = null;
  try { a = JSON.parse(setting('app', '')); } catch (e) {}
  if (a && Array.isArray(a.categories)) {
    const har = a.categories.some(c => String(c || '').trim().toLowerCase() === 'frokost');
    if (!har) {
      /* samme plads som i standard-listen: lige efter Morgenmad, ellers sidst */
      const i = a.categories.findIndex(c => String(c || '').trim().toLowerCase() === 'morgenmad');
      a.categories.splice(i >= 0 ? i + 1 : a.categories.length, 0, 'Frokost');
      q.setSetting.run('app', JSON.stringify(a).slice(0, SETTING_MAX.app));
      console.log('Kokkeri: kategorien "Frokost" lagt til de gemte kategorier (engangs-migrering)');
    }
  }
  q.setSetting.run('cat_frokost', '1');
}
migrateFrokostKategori();

function sanitizeItem(it) {
  if (!it || typeof it !== 'object') return null;
  if (typeof it.id !== 'string' || !/^[0-9a-zA-Z-]{6,64}$/.test(it.id)) return null;
  if (typeof it.kind !== 'string' || !KINDS.has(it.kind)) return null;
  const clean = Object.assign({}, it);
  delete clean._token;
  const json = JSON.stringify(clean);
  if (json.length > 200000) return null;
  return { id: it.id, kind: it.kind, json, deleted: it.deleted ? 1 : 0 };
}
function meJson(u) {
  return {
    id: u.id, username: u.username, isAdmin: !!u.is_admin, recoveryLeft: gendan.tilbage(u.id),
    passkeys: q.credsByUser.all(u.id).map(c => ({ id: c.id, label: c.label || 'Passkey', created: c.created_at }))
  };
}
function appSettingsJson() {
  const out = {};
  for (const row of q.allSettings.all()) {
    if (row.key === 'app') { try { out.app = JSON.parse(row.value); } catch (e) { out.app = {}; } }
    else if (row.key === 'logo') out.logo = row.value;
  }
  /* aiKeySet = "AI er klar til brug" uanset udbyder */
  out.aiProvider = setting('ai_provider', 'claude');
  out.aiUrl = setting('ai_url', '');
  out.aiKeySet = out.aiProvider === 'openai' ? !!setting('ai_url', '') : !!setting('ai_key', '');
  out.aiModel = setting('ai_model', '');
  /* Home Assistant + Todoist: tokens forlader aldrig serveren */
  out.haUrl = setting('ha_url', '');
  out.haEntity = setting('ha_entity', '');
  out.haSet = !!(setting('ha_url', '') && setting('ha_token', '') && setting('ha_entity', ''));
  out.todoistProject = setting('todoist_project', '');
  out.todoistSet = !!setting('todoist_token', '');
  /* doda (v46): noeglen forlader aldrig serveren - kun om den er sat. */
  out.dodaUrl = setting('doda_url', '');
  out.dodaProject = setting('doda_project', '');
  out.dodaContext = setting('doda_context', '');
  out.dodaSet = !!(setting('doda_url', '') && setting('doda_key', ''));
  /* Cellarius (vinkaelderen): heller ikke dens noegle forlader serveren. */
  out.cellariusUrl = setting('cellarius_url', '');
  out.cellariusAccount = setting('cellarius_account', '');
  out.cellariusSet = !!setting('cellarius_key', '');
  /* huti (v55): husstandens fryser/koeleskab/spisekammer. Noeglen forlader aldrig
   * serveren - kun hutiKeySet, adressen og sidste tests tal (app/huti.js). */
  Object.assign(out, hutiForb.offentlig());
  /* Tilbud (v44): postnummer, radius og butikker - intet hemmeligt. */
  out.tilbud = tilbudOpsaetning();
  return out;
}

/* ---------------- opskrift-import (schema.org/Recipe) ---------------- */
/* De fleste opskrift-sider (Valdemarsro, Arla, madensverden, NYT Cooking ...)
 * indlejrer opskriften som JSON-LD. Vi henter siden, finder Recipe-objektet og
 * normaliserer det. Findes intet, returneres sidens rene tekst, saa frontenden
 * kan lade AI'en udtraekke opskriften i stedet. */
const FETCH_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'da,en;q=0.8'
};

/* Headers til crawl: brugerens egen cookie/user-agent er VALGFRI - offentlige
 * sider (fx valdemarsro.dk) kraever ingenting, abonnements-sider kraever cookien.
 * Cookien gemmes aldrig; den foelger med i hvert kald fra frontenden. */
function crawlHeaders(body) {
  const h = Object.assign({}, FETCH_HEADERS);
  const cookie = String((body && body.cookie) || '').replace(/[\r\n]/g, '').trim();
  if (cookie) h['Cookie'] = cookie.slice(0, 8000);
  const ua = String((body && body.userAgent) || '').replace(/[\r\n]/g, '').trim();
  if (ua) h['User-Agent'] = ua.slice(0, 400);
  const ref = String((body && body.referer) || '').replace(/[\r\n]/g, '').trim();
  if (ref) h['Referer'] = ref.slice(0, 500);
  return h;
}
/* groft tjek: fik vi en login-side i stedet for indholdet? */
function looksLikeLogin(html) {
  const head = String(html || '').slice(0, 4000).toLowerCase();
  return /<form[^>]*(login|signin|log-ind)/.test(head) ||
    (/type=["']password["']/.test(head) && !/recipe/i.test(head));
}

function decodeEntities(s) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', deg: '°',
    aring: 'å', Aring: 'Å', aelig: 'æ', AElig: 'Æ', oslash: 'ø', Oslash: 'Ø',
    frac12: '½', frac14: '¼', frac34: '¾', eacute: 'é', uuml: 'ü', ouml: 'ö', auml: 'ä' };
  return String(s || '')
    .replace(/&#x([0-9a-fA-F]+);/g, (m, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(+d))
    .replace(/&([a-zA-Z]+);/g, (m, n) => named[n] !== undefined ? named[n] : m);
}
function stripHtml(html) {
  return decodeEntities(String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h\d|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' '))
    .replace(/[ \t]+/g, ' ')
    .replace(/\n[ \t]*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
/* ISO 8601-varighed (PT1H30M) -> minutter */
function isoDurationToMin(v) {
  const m = String(v || '').match(/^-?P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/);
  if (!m) return null;
  const min = (+m[1] || 0) * 1440 + (+m[2] || 0) * 60 + (+m[3] || 0) + (+m[4] || 0) / 60;
  return min ? Math.round(min) : null;
}
function asText(v) {
  if (v == null) return '';
  if (typeof v === 'string') return decodeEntities(v.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
  if (Array.isArray(v)) return v.map(asText).filter(Boolean).join(', ');
  if (typeof v === 'object') return asText(v.name || v.text || v['@value'] || '');
  return String(v);
}
function imageUrlOf(v) {
  if (!v) return '';
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return imageUrlOf(v[0]);
  if (typeof v === 'object') return imageUrlOf(v.url || v.contentUrl || '');
  return '';
}
function findRecipeNode(node, depth) {
  if (!node || typeof node !== 'object' || (depth || 0) > 6) return null;
  if (Array.isArray(node)) {
    for (const n of node) { const r = findRecipeNode(n, (depth || 0) + 1); if (r) return r; }
    return null;
  }
  const t = node['@type'];
  const types = Array.isArray(t) ? t : (t ? [t] : []);
  if (types.some(x => String(x).toLowerCase() === 'recipe')) return node;
  for (const key of ['@graph', 'mainEntity', 'mainEntityOfPage', 'itemListElement', 'item']) {
    if (node[key]) { const r = findRecipeNode(node[key], (depth || 0) + 1); if (r) return r; }
  }
  return null;
}
function instructionsOf(v, out) {
  out = out || [];
  if (!v) return out;
  if (typeof v === 'string') {
    /* nogle sider har hele fremgangsmaaden som een streng med linjeskift */
    decodeEntities(v.replace(/<[^>]+>/g, '\n')).split(/\n+/)
      .map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean).forEach(s => out.push(s));
    return out;
  }
  if (Array.isArray(v)) { v.forEach(x => instructionsOf(x, out)); return out; }
  if (typeof v === 'object') {
    const t = String(v['@type'] || '').toLowerCase();
    if (t === 'howtosection') {
      const name = asText(v.name);
      if (name) out.push('## ' + name);
      instructionsOf(v.itemListElement, out);
      return out;
    }
    const txt = asText(v.text || v.name);
    if (txt) out.push(txt);
    else instructionsOf(v.itemListElement, out);
    return out;
  }
  return out;
}
function normalizeRecipe(node, pageUrl) {
  const yieldRaw = asText(node.recipeYield);
  const servings = (() => { const m = yieldRaw.match(/\d+/); return m ? +m[0] : null; })();
  const ingredients = (Array.isArray(node.recipeIngredient) ? node.recipeIngredient
    : Array.isArray(node.ingredients) ? node.ingredients
    : (node.recipeIngredient || node.ingredients) ? [node.recipeIngredient || node.ingredients] : [])
    .map(asText).filter(Boolean);
  return {
    title: asText(node.name),
    description: asText(node.description),
    image: imageUrlOf(node.image),
    ingredients,
    instructions: instructionsOf(node.recipeInstructions).filter(Boolean),
    prepMin: isoDurationToMin(node.prepTime),
    cookMin: isoDurationToMin(node.cookTime),
    totalMin: isoDurationToMin(node.totalTime),
    servings,
    yieldText: yieldRaw,
    category: asText(node.recipeCategory),
    cuisine: asText(node.recipeCuisine),
    keywords: asText(node.keywords),
    author: asText(node.author),
    url: pageUrl
  };
}
/* Microdata-fallback (itemtype="schema.org/Recipe" + itemprop=...) - bruges af
 * bl.a. Valdemarsro. Uden DOM noejes vi med robuste heuristikker: alle props
 * soeges fra Recipe-scopets start og frem. */
function mdProp(scope, prop, all) {
  const re = new RegExp(
    `<([a-z0-9]+)([^>]*\\bitemprop=["']${prop}["'][^>]*)>([\\s\\S]*?)<\\/\\1>|<[^>]*\\bitemprop=["']${prop}["'][^>]*?(?:content|datetime)=["']([^"']+)["'][^>]*\\/?>|<[^>]*(?:content|datetime)=["']([^"']+)["'][^>]*\\bitemprop=["']${prop}["'][^>]*\\/?>`,
    'gi');
  const out = [];
  let m;
  while ((m = re.exec(scope))) {
    /* content/datetime-attribut vinder over indre tekst (fx PT45M) */
    const attrs = m[2] || '';
    const attrVal = (attrs.match(/(?:content|datetime)=["']([^"']+)["']/i) || [])[1];
    const v = attrVal || m[4] || m[5] || stripHtml(m[3] || '');
    if (v && String(v).trim()) out.push(String(v).trim());
    if (!all) break;
  }
  return all ? out : (out[0] || '');
}
function microdataRecipe(html, pageUrl) {
  const idx = html.search(/itemtype=["']https?:\/\/schema\.org\/Recipe["']/i);
  if (idx < 0) return null;
  const scope = html.slice(Math.max(0, html.lastIndexOf('<', idx)));
  const ingredients = mdProp(scope, 'recipeIngredient', true)
    .concat(mdProp(scope, 'ingredients', true))
    .map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (!ingredients.length) return null;
  const instructions = [];
  for (const block of mdProp(scope, 'recipeInstructions', true)) {
    block.split(/\n+/).map(s => s.trim()).filter(Boolean).forEach(s => instructions.push(s));
  }
  const titleM = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const ogTitle = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) ||
                  html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i);
  const ogImg = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) ||
                html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
  const yieldRaw = mdProp(scope, 'recipeYield');
  const servM = yieldRaw.match(/\d+/);
  return {
    title: mdProp(scope, 'headline') || (ogTitle ? decodeEntities(ogTitle[1]) : '') ||
           mdProp(scope, 'name') || (titleM ? decodeEntities(titleM[1]).trim() : ''),
    description: mdProp(scope, 'description'),
    image: ogImg ? ogImg[1] : imageUrlOf(mdProp(scope, 'image')),
    ingredients,
    instructions,
    prepMin: isoDurationToMin(mdProp(scope, 'prepTime')),
    cookMin: isoDurationToMin(mdProp(scope, 'cookTime')),
    totalMin: isoDurationToMin(mdProp(scope, 'totalTime')),
    servings: servM ? +servM[0] : null,
    yieldText: yieldRaw,
    category: mdProp(scope, 'recipeCategory'),
    cuisine: mdProp(scope, 'recipeCuisine'),
    keywords: mdProp(scope, 'keywords'),
    author: '',
    url: pageUrl
  };
}
function extractRecipe(html, pageUrl) {
  const blocks = [...html.matchAll(/<script[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  for (const b of blocks) {
    let json;
    const raw = b[1].trim().replace(/^\s*<!--/, '').replace(/-->\s*$/, '');
    try { json = JSON.parse(raw); } catch (e) { continue; }
    const node = findRecipeNode(json, 0);
    if (node) {
      const r = normalizeRecipe(node, pageUrl);
      if (r.title && (r.ingredients.length || r.instructions.length)) return r;
    }
  }
  const md = microdataRecipe(html, pageUrl);
  if (md && md.title) return md;
  return null;
}
/* Gennem netvagten: intern adresse kun for admin (`tilladPrivat`), hver viderestilling
 * tjekkes. En fejl i forbindelsen kastes med `kode` - kalderen viser den samme besked
 * (NET_FEJL_SIDE) uanset om adressen var blokeret, ukendt, lukket eller langsom. */
const NET_FEJL_SIDE = 'Kunne ikke hente siden – tjek adressen, eller prøv igen senere';
async function fetchPage(url, tilladPrivat) {
  const r = await netvagt.vagtFetch(url, { headers: FETCH_HEADERS, timeoutMs: 20000, maksBytes: 8e6, tilladPrivat: !!tilladPrivat });
  if (!r.ok) { const e = new Error('Siden svarede ' + r.status); e.sideStatus = r.status; throw e; }
  return await r.text();
}

/* ---------------- crawl-job (baggrund) ----------------
 * Et helt site kan vaere tusindvis af sider - derfor koerer importen som et job
 * PAA SERVEREN, saa brugeren kan lukke browseren imens. Kun ét job ad gangen.
 * Cookien lever kun i dette objekt (aldrig paa disk) og slettes naar jobbet er
 * faerdigt. Billeder gemmes som ekstern URL - frontenden kan hente dem lokalt
 * bagefter (canvas-skalering findes ikke i Node uden pakker). */
const crawlJob = {
  running: false, stop: false, startedAt: '', site: '',
  total: 0, done: 0, imported: 0, skipped: 0, failed: 0,
  current: '', error: '', cookie: '', userAgent: '', useAi: false, urls: [],
  tilladPrivat: false           // startet af en admin? (netvagten - interne adresser)
};

function crawlStatus() {
  return {
    running: crawlJob.running, site: crawlJob.site, startedAt: crawlJob.startedAt,
    total: crawlJob.total, done: crawlJob.done, imported: crawlJob.imported,
    skipped: crawlJob.skipped, failed: crawlJob.failed,
    current: crawlJob.current, error: crawlJob.error
  };
}

/* URL uden protokol/trailing slash - saa http/https og "/side" vs "/side/"
 * regnes som samme side, baade her og i frontendens filtrering */
function normUrl(u) {
  return String(u || '').replace(/^https?:\/\//i, '').replace(/\/+$/, '').toLowerCase();
}
function markSeen(url) {
  try {
    /* id udledes af URL'en, saa samme side aldrig giver to raekker */
    const id = 'seen-' + crypto.createHash('sha1').update(normUrl(url)).digest('hex').slice(0, 24);
    const stamp = nowIso();
    q.upsertItem.run(id, 'crawlSeen',
      JSON.stringify({ id, kind: 'crawlSeen', url, seenAt: stamp }), stamp, 0);
  } catch (e) {}
}

async function runCrawlJob() {
  const headers = crawlHeaders({ cookie: crawlJob.cookie, userAgent: crawlJob.userAgent });
  /* eksisterende titler = dublet-filter */
  const kendte = new Set(q.itemsByKind.all('recipe')
    .map(r => { try { return String(JSON.parse(r.data).title || '').toLowerCase().replace(/\s+/g, ' ').trim(); } catch (e) { return ''; } })
    .filter(Boolean));

  let afvist = 0;                 // 401/403 i traek - se nedenfor
  for (const url of crawlJob.urls) {
    if (crawlJob.stop) break;
    crawlJob.current = url;
    try {
      const r = await netvagt.vagtFetch(url, { headers, timeoutMs: 25000, maksBytes: 8e6, klip: true, tilladPrivat: crawlJob.tilladPrivat });
      if (r.status === 401 || r.status === 403) {
        /* Ét afvist svar stopper ikke hele jobbet - en enkelt side kan vaere
         * beskyttet, uden at resten er det. Men afviser sitet tre i traek (fx
         * bot-beskyttelse), er der ingen grund til at hamre videre paa det. */
        afvist++;
        crawlJob.failed++;
        crawlJob.done++;
        if (afvist >= 3) {
          crawlJob.error = crawlJob.cookie
            ? `${crawlJob.site} afviste hentningen (${r.status}) – din cookie virker ikke længere. Stoppet efter ${crawlJob.done} sider.`
            : `${crawlJob.site} afviser automatisk hentning (${r.status}) – sitet blokerer for robotter. ` +
              'Prøv »Importér fra URL« på en enkelt opskrift ad gangen, eller indsæt siden under »Indsat HTML«.';
          break;
        }
        await new Promise(r2 => setTimeout(r2, 1100 + Math.random() * 400));
        continue;
      }
      afvist = 0;
      if (!r.ok) { crawlJob.failed++; }
      else {
        const html = (await r.text()).slice(0, 8e6);
        if (looksLikeLogin(html)) {
          crawlJob.error = 'Fik en login-side retur – cookien er udløbet. Stoppet.';
          break;
        }
        let rec = extractRecipe(html, url);
        if (!rec && crawlJob.useAi) {
          try {
            const out = await aiMessage({
              system: `Du udtrækker madopskrifter af rå tekst. Svar KUN med ét JSON-objekt:
{"title": str, "description": str, "servings": tal|null, "prepMin": tal|null, "cookMin": tal|null,
"ingredients": [str], "instructions": [str], "category": str}
Findes der ingen opskrift, svar {"error":"ingen"}. Oversæt intet.`,
              messages: [{ role: 'user', content: stripHtml(html).slice(0, 20000) }],
              maxTokens: 3000
            });
            const j = parseAiJsonServer(out.text);
            if (j && j.title && Array.isArray(j.ingredients) && j.ingredients.length) {
              rec = { title: j.title, description: j.description || '', image: '', ingredients: j.ingredients.map(String),
                instructions: (j.instructions || []).map(String), prepMin: j.prepMin || null, cookMin: j.cookMin || null,
                totalMin: null, servings: j.servings || null, yieldText: '', category: j.category || '', keywords: '', url };
            }
          } catch (e) {}
        }
        const titel = rec && String(rec.title || '').toLowerCase().replace(/\s+/g, ' ').trim();
        if (!rec || !titel) {
          crawlJob.failed++;
          /* husk siden, saa den ikke hentes igen naeste gang - et sitemap er
           * fuldt af blogindlaeg, og uden dette bruges hele koeretiden paa dem */
          markSeen(url);
        }
        else if (kendte.has(titel)) crawlJob.skipped++;
        else {
          kendte.add(titel);
          const id = crypto.randomUUID();
          const item = {
            id, kind: 'recipe', title: rec.title, description: rec.description || '',
            image: rec.image || '', url,
            ingredients: rec.ingredients || [], instructions: rec.instructions || [],
            prepMin: rec.prepMin || null, cookMin: rec.cookMin || null, totalMin: rec.totalMin || null,
            servings: rec.servings || null, yieldText: rec.yieldText || '',
            /* serveren kender ikke brugerens kategoriliste - gem sidens egen
             * kategori raat, saa frontenden kan mappe den (guessCategory) */
            category: '', sourceCategory: rec.category || '',
            tags: rec.keywords ? String(rec.keywords).split(',').map(t => t.trim()).filter(Boolean).slice(0, 6) : [],
            rating: 0, favorite: false, toTry: false, notes: '', imageRemote: !!rec.image,
            createdAt: new Date().toISOString()
          };
          q.upsertItem.run(id, 'recipe', JSON.stringify(item), nowIso(), 0);
          crawlJob.imported++;
        }
      }
    } catch (e) {
      crawlJob.failed++;
    }
    crawlJob.done++;
    if (!crawlJob.stop) await new Promise(r2 => setTimeout(r2, 1100 + Math.random() * 400));
  }
  console.log(`[crawl] ${crawlJob.site}: ${crawlJob.imported} nye, ${crawlJob.skipped} dubletter, ${crawlJob.failed} uden opskrift`);
  crawlJob.running = false;
  crawlJob.current = '';
  crawlJob.cookie = '';       // hemmeligheden lever ikke laengere end jobbet
  crawlJob.userAgent = '';
  crawlJob.urls = [];
}

/* ---------------- doda (v46) ----------------
 * Kald svarer aldrig med en undtagelse, men { ok, data } / { ok: false, kode,
 * besked } - et netvaerksbrud og et afslag er to ting. En doda, der er nede, er
 * ikke en fejl i Kokkeri: `[doda] advarsel:`, aldrig `[fejl]` (panelets vagt). */
function dodaBase(v) {
  const s = String(v || '').trim();
  if (!s) return '';
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s);
    if (!/^https?:$/.test(u.protocol) || !u.hostname || u.username || u.password) return '';
    return u.protocol + '//' + u.host + u.pathname.replace(/\/+$/, '');
  } catch (e) { return ''; }
}

async function dodaKald(base, key, metode, sti, krop) {
  let svar;
  try {
    svar = await netvagt.vagtFetch(base + sti, {
      method: metode,
      headers: Object.assign({ Authorization: 'Bearer ' + key }, krop === undefined ? {} : { 'Content-Type': 'application/json' }),
      body: krop === undefined ? undefined : JSON.stringify(krop),
      timeoutMs: 10000, maksBytes: 5e6, tilladPrivat: adminSatte('doda_url')
    });
  } catch (e) {
    console.log('[doda] advarsel: ' + metode + ' ' + sti + ': ' + (e && (e.kode || e.message)));
    return { ok: false, kode: 'unreachable', besked: 'Kunne ikke nå doda på ' + base };
  }
  let data = null;
  try { data = await svar.json(); } catch (e) { /* tomt svar */ }
  if (svar.status === 403 && data && data.error === 'wrong_scope') return { ok: false, kode: 'wrong_scope', besked: data.message || 'Nøglen har ikke adgang til det' };
  if (svar.status === 401 || svar.status === 403) return { ok: false, kode: 'bad_key', besked: 'doda afviste nøglen – tjek at den er kopieret rigtigt' };
  if (!svar.ok) return { ok: false, kode: 'error', besked: (data && data.message) || 'doda svarede ' + svar.status };
  return { ok: true, data: data || {} };
}

/* Varen som dodas fangsttekst. dodas markoerer (# @ ! ~ / : > %) med mellemrum
 * eller linjestart foran ville blive laest som kontekst, projekt, dato osv. -
 * de bliver til lignende tegn. "1/2 dl" roeres ikke (tegn foran skraastregen). */
const DODA_LIGNER = { '#': '＃', '@': '＠', '!': 'ǃ', '~': '∼', '/': '∕', ':': '꞉', '>': '›', '%': '％' };
function dodaRens(t) {
  return String(t || '').replace(/[\r\n]+/g, ' ')
    .replace(/(^|\s)([#@!~/:>%])/g, (m, foer, tegn) => foer + DODA_LIGNER[tegn])
    .replace(/^[+*]\s*/, '').replace(/\s+/g, ' ').trim();
}
function dodaOpgaveTekst(it, projekt, kontekster) {
  const titel = dodaRens(it.text).slice(0, 200) || 'Vare';
  const hale = (projekt ? ' @"' + projekt + '"' : '') + kontekster.map(k => ' #' + k).join('') + ' >next';
  /* butiksafdeling/opskrift som note - godt naar man staar i butikken */
  const note = [it.section, it.group].filter(Boolean).map(dodaRens).join(' · ');
  return titel + hale + (note ? '\n' + note.slice(0, 300) : '');
}

/* ---------------- Cellarius (vinforslag) ----------------
 * Cellarius er husstandens vinkaelder. Den har selv en madparring:
 * POST /api/v1/accounts/<konto>/pairings { recipe, limit } svarer
 * { foods: [...], suggestions: [{ producer, name, vintage, bottles, places,
 * reasons }] } - kun flasker, der faktisk ligger i kaelderen. Noeglen laves i
 * Cellarius under Indstillinger -> Integrationer (scope cellar:read, kan intet
 * aendre). Samme kontrakt som dodaKald: aldrig en undtagelse, og en Cellarius,
 * der er nede, er en advarsel - ikke en fejl i Kokkeri. */
/* v52: Cellarius flyttede 14/10-2026 til app.getcellarius.com. Den gamle
 * adresse viderestiller forsiden, og API'et svarer (endnu) begge steder - men
 * en gemt gammel adresse skiftes, saa Kokkeri ikke staar paa en adresse, der
 * kan forsvinde. */
const CELLARIUS_STANDARD = 'https://app.getcellarius.com';
const CELLARIUS_GAMLE_VAERTER = new Set(['cellarius.yggdrasilpanel.com']);
function cellariusBase() {
  const b = dodaBase(setting('cellarius_url', '') || CELLARIUS_STANDARD);
  try { if (b && CELLARIUS_GAMLE_VAERTER.has(new URL(b).hostname)) return CELLARIUS_STANDARD; } catch (e) {}
  return b;
}
function migrateCellariusAdresse() {
  const gemt = setting('cellarius_url', '');
  if (!gemt) return;
  try {
    if (CELLARIUS_GAMLE_VAERTER.has(new URL(dodaBase(gemt)).hostname)) {
      q.setSetting.run('cellarius_url', CELLARIUS_STANDARD);
      console.log('Kokkeri: Cellarius-adressen flyttet til ' + CELLARIUS_STANDARD);
    }
  } catch (e) {}
}
migrateCellariusAdresse();

/* ---------------- netvagten for de gemte integrationsadresser ----------------
 * Indstillingerne er faelles, og enhver indlogget bruger maa gemme dem. Men en
 * INTERN adresse (LAN, 127.0.0.1 - fx LM Studio, Home Assistant eller doda paa samme
 * server som Kokkeri) maa kun bruges, naar en ADMIN satte den: `<noegle>_admin` = '1'.
 * Flaget er ikke i SETTING_KEYS og kan ikke skrives udefra. Til hver adresse hoerer
 * en hemmelighed, som sendes med til adressen - se reglen i POST /api/settings. */
const URL_INDSTILLINGER = { ai_url: 'ai_key', ha_url: 'ha_token', doda_url: 'doda_key', cellarius_url: 'cellarius_key' };
const adminSatte = noegle => setting(noegle + '_admin', '') === '1';
/* Engangs: adresser, der var gemt FOER netvagten, regnes for admins (ellers holdt
 * Home Assistant og den lokale AI-server op med at virke ved opdateringen). En
 * ikke-admin, der senere aendrer adressen, saetter flaget til '0'. */
function migrateUrlAdmin() {
  for (const k of Object.keys(URL_INDSTILLINGER)) {
    if (setting(k, '') && setting(k + '_admin', '') === '') q.setSetting.run(k + '_admin', '1');
  }
}
migrateUrlAdmin();
/* Ens fejl udadtil: blokeret, ikke naaet og timeout siger det samme (ingen portscanner). */
const netFejlLog = (hvem, e) => console.log(`[${hvem}] advarsel: ${e && (e.kode || '')} ${e && e.message || ''}`.trim());
async function cellariusKald(base, key, metode, sti, krop) {
  let svar;
  try {
    svar = await netvagt.vagtFetch(base + '/api/v1' + sti, {
      method: metode,
      headers: Object.assign({ Authorization: 'Bearer ' + key, Accept: 'application/json' },
        krop === undefined ? {} : { 'Content-Type': 'application/json' }),
      body: krop === undefined ? undefined : JSON.stringify(krop),
      timeoutMs: 15000, maksBytes: 5e6, tilladPrivat: adminSatte('cellarius_url')
    });
  } catch (e) {
    console.log('[cellarius] advarsel: ' + metode + ' ' + sti + ': ' + (e && (e.kode || e.message)));
    return { ok: false, kode: 'unreachable', besked: 'Kunne ikke nå Cellarius på ' + base };
  }
  let data = null;
  try { data = await svar.json(); } catch (e) { /* tomt svar */ }
  if (svar.status === 401) return { ok: false, kode: 'bad_key', besked: 'Cellarius afviste nøglen – tjek at den er kopieret rigtigt' };
  /* 403 "this integration token is not allowed here": RUTEN er lukket for
   * integrationsnoegler (fx /pairings, okt. 2026) - uanset konto. */
  if (svar.status === 403 && data && /integration token/i.test(String(data.error || ''))) return { ok: false, kode: 'not_allowed', besked: 'Cellarius tillader ikke den slags kald med en integrationsnøgle' };
  if (svar.status === 403) return { ok: false, kode: 'forbidden', besked: 'Nøglen hører ikke til den konto – tjek konto-id’et under Indstillinger' };
  if (svar.status === 404 && /^\/accounts\//.test(sti)) return { ok: false, kode: 'no_account', besked: 'Cellarius kender ikke konto-id’et – tjek det under Indstillinger' };
  if (!svar.ok) return { ok: false, kode: 'error', besked: (data && data.error) || 'Cellarius svarede ' + svar.status };
  return { ok: true, data: data || {} };
}
/* Kontoen (husstanden) noeglen hoerer til. Cellarius fortaeller IKKE en
 * integrationsnoegle dens konto (/auth/me svarer 403 "not allowed here",
 * testet okt. 2026) - saa id'et skrives ind under Indstillinger. /auth/me
 * proeves stadig, saa det virker af sig selv, hvis Cellarius en dag tillader det. */
function cellariusKontoFra(d) {
  if (!d || typeof d !== 'object') return '';
  const kandidater = [d.account, ...(Array.isArray(d.accounts) ? d.accounts : []),
    ...(Array.isArray(d.memberships) ? d.memberships : []), d];
  for (const k of kandidater) {
    const id = k && (k.account_id || (k.account && k.account.account_id));
    if (id && /^[\w-]{1,100}$/.test(String(id))) return String(id);
  }
  return '';
}
async function cellariusKonto(base, key) {
  const gemt = String(setting('cellarius_account', '')).trim();
  if (gemt) return { ok: true, konto: gemt };
  const r = await cellariusKald(base, key, 'GET', '/auth/me');
  if (r.kode === 'unreachable' || r.kode === 'bad_key') return r;
  const konto = r.ok ? cellariusKontoFra(r.data) : '';
  if (konto) { q.setSetting.run('cellarius_account', konto); return { ok: true, konto }; }
  return { ok: false, kode: 'no_account', besked: 'Skriv husstandens konto-id under Indstillinger → Cellarius' };
}
/* Reserven, naar Cellarius' egen madparring er lukket for integrationsnoegler:
 * hent kaelderens flasker (det MAA en cellar:read-noegle) og lad Kokkeris AI
 * vaelge. Samme svarform som Cellarius' /pairings, plus `why` (AI'ens
 * begrundelse) og `source: 'ai'`. Pladser kendes ikke herfra - kun Cellarius
 * har layoutet - saa `places` er tom. */
const CELLARIUS_MADKODER = ['beef', 'lamb', 'game', 'pork', 'veal', 'poultry', 'cured_meat', 'rich_fish', 'lean_fish',
  'shellfish', 'pasta', 'mushrooms', 'vegetarian', 'spicy', 'soft_cheese', 'hard_cheese', 'blue_cheese', 'goat_cheese',
  'appetizer', 'sweet_dessert', 'fruit_dessert', 'chocolate'];
/* Flaskens plads som Cellarius viser den: "Vinreol · Reol Skab B4" (v52). */
function cellariusPlads(b) {
  const hylde = [b.unit, b.slot_label].filter(Boolean).map(String).join(' ');
  return [b.cellar, hylde].filter(Boolean).map(String).join(' · ').slice(0, 80);
}
/* Drikkevinduet { from, peak_from, peak_to, to, status } -> tekst til AI'en og
 * en af Cellarius' begrundelseskoder. Regnet ud fra AARET, ikke `status`:
 * kun "ready" er set i praksis, og de andre vaerdier er ikke dokumenterede. */
function cellariusVindue(w) {
  if (!w || typeof w !== 'object') return null;
  const fra = parseInt(w.from, 10), til = parseInt(w.to, 10);
  if (!fra && !til) return null;
  const aar = new Date().getFullYear();
  let kode = 'in_window', ord = 'klar';
  if (fra && aar < fra) { kode = 'too_young'; ord = 'for ung'; }
  else if (til && aar >= til - 1) { kode = 'drink_soon'; ord = 'bør drikkes snart'; }
  const top = w.peak_from && w.peak_to ? `, top ${w.peak_from}–${w.peak_to}` : '';
  return { kode, tekst: `drikkevindue ${fra || '?'}–${til || '?'}${top}: ${ord}` };
}
/* Kun VIN (v58): kaelderen rummer ogsaa whisky og gin, og de hoerer ikke til
 * aftensmaden. Cellarius' vinfarver - alt andet (tom farve, spiritus) springes over. */
const CELLARIUS_VINFARVER = new Set(['red', 'white', 'rose', 'sparkling', 'sweet', 'fortified']);
const vinFarve = b => String(b.colour || b.color || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const erVin = b => CELLARIUS_VINFARVER.has(vinFarve(b));
/* Kaelderens vine - delt af AI-reserven paa knappen og MCP-vaerktoejet
 * get_wine_cellar (v53), saa begge ser praecis det samme. */
async function cellariusKaelder(base, key, konto) {
  const r = await cellariusKald(base, key, 'GET', '/accounts/' + encodeURIComponent(konto) + '/bottles');
  if (!r.ok) return r;
  /* én linje pr. AARGANG (vintage_id) - ikke pr. flaske, og ikke pr. vin:
   * en 2016 og en 2022 af samme vin er to forskellige forslag (v52). */
  const vine = new Map();
  for (const b of (Array.isArray(r.data.bottles) ? r.data.bottles : [])) {
    if (!b || (b.status && b.status !== 'in_cellar') || !erVin(b)) continue;
    const k = b.vintage_id || [b.wine_id || b.producer + '|' + b.name, b.vintage].join('|');
    const plads = cellariusPlads(b);
    let v = vine.get(k);
    if (!v) {
      v = { id: b.wine_id || b.id || null, producer: String(b.producer || ''), name: String(b.name || ''),
        vintage: b.vintage == null ? null : b.vintage, colour: vinFarve(b),
        country: String(b.country || ''), region: String(b.region || ''), bottles: 0, places: [],
        vindue: cellariusVindue(b.window), naa: +b.access_cost || 0 };
      vine.set(k, v);
    }
    v.bottles++;
    if (plads && !v.places.includes(plads) && v.places.length < 4) v.places.push(plads);
  }
  return { ok: true, vine: [...vine.values()].slice(0, 200) };
}
async function cellariusAiForslag(base, key, konto, tekst, limit) {
  const k = await cellariusKaelder(base, key, konto);
  if (!k.ok) return k;
  const liste = k.vine;
  if (!liste.length) return { ok: true, data: { foods: [], suggestions: [], tom: true } };
  let out;
  try {
    out = await aiMessage({
      system: `Du er sommelier i et dansk hjem. Vælg op til ${limit} vine FRA LISTEN, der passer til retten – bedste først.
Tag hensyn til drikkevinduet: foretræk vine, der er klar, og især dem, der bør drikkes snart. En vin, der stadig er for ung, vælges kun, hvis intet andet passer.
Svar KUN med ét JSON-objekt: {"foods": [koder], "suggestions": [{"nr": tal, "why": "kort dansk begrundelse, højst 12 ord"}]}
"foods" er rettens hovedingredienser som koder fra: ${CELLARIUS_MADKODER.join(', ')}.
Brug kun numre fra listen. Passer intet rigtigt, så svar med tom "suggestions".`,
      messages: [{ role: 'user', content: 'Retten: ' + tekst + '\n\nVinene i kælderen:\n' +
        liste.map((v, i) => `${i + 1}. ${[v.producer, v.name, v.vintage].filter(Boolean).join(' ')} – ${[v.colour, v.region, v.country].filter(Boolean).join(', ')}`
          + (v.vindue ? ` – ${v.vindue.tekst}` : '')).join('\n') }],
      maxTokens: 800, effort: 'low'
    });
  } catch (e) {
    return { ok: false, kode: 'ai', besked: 'Cellarius giver ikke selv vinforslag til en nøgle, og AI’en svarede ikke: ' + e.message };
  }
  const j = parseAiJsonServer(out.text) || {};
  const set = new Set();
  const forslag = (Array.isArray(j.suggestions) ? j.suggestions : []).map(x => {
    const n = parseInt(x && x.nr, 10);
    if (!(n >= 1 && n <= liste.length) || set.has(n)) return null;
    set.add(n);
    const v = liste[n - 1];
    /* Cellarius' egne begrundelseskoder, saa vinduet viser det samme som dér */
    const reasons = [v.vindue && v.vindue.kode, v.naa > 0 ? 'hard_to_reach' : ''].filter(Boolean);
    const { vindue, naa, ...rest } = v;
    return Object.assign(rest, { reasons, why: String((x && x.why) || '').slice(0, 120) });
  }).filter(Boolean).slice(0, limit);
  return { ok: true, data: {
    foods: (Array.isArray(j.foods) ? j.foods : []).map(String).filter(f => CELLARIUS_MADKODER.includes(f)),
    suggestions: forslag
  } };
}
/* Adresse, noegle og konto i ét - { ok, base, key, konto } eller { ok: false, kode, besked }. */
async function cellariusForbindelse() {
  const base = cellariusBase();
  const key = setting('cellarius_key', '');
  if (!base || !key) return { ok: false, kode: 'not_set', besked: 'Cellarius er ikke sat op – angiv nøglen under Indstillinger → Integrationer' };
  const konto = await cellariusKonto(base, key);
  if (!konto.ok) return konto;
  return { ok: true, base, key, konto: konto.konto };
}
/* En vin som én linje til en AI (assistenten, MCP). */
function cellariusVinLinje(v) {
  return [[v.producer, v.name, v.vintage].filter(Boolean).join(' '),
    [v.colour, v.region, v.country].filter(Boolean).join(', '),
    v.bottles === 1 ? '1 flaske' : v.bottles + ' flasker',
    v.places.length ? v.places.join(' / ') : 'ingen plads',
    v.vindue ? v.vindue.tekst : '',
    v.naa > 0 ? 'svær at nå' : ''].filter(Boolean).join(' · ');
}

/* Retten som Cellarius' fritekst: titel + kategori + ingrediensernes navne
 * uden maengder. Cellarius laeser selv hovedingredienserne ud af teksten. */
function cellariusRetTekst(r) {
  const ings = (Array.isArray(r.ingredients) ? r.ingredients : [])
    .filter(l => !/^##/.test(String(l)))
    .map(l => String(l).replace(/\(.*?\)/g, '')
      .replace(/^[\s\d.,/½¼¾⅓⅔–-]+/, '')
      .replace(/^(g|kg|dl|l|ml|cl|spsk|tsk|knsp|stk|fed|bdt|ds|pk|pakke|dåse|nip|håndfuld|skiver?)\.?\s+/i, '')
      .split(',')[0].trim())
    .filter(Boolean);
  return [r.title, r.category, ings.join(', ')].filter(Boolean).join('. ').slice(0, 500);
}

/* ---------------- tilbud fra eTilbudsavis (v44) ----------------
 * eTilbudsavis (Tjek A/S) har ingen officiel API, men app og hjemmeside henter
 * fra squid-api.tjek.com/v2, som svarer uden noegle. UDOKUMENTERET: kan aendre
 * sig uden varsel - alt her fejler derfor stille med en dansk besked, og resten
 * af appen roeres aldrig. Vaer paen ved den: svar caches i timer, ikke sekunder.
 * Postnummer -> koordinater via OpenStreetMap Nominatim (DAWA er lukket, 410
 * Gone siden 2025); Nominatims regler kraever en rigtig User-Agent og hoejst
 * ét kald i sekundet - vi kalder kun, naar man gemmer et postnummer. */
const TJEK = process.env.KOKKERI_TJEK_URL || 'https://squid-api.tjek.com/v2';
const TILBUD_TTL = 3 * 3600e3;
const BUTIK_TTL = 24 * 3600e3;
const tilbudCache = new Map();            // sti -> { t, data }

function tilbudOpsaetning() {
  let t = {};
  try { t = JSON.parse(setting('tilbud', '') || '{}') || {}; } catch (e) { t = {}; }
  const tal = v => (Number.isFinite(+v) && v !== '' && v != null ? +v : null);
  return {
    postnr: /^\d{4}$/.test(String(t.postnr || '')) ? String(t.postnr) : '',
    by: String(t.by || '').slice(0, 80),
    lat: tal(t.lat), lng: tal(t.lng),
    radiusKm: Math.min(200, Math.max(1, tal(t.radiusKm) || 20)),
    butikker: (Array.isArray(t.butikker) ? t.butikker : [])
      .filter(b => b && /^[0-9a-zA-Z_-]{3,20}$/.test(String(b.id)))
      .map(b => ({ id: String(b.id), navn: String(b.navn || b.id).slice(0, 80) })).slice(0, 30)
  };
}

async function tjekHent(sti, ttl) {
  const c = tilbudCache.get(sti);
  if (c && Date.now() - c.t < (ttl || TILBUD_TTL)) return c.data;
  let r;
  try {
    r = await fetch(TJEK + sti, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
  } catch (e) {
    console.log('[tilbud] advarsel: ' + sti.replace(/\?.*$/, '') + ': ' + e.message);
    const x = new Error('Kunne ikke nå eTilbudsavis lige nu – prøv igen om lidt'); x.status = 502; throw x;
  }
  if (!r.ok) {
    console.log('[tilbud] advarsel: ' + sti.replace(/\?.*$/, '') + ' svarede ' + r.status);
    const x = new Error('eTilbudsavis svarede ' + r.status + ' – deres tjeneste kan have ændret sig'); x.status = 502; throw x;
  }
  const data = await r.json().catch(() => null);
  if (!Array.isArray(data)) { const x = new Error('Uventet svar fra eTilbudsavis'); x.status = 502; throw x; }
  if (tilbudCache.size > 500) tilbudCache.clear();
  tilbudCache.set(sti, { t: Date.now(), data });
  return data;
}

const tjekSted = t => (t.lat != null && t.lng != null
  ? `&r_lat=${t.lat}&r_lng=${t.lng}&r_radius=${Math.round(t.radiusKm * 1000)}` : '');

/* Et tilbud i Kokkeris form. Kun dem, der ikke er udloebet. */
function tilbudRens(o) {
  const p = o.pricing || {};
  const m = o.quantity || {};
  const str = m.size && m.unit ? (m.size.from === m.size.to || !m.size.to ? m.size.from : m.size.from + '-' + m.size.to) + ' ' + (m.unit.symbol || '') : '';
  return {
    id: o.id, butik: (o.dealer && o.dealer.name) || o.dealer_id || '',
    butikId: o.dealer_id || '',
    titel: String(o.heading || '').trim(),
    beskrivelse: String(o.description || '').replace(/\s+/g, ' ').trim().slice(0, 200),
    pris: p.price == null ? null : p.price, foerpris: p.pre_price || null,
    maengde: str.trim(), fra: String(o.run_from || '').slice(0, 10), til: String(o.run_till || '').slice(0, 10)
  };
}
/* Kun aktuelle tilbud - og ikke dyrefoder: "kattefoder med kylling" er ikke en
 * kyllingeret, og eTilbudsavis' egen soegning er loes nok til at finde den. */
const DYREFODER = /katte|hunde|dyrefoder|dyremad|\bkat\b|\bhund\b|whiskas|felix|pedigree|purina|gourmet gold|sheba/i;
const tilbudGyldigt = o => (!o.run_till || Date.parse(o.run_till) >= Date.now())
  && !DYREFODER.test(String(o.heading || '') + ' ' + String(o.description || '').slice(0, 80));
const tilbudTekst = o => (o.titel + ' ' + o.beskrivelse).toLowerCase();
/* Ordene i soegningen (mindst tre bogstaver) skal staa i tilbuddet - ét af dem er nok. */
const tilbudOrd = q => String(q || '').toLowerCase().split(/[^a-zæøå0-9]+/).filter(w => w.length >= 3);

async function tilbudSoeg(query, kunButik, relevant) {
  const t = tilbudOpsaetning();
  let ids = t.butikker.map(b => b.id);
  if (kunButik) {
    const k = String(kunButik).toLowerCase();
    ids = t.butikker.filter(b => b.navn.toLowerCase().includes(k) || b.id === kunButik).map(b => b.id);
  }
  if (!ids.length) { const x = new Error(t.butikker.length ? 'Ingen af dine butikker hedder "' + kunButik + '"' : 'Ingen butikker valgt – vælg dem under Indstillinger → Integrationer → Tilbud'); x.status = 400; throw x; }
  const data = await tjekHent('/offers/search?query=' + encodeURIComponent(String(query).slice(0, 100))
    + '&dealer_ids=' + ids.join(',') + tjekSted(t) + '&limit=100');
  const ord = tilbudOrd(query);
  const passer = relevant || (o => !ord.length || ord.some(w => tilbudTekst(o).includes(w)));
  return data.filter(tilbudGyldigt).map(tilbudRens).filter(passer);
}

/* Alle aktuelle tilbud fra de valgte butikker (til opskrift-matchningen).
 * Op til 500 pr. butik - en Netto-avis er et par hundrede. */
async function tilbudAlle() {
  const t = tilbudOpsaetning();
  if (!t.butikker.length) { const x = new Error('Ingen butikker valgt – vælg dem under Indstillinger → Integrationer → Tilbud'); x.status = 400; throw x; }
  const ud = [];
  for (const b of t.butikker) {
    for (let off = 0; off < 500; off += 100) {
      const side = await tjekHent('/offers?dealer_ids=' + b.id + tjekSted(t) + '&limit=100&offset=' + off);
      ud.push(...side.filter(tilbudGyldigt).map(tilbudRens));
      if (side.length < 100) break;
    }
  }
  return ud;
}

/* Alle danske kaeder (ca. 300 - ogsaa byggemarkeder og toejbutikker). */
async function tjekButikker() {
  const alle = [];
  for (let off = 0; off < 2000; off += 100) {
    const side = await tjekHent('/dealers?country_id=DK&limit=100&offset=' + off, BUTIK_TTL);
    alle.push(...side.map(d => ({ id: d.id, navn: d.name })));
    if (side.length < 100) break;
  }
  return alle.sort((a, b) => a.navn.localeCompare(b.navn, 'da'));
}

async function postnrOpslag(nr) {
  if (!/^\d{4}$/.test(String(nr))) { const x = new Error('Et postnummer er fire cifre'); x.status = 400; throw x; }
  let r;
  try {
    r = await fetch('https://nominatim.openstreetmap.org/search?country=dk&format=jsonv2&limit=1&postalcode=' + nr, {
      headers: { 'User-Agent': 'Kokkeri/' + APP_VER_NR + ' (selvhostet opskriftsapp; github.com/andreasdinesen/kokkeri)', 'Accept-Language': 'da' },
      signal: AbortSignal.timeout(10000)
    });
  } catch (e) { const x = new Error('Kunne ikke slå postnummeret op (' + e.message + ')'); x.status = 502; throw x; }
  const j = await r.json().catch(() => null);
  const f = Array.isArray(j) && j[0];
  if (!f) { const x = new Error('Kendte ikke postnummer ' + nr); x.status = 404; throw x; }
  const by = String(f.display_name || '').split(',').map(s => s.trim()).filter(s => s && s !== String(nr))[0] || '';
  return { postnr: String(nr), by: by.replace(/ Kommune$/, ''), lat: +(+f.lat).toFixed(4), lng: +(+f.lon).toFixed(4) };
}

/* ---------------- AI-proxy ----------------
 * To udbydere: Claude API (Anthropic) eller en egen OpenAI-kompatibel server
 * (LM Studio, Ollama, llama.cpp ...). Valget bor i settings `ai_provider`;
 * noegle/URL forlader aldrig serveren. */
const AI_DEFAULT_MODEL = 'claude-sonnet-5';

/* Samme problem som i frontenden (parseAiJson i p1_core.js): lokale modeller
 * pakker svaret i markdown-hegn eller skriver en forklaring udenom. Holdes
 * bevidst i sync med frontend-versionen - ret begge steder. */
function parseAiJsonServer(text) {
  const s = String(text || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```[a-zA-Z]*\s*/g, '').replace(/```/g, '').trim();
  for (let p = s.indexOf('{'), n = 0; p >= 0 && n < 6; p = s.indexOf('{', p + 1), n++) {
    let dybde = 0, iStreng = false, esc = false;
    for (let i = p; i < s.length; i++) {
      const c = s[i];
      if (esc) { esc = false; continue; }
      if (c === '\\') { esc = true; continue; }
      if (c === '"') { iStreng = !iStreng; continue; }
      if (iStreng) continue;
      if (c === '{') dybde++;
      else if (c === '}' && --dybde === 0) {
        const k = s.slice(p, i + 1);
        try { return JSON.parse(k); }
        catch (e) {
          try { return JSON.parse(k.replace(/,\s*([}\]])/g, '$1')); } catch (e2) {}
        }
        break;
      }
    }
  }
  return null;
}

function aiSanitizeMessages(body) {
  const messages = Array.isArray(body.messages) ? body.messages
    .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .slice(-40).map(m => ({ role: m.role, content: String(m.content).slice(0, 60000) })) : [];
  if (!messages.length) { const e = new Error('Ingen beskeder'); e.status = 400; throw e; }
  return messages;
}

/* Billeder til AI'en (scan af en kogebogsside). Frontenden sender dem som
 * {mediaType, data} i body.images - data er ren base64 uden "data:"-praefiks.
 * De haenges paa den SIDSTE brugerbesked i udbyderens eget format. */
const AI_IMG_TYPER = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
function aiSanitizeImages(body) {
  if (!Array.isArray(body.images)) return [];
  const ud = [];
  for (const b of body.images.slice(0, 6)) {
    if (!b || !AI_IMG_TYPER.has(b.mediaType) || typeof b.data !== 'string') continue;
    if (b.data.length > 6e6 || !/^[A-Za-z0-9+/=]+$/.test(b.data.slice(0, 200))) continue;
    ud.push({ mediaType: b.mediaType, data: b.data });
  }
  return ud;
}
function aiMedBilleder(messages, images, provider) {
  if (!images.length) return messages;
  const i = messages.map(m => m.role).lastIndexOf('user');
  if (i < 0) return messages;
  const tekst = messages[i].content;
  const indhold = provider === 'openai'
    ? images.map(b => ({ type: 'image_url', image_url: { url: 'data:' + b.mediaType + ';base64,' + b.data } }))
        .concat([{ type: 'text', text: tekst }])
    : images.map(b => ({ type: 'image', source: { type: 'base64', media_type: b.mediaType, data: b.data } }))
        .concat([{ type: 'text', text: tekst }]);
  return messages.map((m, j) => j === i ? { role: m.role, content: indhold } : m);
}

/* Forbindelsen til den valgte udbyder - faelles for proxyen og assistenten.
 * -> { provider: 'claude'|'openai', url, headers, model }. Kaster med status. */
async function aiForbindelse() {
  const provider = setting('ai_provider', 'claude');
  if (provider === 'openai') {
    const base = setting('ai_url', '').replace(/\/+$/, '');
    if (!base) { const e = new Error('Ingen AI-server sat op – angiv serverens adresse under Indstillinger'); e.status = 400; throw e; }
    const key = setting('ai_key', '');
    const headers = { 'Content-Type': 'application/json' };
    if (key) headers['Authorization'] = 'Bearer ' + key;
    let model = setting('ai_model', '');
    if (!model) {
      /* LM Studio kraever et modelnavn - tag den foerst indlaeste fra /models */
      try {
        const r0 = await netvagt.vagtFetch(base + '/models', { headers, timeoutMs: 10000, maksBytes: 2e6, tilladPrivat: adminSatte('ai_url') });
        const j0 = await r0.json();
        model = (j0 && j0.data && j0.data[0] && j0.data[0].id) || '';
      } catch (e) {}
      if (!model) { const e = new Error('Kunne ikke finde en model på AI-serveren – angiv modelnavnet under Indstillinger'); e.status = 400; throw e; }
    }
    return { provider, url: base + '/chat/completions', base, headers, model };
  }
  const key = setting('ai_key', '');
  if (!key) { const e = new Error('Ingen AI-nøgle sat – tilføj din Claude API-nøgle under Indstillinger'); e.status = 400; throw e; }
  return {
    provider: 'claude', url: 'https://api.anthropic.com/v1/messages',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    model: setting('ai_model', '') || AI_DEFAULT_MODEL
  };
}

/* Ét kald til udbyderen -> raa JSON. Fejl bliver til en dansk besked med status. */
async function aiPost(f, payload) {
  let r;
  try {
    /* lokale modeller kan vaere langsomme - giv dem god tid */
    /* Egen AI-server: brugerens adresse -> netvagten (intern kun, naar en admin satte den).
     * Claude: fast offentlig adresse - almindelig fetch. */
    r = f.provider === 'openai'
      ? await netvagt.vagtFetch(f.url, { method: 'POST', headers: f.headers, body: JSON.stringify(payload),
        timeoutMs: 300000, maksBytes: 20e6, tilladPrivat: adminSatte('ai_url') })
      : await fetch(f.url, { method: 'POST', headers: f.headers, body: JSON.stringify(payload), signal: AbortSignal.timeout(120000) });
  } catch (e2) {
    if (f.provider === 'openai') netFejlLog('ai', e2);
    /* Fast besked for egen AI-server: blokeret og ikke naaet maa ikke kunne skelnes. */
    const e = new Error(f.provider === 'openai' ? 'Kunne ikke nå AI-serveren på ' + f.base
      : 'Kunne ikke nå AI-tjenesten (' + e2.message + ')');
    e.status = 502; throw e;
  }
  const j = await r.json().catch(() => null);
  if (!r.ok) {
    const msg = (j && j.error && (j.error.message || j.error))
      || ((f.provider === 'openai' ? 'AI-serveren' : 'AI-tjenesten') + ' svarede ' + r.status);
    const e = new Error(typeof msg === 'string' ? msg : JSON.stringify(msg).slice(0, 300));
    e.status = f.provider === 'claude' && r.status === 401 ? 401 : 502; throw e;
  }
  return j || {};
}

async function aiMessage(body) {
  const f = await aiForbindelse();
  const messages = aiMedBilleder(aiSanitizeMessages(body), aiSanitizeImages(body), f.provider);
  const maxTokens = Math.min(Math.max(parseInt(body.maxTokens, 10) || 2048, 256), 8192);
  const system = typeof body.system === 'string' && body.system ? String(body.system).slice(0, 60000) : '';

  if (f.provider === 'openai') {
    const j = await aiPost(f, {
      model: f.model, max_tokens: maxTokens,
      messages: (system ? [{ role: 'system', content: system }] : []).concat(messages)
    });
    let text = (j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '';
    /* raesonnerende lokale modeller (qwen3 m.fl.) pakker taenkning ind i <think>-blokke */
    text = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
    /* stop: 'length' = svaret blev klippet ved max_tokens (v48) */
    return { text, model: j.model || f.model, usage: j.usage || null,
      stop: (j.choices && j.choices[0] && j.choices[0].finish_reason) || null };
  }

  /* --- Claude API (standard) ---
   * v48: Nuvaerende Claude-modeller TAENKER som standard, og taenkningen
   * taeller med i max_tokens. Med frontendens 2.000 brugte modellen hele
   * loftet paa at taenke over 80 varer: svaret blev klippet - eller var tomt.
   * Derfor luft til taenkningen oven i det, der bedes om, og `effort: low`
   * til enkle opgaver (sortering), hvor modellen kender parameteren. */
  const payload = { model: f.model, max_tokens: Math.min(32000, maxTokens + 8000), messages };
  if (system) payload.system = system;
  if (['low', 'medium', 'high'].includes(body.effort) && /claude-(opus|sonnet|haiku|fable|mythos)-(5|4-[6-9])/.test(f.model)) {
    payload.output_config = { effort: body.effort };
  }
  const j = await aiPost(f, payload);
  const text = (j.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n');
  return { text, model: j.model, usage: j.usage || null, stop: j.stop_reason || null };
}

/* ---------------- AI-assistenten (v41) ----------------
 * Panelet i hoejre side. Modellen faar MCP-serverens LAESE-vaerktoejer
 * (search_recipes, get_recipe, what_can_i_cook, get_meal_plan, get_shopping_list)
 * og fra v42 to TILFOEJ-vaerktoejer (add_to_meal_plan, add_to_shopping_list),
 * saa den kan soege i HELE biblioteket og laese opskrifterne fuldt ud - i stedet
 * for en titelliste i systemprompten, som blev klippet ved 20.000 tegn.
 * Vaerktoejerne er de samme objekter som /mcp bruger: én implementering.
 * De to skrivende kun TILFOEJER - intet kan slettes eller overskrives herfra,
 * og create_recipe/update_recipe er bevidst udeladt. Undtagelsen (v54) er
 * set_wine_for_meal, der kun roerer `wine`-feltet paa en ret paa madplanen. De koeres uden
 * godkendelse; panelet viser bagefter, hvad der blev lagt ind, og svaret
 * fortaeller frontenden, hvilke datatyper der skal hentes igen (`aendret`).
 * Samtalen er tilstandsloes: frontenden sender teksthistorikken hver gang. */
const AI_MAKS_RUNDER = 8;
const AI_SKRIVER = { add_to_meal_plan: 'planEntry', add_to_shopping_list: 'shopItem', set_wine_for_meal: 'planEntry' };
const aiVaerktoejer = () => mcp.VAERKTOEJER.filter(v => v.scope === 'read' || AI_SKRIVER[v.name]);

function tilbudLinjeTilPrompt() {
  const t = tilbudOpsaetning();
  return t.butikker.length
    ? '  Brugeren handler i: ' + t.butikker.map(b => b.navn).join(', ') + (t.postnr ? ' (nær ' + t.postnr + ' ' + t.by + ')' : '') + '.'
    : '  Brugeren har ikke valgt butikker endnu – spørges der til tilbud, så sig, at det sættes op under Indstillinger → Integrationer → Tilbud.';
}

function aiAssistentSystem(kontekst) {
  const k = kontekst && typeof kontekst === 'object' ? kontekst : {};
  const idag = /^\d{4}-\d{2}-\d{2}$/.test(String(k.idag || '')) ? k.idag : new Date().toISOString().slice(0, 10);
  const ugedag = String(k.ugedag || '').slice(0, 20);
  const side = String(k.side || '').slice(0, 400);
  const raekker = q.itemsByKind.all('recipe');
  const opskrifter = raekker.length;
  const kategorier = [...new Set(raekker.map(r => {
    try { return JSON.parse(r.data).category || ''; } catch (e) { return ''; }
  }).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'da')).slice(0, 80);
  return `Du er køkkenassistenten i appen "Kokkeri" – brugerens eget opskrifts-bibliotek.
Du hjælper på dansk med madlavning: opskrifter, teknik, erstatninger af ingredienser, skalering,
menu-idéer og madplaner. Vær konkret og kortfattet.

I dag er det ${idag}${ugedag ? ' (' + ugedag + ')' : ''}.
Biblioteket har ${opskrifter} opskrifter. Kategorier: ${kategorier.join(', ') || '(ingen)'}.
${side ? '\nBrugeren står lige nu på: ' + side + '\n' : ''}
Brug værktøjerne til at slå op i biblioteket – gæt aldrig på, hvad det indeholder, og opfind aldrig id'er.
- search_recipes søger i titler, tags og ingredienser; what_can_i_cook finder opskrifter ud fra råvarer.
- get_recipe læser en hel opskrift (ingredienser, fremgangsmåde, noter). Læs opskriften, før du svarer
  på spørgsmål om dens indhold.
- get_meal_plan og get_shopping_list viser madplanen og indkøbslisten.
- add_to_meal_plan lægger en opskrift (recipe_id) eller en fritekst-ret på madplanen på en dato.
  "I morgen", "på fredag" osv. regnes ud fra datoen i dag. Tjek madplanen først, hvis dagen måske er optaget.
- add_to_shopping_list tilføjer varer – med recipe_id kommer alle opskriftens ingredienser med.
  Brug kun de to, når brugeren beder om det, og sig bagefter kort, hvad du har lagt ind.
- get_offers viser aktuelle tilbud i brugerens butikker (eTilbudsavis); recipes_on_offer finder
  brugerens egne opskrifter, hvis hovedråvarer er på tilbud. Brug dem, når brugeren spørger til tilbud,
  eller vil have en billig madplan/madplan ud fra tilbuddene – nævn butik og pris, og at tilbuddet gælder til en dato.
${tilbudLinjeTilPrompt()}
- get_wine_cellar viser vinene i brugerens vinkælder i Cellarius (plads, antal, drikkevindue).
  Brug det, når brugeren spørger til vin – også "kig i Cellarius" eller "hvilken vin til …". Foreslå kun
  vine, der faktisk ligger i kælderen, nævn pladsen, og foretræk vine der er klar eller bør drikkes snart.
- huti_pantry viser, hvad husstanden har i fryseren, køleskabet og spisekammeret (appen huti), med det,
  der skal spises snart, først. Med suggest_recipes kommer der også retter fra biblioteket, der bruger det.
  Brug det, når brugeren spørger til fryseren/køleskabet/"det vi har", eller vil have en madplan ud fra det –
  læg så retterne på madplanen med add_to_meal_plan, når brugeren beder om det, og prioritér det, der skal spises snart.
- huti_shopping_list viser husstandens indkøbsliste i huti (kun læsning – Kokkeri ændrer aldrig huti). Brug det,
  når brugeren spørger, hvad der står på hutis liste, eller vil have den over på Kokkeris liste: tjek så
  get_shopping_list først, og læg kun det manglende på med add_to_shopping_list, når brugeren beder om det.
- Vinen kan kobles til en ret på madplanen: set_wine_for_meal (entry-id fra get_meal_plan) for en ret,
  der allerede står der, eller feltet wine i add_to_meal_plan. Kun når brugeren beder om det.

Foreslå brugerens EGNE opskrifter frem for at skrive nye. Henvis altid til en opskrift som et link
i formatet [Titel](/opskrift/<id>) – fx [Lasagne](/opskrift/abc123) – så kan brugeren klikke direkte til den.
Skriv kun en ny opskrift, hvis biblioteket ikke har noget passende, eller brugeren beder om det; skriv den
så med tydelige afsnit "Ingredienser:" og "Fremgangsmåde:", så den kan gemmes med ét klik.`;
}

async function aiKoerVaerktoej(navn, input, aendret) {
  const v = aiVaerktoejer().find(x => x.name === navn);
  if (!v) return { tekst: 'Ukendt værktøj: ' + navn, fejl: true };
  try {
    const r = await v.kald(input && typeof input === 'object' ? input : {});
    if (r.fejl) return { tekst: String(r.fejl), fejl: true };
    if (AI_SKRIVER[navn]) aendret.add(AI_SKRIVER[navn]);
    return { tekst: String(r.tekst || 'Færdig.').slice(0, 30000) };
  } catch (e) {
    /* Forventede fejl (fx eTilbudsavis nede) har status og en dansk besked. */
    if (e && e.status) return { tekst: e.message, fejl: true };
    console.error('[fejl] ai-vaerktoej ' + navn + ': ' + (e && e.stack ? e.stack : e));
    return { tekst: 'Værktøjet fejlede.', fejl: true };
  }
}

async function aiAssistent(body) {
  const f = await aiForbindelse();
  const beskeder = aiSanitizeMessages(body);
  const system = aiAssistentSystem(body.kontekst);
  const tekster = [];
  const kald = [];
  const aendret = new Set();
  let faerdig = false;
  for (let runde = 0; runde < AI_MAKS_RUNDER && !faerdig; runde++) {
    if (f.provider === 'openai') {
      const j = await aiPost(f, {
        model: f.model, max_tokens: 4000,
        messages: [{ role: 'system', content: system }].concat(beskeder),
        tools: aiVaerktoejer().map(v => ({ type: 'function', function: { name: v.name, description: v.description, parameters: v.inputSchema } }))
      });
      const m = (j.choices && j.choices[0] && j.choices[0].message) || { content: '' };
      const t = String(m.content || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
      if (t) tekster.push(t);
      const tc = Array.isArray(m.tool_calls) ? m.tool_calls : [];
      if (!tc.length) { faerdig = true; break; }
      beskeder.push({ role: 'assistant', content: m.content || null, tool_calls: tc });
      for (const c of tc) {
        let input = {};
        try { input = JSON.parse((c.function && c.function.arguments) || '{}'); } catch (e) { input = {}; }
        const navn = c.function && c.function.name;
        const r = await aiKoerVaerktoej(navn, input, aendret);
        kald.push({ name: navn, input, error: !!r.fejl });
        beskeder.push({ role: 'tool', tool_call_id: c.id, content: r.tekst });
      }
      continue;
    }
    /* Claude: hele svaret tilbage UAENDRET, alle vaerktoejssvar i ÉN besked. */
    const j = await aiPost(f, {
      model: f.model, max_tokens: 8000, system, messages: beskeder,
      tools: aiVaerktoejer().map(v => ({ name: v.name, description: v.description, input_schema: v.inputSchema }))
    });
    const blokke = j.content || [];
    const t = blokke.filter(b => b.type === 'text').map(b => b.text).join('\n\n').trim();
    if (t) tekster.push(t);
    const brug = blokke.filter(b => b.type === 'tool_use');
    if (!brug.length || j.stop_reason !== 'tool_use') { faerdig = true; break; }
    beskeder.push({ role: 'assistant', content: blokke });
    const svar = [];
    for (const b of brug) {
      const r = await aiKoerVaerktoej(b.name, b.input, aendret);
      kald.push({ name: b.name, input: b.input || {}, error: !!r.fejl });
      svar.push(Object.assign({ type: 'tool_result', tool_use_id: b.id, content: r.tekst }, r.fejl ? { is_error: true } : {}));
    }
    beskeder.push({ role: 'user', content: svar });
  }
  /* Kun det SIDSTE tekststykke er svaret; tidligere er "jeg slår lige op"-mellemtekst. */
  let text = tekster.length ? tekster[tekster.length - 1] : '';
  if (!faerdig) text = (text ? text + '\n\n' : '') + '(Jeg stoppede efter for mange opslag. Spørg igen, hvis jeg skal fortsætte.)';
  return { text: text || '(tomt svar)', tools: kald, aendret: [...aendret], model: f.model };
}

/* ---------------- router ---------------- */
/* ================= adgangsnoegler, OAuth og MCP =================
 * Se RUNE-ERFARINGER §9a. Modulerne kender hverken databasen eller http'en -
 * alt kommer ind gennem srv-objekterne herunder. */

const nowSec = () => Math.floor(Date.now() / 1000);
const hashToken = raw => crypto.createHash('sha256').update(String(raw)).digest('hex');
const APP_VER_NR = (() => {
  try {
    const m = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8').match(/app\.js\?v=(\d+)/);
    return m ? m[1] : '0';
  } catch (e) { return '0'; }
})();

/** Laver en noegle og returnerer klartekst ÉN gang - kun hashen gemmes. */
function opretToken({ userId, label, scope, clientId, ttl }) {
  const raw = 'kok_' + crypto.randomBytes(24).toString('base64url');
  const id = crypto.randomUUID();
  q.insertToken.run(id, hashToken(raw), userId, label || null,
    scope === 'read' ? 'read' : 'full', clientId || null, nowIso(),
    ttl ? nowSec() + ttl : null);
  return { id, raw };
}
/** Eneste vej ind: baade haandlavede noegler og OAuth-tokens valideres her. */
function findToken(raw) {
  if (!raw) return null;
  const row = q.tokenByHash.get(hashToken(raw), nowSec());
  if (!row) return null;
  const u2 = q.userById.get(row.user_id);
  if (!u2) return null;
  try { q.touchToken.run(nowIso(), row.id); } catch (e) {}
  return { token: row, user: u2, scope: row.scope };
}

const oauth = require('./oauth.js').opret({
  gemKlient(k) {
    q.insertClient.run(k.id, k.name, k.redirect_uris, nowSec());
    console.log(`[oauth] klient registreret: ${k.name}`);
  },
  hentKlient: id => q.clientById.get(String(id || '')) || null,
  /* Access- og refresh-token i ét. Access-tokenet gaar gennem opretToken, saa
   * det ender i tokens-tabellen og valideres af findToken praecis som en
   * haandlavet noegle - bare med et udloeb. */
  udstedTokens(clientId, scope, userId) {
    const ttl = 8 * 3600;
    const t = opretToken({ userId, label: 'OAuth', scope, clientId, ttl });
    const refresh = crypto.randomBytes(32).toString('base64url');
    q.insertRefresh.run(hashToken(refresh), t.id, clientId, scope, userId, nowSec());
    return { access_token: t.raw, token_type: 'Bearer', expires_in: ttl, refresh_token: refresh, scope };
  },
  findRefresh: raw => (raw ? q.refreshByHash.get(hashToken(raw)) : null) || null,
  tilbagekaldRefresh(raw) { if (raw) q.revokeRefresh.run(nowSec(), hashToken(raw)); }
});

const SCOPE_TILLADER = { read: new Set(['read']), full: new Set(['read', 'full']) };

/* ---------------- huti (v55) ----------------
 * Kokkeri -> huti: madplanen kan se, hvad husstanden har i fryseren, koeleskabet og
 * spisekammeret. Hele klienten (kun http(s), ingen viderestilling, timeout, faste
 * fejlkoder, rensning, cache) bor i app/huti.js. Indstillingerne `huti_url`,
 * `huti_key` og `huti_status` er IKKE i SETTING_KEYS: de saettes kun gennem
 * /api/huti/forbind, saa »ny adresse kraever noeglen igen« ikke kan omgaas. */
const hutiMod = require('./huti.js');
const hutiForb = hutiMod.opret({ setting, setSetting: (k, v) => q.setSetting.run(k, String(v == null ? '' : v)), log: console.log });
const mcpModul = require('./mcp.js');
/* Opskrifterne til huti-matcheren - samme liste som MCP-vaerktoejerne bruger. */
const alleOpskrifter = () => q.itemsByKind.all('recipe').map(r => { try { return JSON.parse(r.data); } catch (e) { return null; } }).filter(Boolean);
const hentOpskrift = id => {
  const row = q.itemById.get(String(id || ''));
  if (!row || row.deleted) return null;
  try { const r = JSON.parse(row.data); return r && r.kind === 'recipe' ? r : null; } catch (e) { return null; }
};

const mcp = require('./mcp.js').opret({
  version: APP_VER_NR,
  maa: (auth, scope) => (SCOPE_TILLADER[auth.scope] || SCOPE_TILLADER.read).has(scope),
  godkendMcp(req) {
    const h = String(req.headers.authorization || '');
    const m = /^Bearer\s+(.+)$/i.exec(h.trim());
    return m ? findToken(m[1].trim()) : null;
  },
  /* Pegepinden til autorisationsserveren. Stien med /mcp bagpaa er den
   * kanoniske i RFC 9728; den nogne form serveres ogsaa, fordi flere klienter
   * proever den foerst. */
  oauthUdfordring: req => `Bearer realm="Kokkeri", `
    + `resource_metadata="${oauth.base(req)}/.well-known/oauth-protected-resource/mcp"`,
  readJsonBody: req => readBody(req),
  logError: besked => console.error('[fejl] ' + besked),
  /* Data: PRAECIS de veje webappen bruger. */
  listItems: kind => q.itemsByKind.all(kind).map(r => { try { return JSON.parse(r.data); } catch (e) { return null; } }).filter(Boolean),
  getItem(id) {
    const row = q.itemById.get(String(id || ''));
    if (!row || row.deleted) return null;
    try { return JSON.parse(row.data); } catch (e) { return null; }
  },
  gemItem(item) {
    const rent = sanitizeItem(item);
    if (!rent) return false;
    q.upsertItem.run(rent.id, rent.kind, rent.json, nowIso(), rent.deleted);
    return true;
  },
  nyId: () => crypto.randomUUID(),
  totalMin: r => Math.max(r.totalMin || 0, (r.prepMin || 0) + (r.cookMin || 0)) || null,
  host(r) {
    if (!r || !r.url) return '';
    try { return new URL(r.url).hostname.replace(/^www\./, ''); } catch (e) { return ''; }
  },
  /* Afdelingen gaettes i browseren (guessSection i p1b_food.js). Serveren
   * lader feltet staa tomt - listen viser den saa under "Andet". */
  gaetAfdeling: () => '',
  /* Tilbud fra eTilbudsavis (v44) - asynkrone, kaster med status ved fejl. */
  tilbud: { opsaetning: () => tilbudOpsaetning(), soeg: (q2, butik, rel) => tilbudSoeg(q2, butik, rel), alle: () => tilbudAlle() },
  /* huti (v55) - kun laesning; noeglen bliver her. */
  huti: { beholdning: () => hutiForb.beholdning(), indkoeb: () => hutiForb.indkoeb(), linje: v => hutiMod.vareLinje(v) },
  /* Vinkaelderen i Cellarius (v53) - kun laesning; noeglen bliver her. */
  cellarius: {
    retTekst: r => cellariusRetTekst(r),
    async kaelder() {
      const f = await cellariusForbindelse();
      if (!f.ok) return f;
      const k = await cellariusKaelder(f.base, f.key, f.konto);
      return k.ok ? { ok: true, vine: k.vine.map(v => Object.assign({}, v, { linje: cellariusVinLinje(v) })), url: f.base } : k;
    },
    /* Cellarius' egen madparring - svarer { ok: false, kode: 'not_allowed' }, saa laenge
     * Cellarius lukker den for integrationsnoegler; saa vaelger kalderen selv. */
    async parring(tekst, limit) {
      const f = await cellariusForbindelse();
      if (!f.ok) return f;
      return cellariusKald(f.base, f.key, 'POST', '/accounts/' + encodeURIComponent(f.konto) + '/pairings', { recipe: tekst, limit });
    }
  }
});

/* De offentlige OAuth-ruter skal kunne naas fra claude.ai's oprindelse. */
function oauthCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, MCP-Protocol-Version');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
}
const sendJson = (res, kode, obj, cors) => {
  if (cors) oauthCors(res);
  const s = JSON.stringify(obj);
  res.writeHead(kode, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(s);
};
/* /token og /revoke sender form-kodet krop (OAuth-standard), /register JSON. */
async function oauthKrop(req) {
  const raa = await new Promise((resolve, reject) => {
    let n = 0; const dele = [];
    req.on('data', c => { n += c.length; if (n > 1e6) { reject(new Error('for stor')); req.destroy(); return; } dele.push(c); });
    req.on('end', () => resolve(Buffer.concat(dele).toString('utf8')));
    req.on('error', reject);
  });
  if (String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase() === 'application/json') {
    try { return JSON.parse(raa || '{}'); } catch (e) { return {}; }
  }
  return Object.fromEntries(new URLSearchParams(raa));
}

/* Skjult felt, der binder samtykke-formularen til netop denne session.
 * Formularen er appens eneste cookie-godkendte rute uden JSON-krop og staar
 * derfor uden for den faelles Content-Type-barriere. */
function samtykkeBevis(req) {
  const tok = readCookies(req).kokkeri_session || '';
  return crypto.createHmac('sha256', tok + setting('ical_token', '')).update('oauth-consent').digest('hex');
}
function samtykkeHtml(req, q2, o) {
  const H = s => String(s == null ? '' : s).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const felter = ['client_id', 'redirect_uri', 'response_type', 'scope', 'state',
    'code_challenge', 'code_challenge_method']
    .map(k => `<input type="hidden" name="${k}" value="${H(q2.get(k) || '')}">`).join('');
  return `<!doctype html><html lang="da"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Giv adgang til ${H(APP_NAME)}</title>
<link rel="stylesheet" href="/style.css?v=${APP_VER_NR}">
</head><body style="padding:0">
<main style="max-width:520px;margin:8vh auto;padding:0 18px">
  <div class="panelbox">
    <h1 style="margin-top:0">Giv adgang til ${H(APP_NAME)}?</h1>
    <p><b>${H(o.klient.name)}</b> vil have adgang til dine opskrifter, din madplan
       og din indkøbsliste som <b>${H(o.bruger)}</b>.</p>
    <p class="small muted">Adgangen er ${o.scope === 'read' ? 'kun læsning' : 'læsning og skrivning'}.
       Du kan trække den tilbage når som helst under Indstillinger.</p>
    <form method="post" action="/oauth/authorize">
      ${felter}
      <input type="hidden" name="bevis" value="${samtykkeBevis(req)}">
      <div class="actions" style="display:flex;gap:10px;margin-top:20px">
        <button class="btn" type="submit" name="godkend" value="nej">Afvis</button>
        <button class="btn primary" type="submit" name="godkend" value="ja">Giv adgang</button>
      </div>
    </form>
  </div>
</main></body></html>`;
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname;
  const ctx = reqContext(req);

  try {
    /* --- static --- */
    if (req.method === 'GET' && (p === '/' || p === '/index.html')) return serveStatic(res, 'index.html');
    /* Direkte adresser (/opskrifter, /opskrift/<id> ...) - ogsaa ved et
     * genindlaes eller et bogmaerke. KUN de kendte stier, jf. app/shared/ruter.js:
     * en catch-all ville svare 200 med HTML paa en stavefejl i et filnavn. */
    if (req.method === 'GET' && ruter.ruteForSti(p)) return serveStatic(res, 'index.html');
    if (req.method === 'GET' && p === '/manifest.webmanifest') {
      /* Genvejen paa hjemmeskaermen skal aabne DEN side, man stod paa, da man
       * lavede den - iOS laeser start_url fra manifestet, ikke adresselinjen.
       * Stien slaas op i ruteren og bygges forfra: et manifest maa ikke pege
       * paa hvad som helst, nogen skriver i adressen. */
      const raa = String(u.searchParams.get('start') || '').split('?')[0];
      const oensket = raa ? ruter.ruteForSti(raa) : null;
      const start = (oensket && ruter.stiForSide(oensket.side, oensket.arg)) || '/';
      res.writeHead(200, { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'no-cache' });
      return res.end(JSON.stringify({
        name: APP_NAME, short_name: 'Kokkeri', start_url: start, scope: '/', display: 'standalone',
        background_color: '#0b0f14', theme_color: '#e0703c', lang: 'da',
        icons: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
                { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }]
      }));
    }
    if (req.method === 'GET' && /^\/(app\.js|style\.css|sw\.js|icon-\d+\.png|favicon\.ico)$/.test(p)) {
      return serveStatic(res, p === '/favicon.ico' ? 'icon-192.png' : p.slice(1));
    }
    /* sw.js henter ruterne med importScripts - samme fil som serveren bruger */
    if (req.method === 'GET' && p === '/ruter.js') return serveStatic(res, 'ruter.js', path.join(APP_DIR, 'shared'));

    /* offentlig delt opskrift (ingen session - beskyttet af unikt token pr. opskrift) */
    if (p.startsWith('/del/') && req.method === 'GET') {
      const token = decodeURIComponent(p.slice(5)).replace(/[^0-9a-f]/g, '');
      if (token.length < 16) return err(res, 404, 'Ikke fundet');
      /* ét indeks-opslag (idx_items_share) - ikke en scanning af hele biblioteket */
      const rad = q.recipeByShare.get(token);
      let rec = null;
      try { rec = rad ? JSON.parse(rad.data) : null; } catch (e) {}
      if (!rec) return err(res, 404, 'Opskriften findes ikke – delingen kan være slået fra');
      /* billedet bor for sig selv nu - hent det kun til den ene side */
      if (rec.imageVer && !rec.image) {
        const irad = q.imageById.get(imgId(rec.id));
        try { if (irad) rec.image = JSON.parse(irad.data).dataUrl; } catch (e) {}
      }
      const H = s => String(s == null ? '' : s).replace(/[&<>"']/g, c =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
      const ings = (rec.ingredients || []).map(l => /^##\s*/.test(l)
        ? `<li class="grp">${H(l.replace(/^##\s*/, ''))}</li>` : `<li>${H(l)}</li>`).join('');
      const steps = (rec.instructions || []).map(s2 => /^##\s*/.test(s2)
        ? `</ol><h3>${H(s2.replace(/^##\s*/, ''))}</h3><ol>` : `<li>${H(s2)}</li>`).join('');
      const meta = [rec.category, rec.servings ? rec.servings + ' portioner' : '',
        rec.totalMin || rec.cookMin ? '⏱ ' + (rec.totalMin || ((rec.prepMin || 0) + (rec.cookMin || 0))) + ' min' : '']
        .filter(Boolean).join(' · ');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(`<!doctype html><html lang="da"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${H(rec.title)}</title>
<style>
body{font:16px/1.5 system-ui,-apple-system,sans-serif;margin:0;background:#0b0f14;color:#e6edf3}
@media(prefers-color-scheme:light){body{background:#f4f5f7;color:#1c2128}.wrap{background:#fff}}
.wrap{max-width:760px;margin:0 auto;padding:28px 22px 60px}
img{max-width:100%;border-radius:12px}
h1{margin:8px 0 4px}.meta{color:#8b98a5;margin-bottom:18px}
ul{list-style:none;padding:0}ul li{padding:6px 0;border-bottom:1px solid rgba(128,148,168,.25)}
ul li.grp{font-weight:700;color:#e0703c;border:0;padding-top:14px}
ol li{padding:5px 0 5px 4px}
.foot{margin-top:36px;color:#8b98a5;font-size:13px}
a{color:#539bf5;text-decoration:none}
</style></head><body><div class="wrap">
${rec.image ? `<img src="${rec.image}" alt="">` : ''}
<h1>${H(rec.title)}</h1>
<div class="meta">${H(meta)}</div>
${rec.description ? `<p>${H(rec.description)}</p>` : ''}
<h2>Ingredienser</h2><ul>${ings}</ul>
<h2>Fremgangsmåde</h2><ol>${steps}</ol>
${rec.book ? `<p class="foot">Fra ${H(rec.book)}${rec.bookPage ? ', s. ' + H(rec.bookPage) : ''}${rec.bookAuthor ? ' · ' + H(rec.bookAuthor) : ''}</p>` : ''}
${rec.url ? `<p class="foot">Original: <a href="${H(rec.url)}" rel="noopener">${H(rec.url)}</a></p>` : ''}
<p class="foot">Delt fra ${H(APP_NAME)} 🍳</p>
</div></body></html>`);
    }

    /* ================= OAuth + MCP =================
     * Ligger UDEN for /api/: de to .well-known-dokumenter har faste stier,
     * og /token sender form-kodet krop, ikke JSON. Derfor gaar de heller ikke
     * gennem Content-Type-barrieren nedenfor. */
    if (req.method === 'OPTIONS' && (p === '/mcp' || p.startsWith('/oauth/') || p.startsWith('/.well-known/oauth-'))) {
      oauthCors(res);
      res.writeHead(204);
      return res.end();
    }

    /* Opdagelse. BEGGE former serveres: RFC 9728 haenger ressourcens sti paa
     * (/.well-known/oauth-protected-resource/mcp), men flere klienter proever
     * den nogne form foerst. To linjer sparer en tavs opdagelsesfejl. */
    if (/^\/\.well-known\/oauth-protected-resource(\/.*)?$/.test(p) && req.method === 'GET') {
      return sendJson(res, 200, oauth.beskyttetRessource(req), true);
    }
    if (/^\/\.well-known\/oauth-authorization-server(\/.*)?$/.test(p) && req.method === 'GET') {
      return sendJson(res, 200, oauth.serverMetadata(req), true);
    }

    if (p === '/oauth/register' && req.method === 'POST') {
      const r = oauth.registrer(await oauthKrop(req));
      if (r.fejl) return sendJson(res, 400, { error: 'invalid_client_metadata', error_description: r.fejl }, true);
      return sendJson(res, 201, r.klient, true);
    }

    if (p === '/oauth/authorize' && (req.method === 'GET' || req.method === 'POST')) {
      const felter = req.method === 'GET' ? u.searchParams
        : new URLSearchParams(Object.entries(await oauthKrop(req)).map(([k, v]) => [k, String(v)]));
      const bruger = currentUser(req);
      if (!bruger) {
        /* Send til login og tilbage bagefter. Frontenden whitelister stien,
         * saa login-siden ikke bliver en aaben viderestilling - og det er
         * praecis her, brugeren er indstillet paa at godkende noget. */
        res.writeHead(302, { Location: '/?next=' + encodeURIComponent(req.url), 'Cache-Control': 'no-store' });
        return res.end();
      }
      const o = oauth.tjekAutorisation(felter);
      if (o.fejl) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end(o.fejl);
      }
      if (req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(samtykkeHtml(req, felter, Object.assign({ bruger: bruger.username }, o)));
      }
      /* CSRF: sammenlign bufferLAENGDER, ikke strenglaengder - timingSafeEqual
       * kaster paa forskellig laengde, og et flerbyte-tegn snyder .length. */
      const givet = Buffer.from(String(felter.get('bevis') || ''));
      const vaentet = Buffer.from(samtykkeBevis(req));
      if (givet.length !== vaentet.length || !crypto.timingSafeEqual(givet, vaentet)) {
        console.log('[fejl] oauth-samtykke afvist (ugyldigt bevis)');
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Ugyldig formular. Prøv at forbinde igen.');
      }
      /* Afvisning skal meldes tilbage til klienten - ellers staar den og
       * venter paa en kode, der aldrig kommer. */
      if (felter.get('godkend') !== 'ja') {
        const url = new URL(o.redirect);
        url.searchParams.set('error', 'access_denied');
        if (o.state) url.searchParams.set('state', o.state);
        res.writeHead(302, { Location: url.toString(), 'Cache-Control': 'no-store' });
        return res.end();
      }
      const maal = oauth.giveTilladelse(o, bruger.id);
      console.log(`[oauth] ${bruger.username} gav "${o.klient.name}" adgang (${o.scope})`);
      res.writeHead(302, { Location: maal, 'Cache-Control': 'no-store' });
      return res.end();
    }

    if (p === '/oauth/token' && req.method === 'POST') {
      const krop = await oauthKrop(req);
      const r = krop.grant_type === 'refresh_token' ? oauth.forny(krop)
        : krop.grant_type === 'authorization_code' ? oauth.byttKode(krop)
          : { fejl: 'unsupported_grant_type' };
      if (r.fejl) return sendJson(res, 400, { error: r.fejl }, true);
      return sendJson(res, 200, r, true);
    }

    if (p === '/oauth/revoke' && req.method === 'POST') {
      const krop = await oauthKrop(req);
      const raa = String(krop.token || '');
      if (raa) {
        const t = q.tokenByHash.get(hashToken(raa), nowSec());
        if (t) db.prepare('DELETE FROM tokens WHERE id = ?').run(t.id);
        q.revokeRefresh.run(nowSec(), hashToken(raa));
      }
      return sendJson(res, 200, {}, true);      // RFC 7009: altid 200
    }

    if (p === '/mcp') return mcp.haandter(req, res);

    if (!p.startsWith('/api/')) return err(res, 404, 'Ikke fundet');

    /* --- API --- */
    const user = currentUser(req);
    /* CSRF-barrieren: en fremmed side kan kun sende »simple« typer (text/plain,
     * form) uden preflight. MIME-essensen sammenlignes PRAECIST - `includes()` lod
     * »text/plain; x=application/json« slippe igennem (sikkerhedsreviewet 14/10-2026).
     * Uploads (backup-gendannelse, billeder) gaar ogsaa som JSON her; OAuth-samtykket
     * har sin egen vagt (samtykkeBevis), /mcp og /token kraever en Bearer-noegle. */
    const ctEssens = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    const isJson = ctEssens === 'application/json';
    if (req.method !== 'GET' && !isJson) return err(res, 400, 'Content-Type skal være application/json');
    const body = req.method === 'GET' ? {} : await readBody(req);

    /* iCal-abonnement af madplanen (ingen session - beskyttet af token) */
    if (p === '/api/madplan.ics' && req.method === 'GET') {
      const token = String(u.searchParams.get('token') || '');
      const want = setting('ical_token', '');
      if (!want || token !== want) return err(res, 403, 'Ugyldigt kalender-token');
      const entries = q.itemsByKind.all('planEntry').map(r => JSON.parse(r.data));
      /* Slaa KUN de opskrifter op, madplanen faktisk henviser til. Feedet blev
       * pollet af kalender-apps hvert kvarter og parsede foer hele biblioteket. */
      const cache = new Map();
      const hentRec = id => {
        if (!id) return null;
        if (!cache.has(id)) {
          const row = q.recipeById.get(id);
          let x = null;
          try { x = row ? JSON.parse(row.data) : null; } catch (e) {}
          cache.set(id, x);
        }
        return cache.get(id);
      };
      const icsEsc = s => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
      const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
      const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Kokkeri//DA', 'CALSCALE:GREGORIAN',
        'X-WR-CALNAME:' + icsEsc(APP_NAME + ' madplan'), 'X-WR-TIMEZONE:Europe/Copenhagen'];
      const SLOT_DA = { breakfast: 'Morgenmad', lunch: 'Frokost', other: 'Andet' };
      for (const e of entries) {
        if (!e.date || !/^\d{4}-\d{2}-\d{2}$/.test(e.date)) continue;
        const rec = e.recipeId ? hentRec(e.recipeId) : null;
        const slotPre = SLOT_DA[e.slot] ? SLOT_DA[e.slot] + ': ' : '';
        const title = slotPre + (rec ? rec.title : (e.text || 'Madplan'));
        lines.push('BEGIN:VEVENT', `UID:${e.id}@kokkeri`, 'DTSTAMP:' + stamp,
          `DTSTART;VALUE=DATE:${e.date.replace(/-/g, '')}`,
          'SUMMARY:' + icsEsc('🍽 ' + title));
        /* v54: vinen til retten staar ogsaa i kalenderen */
        const beskr = [e.wine ? '🍷 ' + e.wine : '', rec && rec.url ? rec.url : ''].filter(Boolean).join('\n');
        if (beskr) lines.push('DESCRIPTION:' + icsEsc(beskr));
        lines.push('END:VEVENT');
      }
      lines.push('END:VCALENDAR');
      res.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(lines.join('\r\n'));
    }

    /* offentlig config til login-siden (ingen session paakraevet) */
    if (p === '/api/public-config' && req.method === 'GET') {
      const total = q.userCount.get().n;
      return send(res, 200, {
        appName: APP_NAME,
        allowRegistration: total === 0 || setting('allow_registration', '1') === '1'
      });
    }

    /* auth */
    if (p === '/api/register' && req.method === 'POST') {
      const total = q.userCount.get().n;
      const allowReg = total === 0 || setting('allow_registration', '1') === '1';
      if (!allowReg) return err(res, 403, 'Registrering af nye brugere er slået fra');
      const username = String(body.username || '').trim();
      if (!USERNAME_RE.test(username)) return err(res, 400, 'Brugernavn: 2-32 tegn (bogstaver, tal, . _ -)');
      if (!validPassword(body.password)) return err(res, 400, 'Kodeordet skal være mindst 8 tegn');
      if (q.userByName.get(username)) return err(res, 409, 'Brugernavnet er optaget');
      const salt = crypto.randomBytes(16).toString('hex');
      const info = q.insertUser.run(username, salt, hashPassword(body.password, salt), total === 0 ? 1 : 0, nowIso());
      createSession(res, Number(info.lastInsertRowid), ctx.secure);
      const nu = q.userById.get(Number(info.lastInsertRowid));
      console.log(`[bruger] oprettet: ${username}${total === 0 ? ' (admin)' : ''}`);
      return send(res, 200, { me: meJson(nu), firstUser: total === 0 });
    }
    if (p === '/api/login' && req.method === 'POST') {
      const key = (req.socket.remoteAddress || '') + '|' + String(body.username || '');
      if (rateLimited(key)) return err(res, 429, 'For mange forsøg – prøv igen om et kvarter');
      const usr = q.userByName.get(String(body.username || '').trim());
      if (!usr || !verifyPassword(usr, String(body.password || ''))) {
        noteAttempt(key);
        return err(res, 401, 'Forkert brugernavn eller kodeord');
      }
      createSession(res, usr.id, ctx.secure);
      return send(res, 200, { me: meJson(usr) });
    }
    /* Glemt kodeord: engangskode + nyt kodeord. Samme svar, uanset om brugeren findes. */
    if (p === '/api/recover' && req.method === 'POST') {
      const navn = String(body.username || '').trim();
      const key = 'gendan|' + (req.socket.remoteAddress || '') + '|' + navn.toLowerCase();
      if (rateLimited(key)) return err(res, 429, 'For mange forsøg – prøv igen om et kvarter');
      /* FOER koden bruges, ellers koster et for kort kodeord en engangskode */
      if (!validPassword(body.password)) return err(res, 400, 'Nyt kodeord skal være mindst 8 tegn');
      const usr = q.userByName.get(navn);
      if (!usr || !gendan.brugKode(usr.id, body.code)) {
        noteAttempt(key);
        return err(res, 401, 'Brugernavn og kode passer ikke sammen, eller koden er brugt eller udløbet');
      }
      const salt = crypto.randomBytes(16).toString('hex');
      q.setPassword.run(salt, hashPassword(body.password, salt), usr.id);
      q.deleteUserSessions.run(usr.id);
      createSession(res, usr.id, ctx.secure);
      console.log(`[bruger] ${usr.username} satte nyt kodeord med en genoprettelseskode`);
      return send(res, 200, { me: meJson(usr) });
    }
    if (p === '/api/logout' && req.method === 'POST') {
      if (user) q.deleteSession.run(user._token);
      res.setHeader('Set-Cookie', 'kokkeri_session=; Path=/; Max-Age=0');
      return send(res, 200, { ok: true });
    }

    /* webauthn login (ingen session påkrævet) */
    if (p === '/api/webauthn/login/options' && req.method === 'POST') {
      const challenge = b64u(crypto.randomBytes(32));
      const challengeId = issueChallenge({ challenge, origin: ctx.origin, rpId: ctx.rpId, type: 'get' });
      return send(res, 200, {
        challengeId,
        publicKey: { challenge, rpId: ctx.rpId, timeout: 60000, userVerification: 'preferred', allowCredentials: [] }
      });
    }
    if (p === '/api/webauthn/login/verify' && req.method === 'POST') {
      const c = takeChallenge(String(body.challengeId || ''));
      if (!c || c.type !== 'get') return err(res, 400, 'Challenge er udløbet – prøv igen');
      const cred = q.credById.get(String(body.id || ''));
      if (!cred) return err(res, 401, 'Ukendt passkey');
      const cdJson = fromB64u(body.response && body.response.clientDataJSON);
      const authData = fromB64u(body.response && body.response.authenticatorData);
      const sig = fromB64u(body.response && body.response.signature);
      verifyClientData(cdJson, 'webauthn.get', c.challenge, c.origin);
      const ad = parseAuthData(authData);
      if (!ad.rpIdHash.equals(sha256(Buffer.from(c.rpId)))) return err(res, 401, 'Forkert rpId');
      if (!(ad.flags & 0x01)) return err(res, 401, 'Bruger ikke til stede');
      if (!verifyAssertionSignature(cred.jwk, authData, cdJson, sig)) return err(res, 401, 'Ugyldig signatur');
      if (ad.counter > 0 && cred.counter > 0 && ad.counter <= cred.counter) return err(res, 401, 'Ugyldig tæller (klonet nøgle?)');
      q.updateCounter.run(ad.counter, cred.id);
      const usr = q.userById.get(cred.user_id);
      if (!usr) return err(res, 401, 'Brugeren findes ikke længere');
      createSession(res, usr.id, ctx.secure);
      return send(res, 200, { me: meJson(usr) });
    }

    /* alt herunder kræver login */
    if (!user) return err(res, 401, 'Ikke logget ind');

    if (p === '/api/me' && req.method === 'GET') return send(res, 200, { me: meJson(user) });

    if (p === '/api/password' && req.method === 'POST') {
      if (!verifyPassword(user, String(body.current || ''))) return err(res, 401, 'Nuværende kodeord er forkert');
      if (!validPassword(body.password)) return err(res, 400, 'Nyt kodeord skal være mindst 8 tegn');
      const salt = crypto.randomBytes(16).toString('hex');
      q.setPassword.run(salt, hashPassword(body.password, salt), user.id);
      return send(res, 200, { ok: true });
    }

    /* Nye genoprettelseskoder. Kraever kodeordet: en aaben fane maa ikke kunne
     * laves om til varig adgang. Koderne vises kun i dette ene svar. */
    if (p === '/api/recovery-codes' && req.method === 'POST') {
      const key = 'koder|' + user.id;
      if (rateLimited(key)) return err(res, 429, 'For mange forsøg – prøv igen om et kvarter');
      if (!verifyPassword(user, String(body.current || ''))) {
        noteAttempt(key);
        return err(res, 401, 'Kodeordet er forkert');
      }
      const codes = gendan.nyeKoder(user.id);
      return send(res, 200, { codes, me: meJson(user) });
    }

    /* webauthn registrering */
    if (p === '/api/webauthn/register/options' && req.method === 'POST') {
      const challenge = b64u(crypto.randomBytes(32));
      const challengeId = issueChallenge({ challenge, origin: ctx.origin, rpId: ctx.rpId, type: 'create', userId: user.id });
      return send(res, 200, {
        challengeId,
        publicKey: {
          challenge,
          rp: { name: APP_NAME, id: ctx.rpId },
          user: { id: b64u(Buffer.from('user-' + user.id)), name: user.username, displayName: user.username },
          pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
          timeout: 60000,
          attestation: 'none',
          authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
          excludeCredentials: q.credsByUser.all(user.id).map(c => ({ type: 'public-key', id: c.id }))
        }
      });
    }
    if (p === '/api/webauthn/register/verify' && req.method === 'POST') {
      const c = takeChallenge(String(body.challengeId || ''));
      if (!c || c.type !== 'create' || c.userId !== user.id) return err(res, 400, 'Challenge er udløbet – prøv igen');
      const cdJson = fromB64u(body.response && body.response.clientDataJSON);
      verifyClientData(cdJson, 'webauthn.create', c.challenge, c.origin);
      const [att] = cborDecodeFirst(fromB64u(body.response && body.response.attestationObject));
      const authData = att.get('authData');
      if (!Buffer.isBuffer(authData)) return err(res, 400, 'Manglende authData');
      const ad = parseAuthData(authData);
      if (!ad.rpIdHash.equals(sha256(Buffer.from(c.rpId)))) return err(res, 400, 'Forkert rpId');
      if (!ad.credId || !ad.cose) return err(res, 400, 'Ingen credential-data');
      const jwk = coseToJwk(ad.cose);
      const credId = b64u(ad.credId);
      if (q.credById.get(credId)) return err(res, 409, 'Denne passkey er allerede registreret');
      const label = String(body.label || '').slice(0, 100) || 'Passkey';
      q.insertCred.run(credId, user.id, JSON.stringify(jwk), ad.counter, label, nowIso());
      return send(res, 200, { me: meJson(user) });
    }
    if (p.startsWith('/api/webauthn/credentials/') && req.method === 'DELETE') {
      q.deleteCred.run(decodeURIComponent(p.slice('/api/webauthn/credentials/'.length)), user.id);
      return send(res, 200, { me: meJson(q.userById.get(user.id)) });
    }

    /* ---- data: items (faelles for alle brugere) ---- */
    if (p === '/api/items' && req.method === 'GET') {
      const kind = u.searchParams.get('kind');
      if (kind && !KINDS.has(kind)) return err(res, 400, 'Ukendt datatype');
      /* Uden ?kind udelades recipeImage (hentes via /api/image) og crawlSeen
       * (bruges kun af masse-importen) - de har intet at goere i login-svaret. */
      const rows = kind ? q.rawByKind.all(kind) : q.rawExcept.all();
      const kort = u.searchParams.get('fields') === 'card';
      return streamItems(res, rows, kort);
    }
    /* Opskriftens fulde indhold - naar man aabner én fra listen. */
    if (p.startsWith('/api/items/') && req.method === 'GET' && !p.endsWith('/bulk')) {
      const row = q.recipeById.get(decodeURIComponent(p.slice('/api/items/'.length)));
      if (!row) return err(res, 404, 'Findes ikke');
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end('{"item":' + row.data + '}');
    }
    if (p.startsWith('/api/image/') && req.method === 'GET') {
      const row = q.imageById.get(imgId(decodeURIComponent(p.slice('/api/image/'.length))));
      if (!row) return err(res, 404, 'Intet billede');
      let bild = null;
      try { bild = decodeDataUrl(JSON.parse(row.data).dataUrl); } catch (e) {}
      if (!bild) return err(res, 404, 'Billedet kan ikke laeses');
      const etag = '"' + crypto.createHash('sha1').update(row.updated_at + bild.buf.length).digest('hex').slice(0, 16) + '"';
      if (req.headers['if-none-match'] === etag) { res.writeHead(304, { ETag: etag }); return res.end(); }
      res.writeHead(200, {
        'Content-Type': bild.type,
        'Content-Length': bild.buf.length,
        ETag: etag,
        /* URL'en er versioneret med ?v=imageVer, saa indholdet kan aldrig skifte
         * bag om cachen - derfor immutable. */
        'Cache-Control': 'private, max-age=31536000, immutable'
      });
      return res.end(bild.buf);
    }
    if (p === '/api/items' && req.method === 'POST') {
      const it = sanitizeItem(body.item);
      if (!it) return err(res, 400, 'Ugyldigt element');
      const stamp = nowIso();
      q.upsertItem.run(it.id, it.kind, it.json, stamp, it.deleted);
      return send(res, 200, { ok: true, updatedAt: stamp });
    }
    if (p === '/api/items/bulk' && req.method === 'POST') {
      const arr = Array.isArray(body.items) ? body.items.slice(0, 50000) : null;
      if (!arr) return err(res, 400, 'Forventede { items: [...] }');
      let n = 0;
      const stamp = nowIso();
      db.exec('BEGIN');
      try {
        for (const raw of arr) {
          const it = sanitizeItem(raw);
          if (!it) continue;
          q.upsertItem.run(it.id, it.kind, it.json, stamp, it.deleted);
          n++;
        }
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      return send(res, 200, { imported: n });
    }

    /* ---- indstillinger (app-parametre + logo + AI) ---- */
    if (p === '/api/settings' && req.method === 'GET') {
      return send(res, 200, Object.assign(appSettingsJson(), { icalToken: setting('ical_token', '') }));
    }
    if (p === '/api/settings' && req.method === 'POST') {
      const entries = body.settings && typeof body.settings === 'object' ? body.settings : null;
      if (!entries) return err(res, 400, 'Forventede { settings: {...} }');
      /* Tjek ALT foer noget skrives. */
      for (const [key, val] of Object.entries(entries)) {
        if (!SETTING_KEYS.has(key)) return err(res, 400, 'Ukendt indstilling: ' + key);
        const str = key === 'app' ? JSON.stringify(val) : String(val == null ? '' : val);
        if (str.length > SETTING_MAX[key]) return err(res, 413, key + ' er for stor');
      }
      if (!user.is_admin) {
        /* Registreringen styres kun af admin (/api/admin/settings). */
        if ('allow_registration' in entries) return err(res, 403, 'Kun en administrator kan slå registrering til eller fra');
        /* En ny adresse kraever noeglen igen: ellers kunne en ikke-admin flytte fx
         * Home Assistant-adressen til sin egen server og faa det gemte token tilsendt
         * ved naeste kald (samme regel som huti). Det samme gaelder AI-udbyderen: med
         * »openai« sendes ai_key til ai_url. */
        const nyVaerdi = k => k in entries && String(entries[k] == null ? '' : entries[k]) !== setting(k, '');
        for (const [urlNoegle, hemmelig] of Object.entries(URL_INDSTILLINGER)) {
          const flytter = nyVaerdi(urlNoegle) && String(entries[urlNoegle] || '') !== '';
          const flytterAi = urlNoegle === 'ai_url' && nyVaerdi('ai_provider');
          if ((flytter || flytterAi) && setting(hemmelig, '') && !(hemmelig in entries)) {
            return err(res, 403, 'En ny adresse kræver nøglen igen – angiv nøglen, eller bed en administrator om at flytte forbindelsen');
          }
        }
      }
      for (const [key, val] of Object.entries(entries)) {
        const str = key === 'app' ? JSON.stringify(val) : String(val == null ? '' : val);
        /* Netvagten: hvem satte adressen? Admin -> interne adresser tilladt. En ikke-admin,
         * der gemmer den SAMME adresse igen (panelet sender alle felter), aendrer intet. */
        if (key in URL_INDSTILLINGER && (user.is_admin || str !== setting(key, ''))) {
          q.setSetting.run(key + '_admin', user.is_admin ? '1' : '0');
        }
        q.setSetting.run(key, str);
      }
      return send(res, 200, appSettingsJson());
    }

    /* ---- opskrift-import fra URL ---- */
    if (p === '/api/fetch-recipe' && req.method === 'GET') {
      let target;
      try { target = new URL(String(u.searchParams.get('url') || '')); } catch (e) { return err(res, 400, 'Ugyldig URL'); }
      if (target.protocol !== 'https:' && target.protocol !== 'http:') return err(res, 400, 'Kun http/https-links');
      try {
        const html = await fetchPage(target.href, !!user.is_admin);
        const recipe = extractRecipe(html, target.href);
        if (recipe) return send(res, 200, { recipe });
        /* intet JSON-LD: returner sidens tekst, saa AI'en kan proeve */
        const titleM = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
        const ogImg = html.match(/<meta[^>]+property\s*=\s*["']og:image["'][^>]+content\s*=\s*["']([^"']+)["']/i) ||
                      html.match(/<meta[^>]+content\s*=\s*["']([^"']+)["'][^>]+property\s*=\s*["']og:image["']/i);
        return send(res, 200, {
          recipe: null,
          pageTitle: titleM ? decodeEntities(titleM[1]).trim().slice(0, 300) : '',
          pageImage: ogImg ? ogImg[1] : '',
          pageText: stripHtml(html).slice(0, 30000)
        });
      } catch (e) {
        /* Netvagtens fejl (blokeret/ikke naaet/timeout/for stor) ser ens ud udadtil. */
        /* 422, ikke 502: Cloudflare-tunnellen foran Kokkeri bytter et 502-svar ud med
         * sin egen side, og saa naar beskeden aldrig frem (brugeren saa kun »HTTP 502«). */
        if (e.kode) { netFejlLog('import', e); return err(res, 422, NET_FEJL_SIDE); }
        if (e.sideStatus === 401 || e.sideStatus === 403 || e.sideStatus === 429 || e.sideStatus === 503) {
          /* Bot-vaern (Cloudflare o.l.) afviser servere - men ikke brugerens egen browser. */
          return send(res, 422, { error: 'Siden afviser automatisk hentning (svarede ' + e.sideStatus + '). Åbn opskriften i din browser, vælg Vis kilde (⌘⌥U), kopiér alt og indsæt det i feltet herunder.', pasteHint: true });
        }
        return err(res, 422, 'Kunne ikke hente siden: ' + e.message);
      }
    }

    /* ---- opskrift-parsning af indsat HTML ----
     * Til sider bag login: brugeren kopierer sidens HTML (vis kilde / Cmd+A)
     * fra sin egen indloggede browser og indsaetter den - serveren koerer
     * praecis samme parser som ved URL-import (JSON-LD -> microdata). */
    if (p === '/api/parse-recipe' && req.method === 'POST') {
      const html = typeof body.html === 'string' ? body.html.slice(0, 3e6) : '';
      if (!html.trim()) return err(res, 400, 'Ingen HTML at analysere');
      let pageUrl = '';
      try { pageUrl = body.url ? new URL(String(body.url)).href : ''; } catch (e) {}
      const recipe = extractRecipe(html, pageUrl);
      if (recipe) return send(res, 200, { recipe });
      const titleM = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const ogImg = html.match(/<meta[^>]+property\s*=\s*["']og:image["'][^>]+content\s*=\s*["']([^"']+)["']/i) ||
                    html.match(/<meta[^>]+content\s*=\s*["']([^"']+)["'][^>]+property\s*=\s*["']og:image["']/i);
      return send(res, 200, {
        recipe: null,
        pageTitle: titleM ? decodeEntities(titleM[1]).trim().slice(0, 300) : '',
        pageImage: ogImg ? ogImg[1] : '',
        pageText: stripHtml(html).slice(0, 30000)
      });
    }

    /* ---- crawl af et site man selv har adgang til (fx et abonnement) ----
     * Brugeren leverer sin egen session-cookie (fra DevTools eller en indsat
     * cURL-kommando); serveren henter siderne med den og bruger den almindelige
     * opskrift-parser. Cookien gemmes ALDRIG - den sendes med pr. kald. */
    if (p === '/api/site/discover' && req.method === 'POST') {
      let target;
      try { target = new URL(String(body.url || '')); } catch (e) { return err(res, 400, 'Ugyldig URL'); }
      if (target.protocol !== 'https:' && target.protocol !== 'http:') return err(res, 400, 'Kun http/https');
      const headers = crawlHeaders(body);
      const tilladPrivat = !!user.is_admin;
      const hentSide = (adr, ms) => netvagt.vagtFetch(adr, { headers, timeoutMs: ms, maksBytes: 8e6, klip: true, tilladPrivat });
      const mode = body.mode === 'sitemap' ? 'sitemap' : 'links';
      const pattern = String(body.pattern || '').toLowerCase();
      try {
        let urls = [];
        let robotsAdvarsel = '';
        try {
          const rob = await hentSide(target.origin + '/robots.txt', 8000);
          if (rob.ok) {
            const txt = (await rob.text()).slice(0, 20000);
            /* meget simpelt tjek: er stien eksplicit disallowed for alle? */
            const alle = txt.split(/user-agent:/i).find(s => /^\s*\*/.test(s)) || '';
            const dis = [...alle.matchAll(/disallow:\s*(\S+)/gi)].map(m => m[1]).filter(x => x !== '/');
            if (dis.some(d => target.pathname.startsWith(d))) {
              robotsAdvarsel = 'Sitets robots.txt fraråder automatisk hentning af denne sti.';
            }
          }
        } catch (e) {}

        if (mode === 'sitemap') {
          const seen = new Set();
          /* Loftet skal mindst svare til de 5000, svaret kan indeholde. Var det
           * lavere, kunne et site med mange andre sider (arla.dk har ~2300 i
           * seks andre sitemaps) bruge budgettet op, FOER opskrifterne blev
           * naaet - og man ville faa nul opskrifter uden nogen fejlbesked. */
          const grab = async (u, dybde) => {
            if (dybde > 3 || seen.has(u) || seen.size > 60 || urls.length > 20000) return;
            seen.add(u);
            const r = await hentSide(u, 20000);
            if (!r.ok) return;
            const txt = (await r.text()).slice(0, 8e6);
            /* Er dokumentet et <sitemapindex>, peger hver <loc> paa et UNDER-sitemap;
             * i et <urlset> peger de paa sider. Det kan ikke afgoeres paa filnavnet:
             * arla.dk's index peger paa "sitemap.xml?type=…Recipe…", der hverken
             * ender paa .xml (blev ikke fulgt) eller slap gennem fil-filteret
             * nedenfor (.xml? blev opfattet som en fil) - resultatet var nul sider. */
            const erIndeks = /<sitemapindex[\s>]/i.test(txt);
            for (const m of txt.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)) {
              const l = m[1].replace(/&amp;/g, '&');
              let sti = '';
              try { sti = new URL(l).pathname; } catch (e) {}
              if (erIndeks || /\.xml(\.gz)?$/i.test(sti)) await grab(l, dybde + 1);
              else urls.push(l);
            }
          };
          for (const s of ['/sitemap.xml', '/sitemap_index.xml', '/sitemap.index.xml', '/wp-sitemap.xml']) {
            try { await grab(target.origin + s, 0); } catch (e) {}
            if (urls.length) break;
          }
          if (!urls.length) {
            try {
              const rob = await hentSide(target.origin + '/robots.txt', 8000);
              if (rob.ok) {
                for (const m of (await rob.text()).matchAll(/Sitemap:\s*(\S+)/gi)) await grab(m[1], 0);
              }
            } catch (e) {}
          }
          if (!urls.length) return err(res, 404, 'Fandt intet sitemap på ' + target.origin + ' – prøv "links på siden" i stedet');
        } else {
          const r = await hentSide(target.href, 20000);
          if (!r.ok) return err(res, 502, 'Siden svarede ' + r.status + (r.status === 401 || r.status === 403 ? ' – virker din cookie?' : ''));
          const html = (await r.text()).slice(0, 8e6);
          if (looksLikeLogin(html)) return err(res, 401, 'Fik en login-side retur – cookien er udløbet eller mangler');
          for (const m of html.matchAll(/<a[^>]+href\s*=\s*["']([^"'#]+)["']/gi)) {
            try {
              const u = new URL(m[1], target.href);
              if (u.origin === target.origin) urls.push(u.href.split('#')[0]);
            } catch (e) {}
          }
        }
        /* Fil-filteret skal kun se paa STIEN. Testes hele URL'en, ryger sider
         * med fx "?ref=noget.jpg" ogsaa ud. */
        const erFil = u => {
          let sti = u;
          try { sti = new URL(u).pathname; } catch (e) {}
          return /\.(jpg|jpeg|png|gif|webp|svg|pdf|css|js|xml|zip|mp4)$/i.test(sti);
        };
        urls = [...new Set(urls)]
          .filter(u => !erFil(u))
          .filter(u => !pattern || u.toLowerCase().includes(pattern));
        /* 5000 = samme loft som crawl/start, saa store sites (madbanditten har
         * 3169 sider) kan tages i én omgang i stedet for kun de foerste 1000 */
        return send(res, 200, { urls: urls.slice(0, 5000), total: urls.length, robotsAdvarsel });
      } catch (e) {
        if (e.kode) { netFejlLog('crawl', e); return err(res, 502, NET_FEJL_SIDE); }
        return err(res, 502, 'Kunne ikke hente: ' + e.message);
      }
    }

    /* ---- baggrundsjob: hent mange sider uden at browseren skal vaere aaben ---- */
    if (p === '/api/site/crawl/status' && req.method === 'GET') {
      return send(res, 200, crawlStatus());
    }
    if (p === '/api/site/crawl/stop' && req.method === 'POST') {
      crawlJob.stop = true;
      return send(res, 200, crawlStatus());
    }
    /* Kvittér for en fejlbesked, saa banneret kan forsvinde igen. Fejlen bor i
     * hukommelsen ved siden af jobbet - uden det her ville den blive vist,
     * indtil serveren blev genstartet. */
    if (p === '/api/site/crawl/clear' && req.method === 'POST') {
      if (!crawlJob.running) { crawlJob.error = ''; crawlJob.site = ''; crawlJob.total = 0; crawlJob.done = 0; }
      return send(res, 200, crawlStatus());
    }
    if (p === '/api/site/crawl/start' && req.method === 'POST') {
      if (crawlJob.running) return err(res, 409, 'Der kører allerede en import – vent til den er færdig');
      const urls = (Array.isArray(body.urls) ? body.urls : [])
        .map(String).filter(u => /^https?:\/\//i.test(u)).slice(0, 5000);
      if (!urls.length) return err(res, 400, 'Ingen adresser at hente');
      Object.assign(crawlJob, {
        running: true, stop: false, startedAt: nowIso(),
        site: (() => { try { return new URL(urls[0]).hostname; } catch (e) { return ''; } })(),
        total: urls.length, done: 0, imported: 0, skipped: 0, failed: 0,
        current: '', error: '', urls,
        cookie: String(body.cookie || ''), userAgent: String(body.userAgent || ''),
        tilladPrivat: !!user.is_admin,
        useAi: !!body.useAi && (setting('ai_provider', 'claude') === 'openai'
          ? !!setting('ai_url', '') : !!setting('ai_key', ''))
      });
      console.log(`[crawl] starter ${urls.length} sider fra ${crawlJob.site}`);
      runCrawlJob().catch(e => {
        console.error('[fejl] crawl', e.message);
        crawlJob.error = e.message;
        crawlJob.running = false;
        crawlJob.cookie = '';
      });
      return send(res, 200, crawlStatus());
    }

    if (p === '/api/site/fetch' && req.method === 'POST') {
      let target;
      try { target = new URL(String(body.url || '')); } catch (e) { return err(res, 400, 'Ugyldig URL'); }
      if (target.protocol !== 'https:' && target.protocol !== 'http:') return err(res, 400, 'Kun http/https');
      try {
        const r = await netvagt.vagtFetch(target.href, {
          headers: crawlHeaders(body), timeoutMs: 25000, maksBytes: 8e6, tilladPrivat: !!user.is_admin
        });
        if (!r.ok) return err(res, 502, 'Siden svarede ' + r.status);
        const html = await r.text();
        if (looksLikeLogin(html)) return err(res, 401, 'Fik en login-side retur – cookien virker ikke længere');
        const recipe = extractRecipe(html, target.href);
        if (recipe) return send(res, 200, { recipe });
        const titleM = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
        const ogImg = html.match(/<meta[^>]+property\s*=\s*["']og:image["'][^>]+content\s*=\s*["']([^"']+)["']/i) ||
                      html.match(/<meta[^>]+content\s*=\s*["']([^"']+)["'][^>]+property\s*=\s*["']og:image["']/i);
        return send(res, 200, {
          recipe: null,
          pageTitle: titleM ? decodeEntities(titleM[1]).trim().slice(0, 300) : '',
          pageImage: ogImg ? ogImg[1] : '',
          pageText: stripHtml(html).slice(0, 30000)
        });
      } catch (e) {
        if (e.kode) { netFejlLog('crawl', e); return err(res, 502, NET_FEJL_SIDE); }
        return err(res, 502, 'Kunne ikke hente: ' + e.message);
      }
    }

    /* ---- billed-proxy (til at gemme opskrift-billeder lokalt som dataURL) ---- */
    if (p === '/api/fetch-image' && req.method === 'GET') {
      let target;
      try { target = new URL(String(u.searchParams.get('url') || '')); } catch (e) { return err(res, 400, 'Ugyldig URL'); }
      if (target.protocol !== 'https:' && target.protocol !== 'http:') return err(res, 400, 'Kun http/https-links');
      try {
        const r = await netvagt.vagtFetch(target.href, { headers: FETCH_HEADERS, timeoutMs: 20000, maksBytes: 10e6, tilladPrivat: !!user.is_admin });
        if (!r.ok) return err(res, 502, 'Billedet svarede ' + r.status);
        const type = r.headers.get('content-type') || '';
        if (!type.startsWith('image/')) return err(res, 415, 'Ikke et billede (' + type + ')');
        const buf = Buffer.from(await r.arrayBuffer());
        res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
        return res.end(buf);
      } catch (e) {
        if (e.kode) { netFejlLog('billede', e); return err(res, 502, 'Kunne ikke hente billedet'); }
        return err(res, 502, 'Kunne ikke hente billedet: ' + e.message);
      }
    }

    /* ---- tilbud (v44) ---- */
    if (p === '/api/tilbud/butikker' && req.method === 'GET') {
      try { return send(res, 200, { butikker: await tjekButikker() }); }
      catch (e) { return err(res, e.status || 502, e.message); }
    }
    if (p === '/api/tilbud/postnr' && req.method === 'GET') {
      try { return send(res, 200, await postnrOpslag(u.searchParams.get('nr'))); }
      catch (e) { return err(res, e.status || 502, e.message); }
    }
    /* v49: tilbud pr. vare paa indkoebslisten (chippen og butiksfilteret) */
    if (p === '/api/tilbud/varer' && req.method === 'POST') {
      const varer = (Array.isArray(body.varer) ? body.varer : []).slice(0, 500)
        .filter(v => v && typeof v.id === 'string' && typeof v.text === 'string')
        .map(v => ({ id: v.id.slice(0, 64), text: v.text.slice(0, 200) }));
      if (!tilbudOpsaetning().butikker.length) return send(res, 200, { tilbud: {}, butikker: [] });
      try {
        return send(res, 200, {
          tilbud: require('./mcp.js').tilbudForVarer(varer, await tilbudAlle()),
          butikker: tilbudOpsaetning().butikker.map(b => b.navn)
        });
      } catch (e) { return err(res, e.status || 502, e.message); }
    }
    if (p === '/api/tilbud/soeg' && req.method === 'GET') {
      try { return send(res, 200, { tilbud: await tilbudSoeg(u.searchParams.get('q') || '') }); }
      catch (e) { return err(res, e.status || 502, e.message); }
    }

    /* ---- AI-assistentens samtaler (v45) - pr. bruger ---- */
    if (p === '/api/ai/samtaler' && req.method === 'GET') {
      return send(res, 200, { samtaler: q.samtaleListe.all(user.id) });
    }
    const samtaleM = /^\/api\/ai\/samtaler\/([0-9a-zA-Z-]{6,64})$/.exec(p);
    if (samtaleM && req.method === 'GET') {
      const r = q.samtaleHent.get(samtaleM[1], user.id);
      if (!r) return err(res, 404, 'Samtalen findes ikke');
      let beskeder = [];
      try { beskeder = JSON.parse(r.data); } catch (e) { beskeder = []; }
      return send(res, 200, { id: r.id, titel: r.titel, opdateret: r.opdateret, beskeder });
    }
    if (samtaleM && req.method === 'PUT') {
      const beskeder = (Array.isArray(body.beskeder) ? body.beskeder : [])
        .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
        .slice(-200).map(m => {
          const o = { role: m.role, content: String(m.content).slice(0, 60000) };
          if (Array.isArray(m.tools) && m.tools.length) o.tools = m.tools.slice(0, 30).map(t => ({
            name: String(t && t.name || '').slice(0, 60), input: t && typeof t.input === 'object' ? t.input : {}, error: !!(t && t.error) }));
          if (m.fejl) o.fejl = true;
          return o;
        });
      if (!beskeder.length) return err(res, 400, 'Tom samtale');
      const data = JSON.stringify(beskeder);
      if (data.length > 1000000) return err(res, 413, 'Samtalen er for lang – start en ny');
      const foerste = beskeder.find(m => m.role === 'user');
      const titel = String(body.titel || (foerste && foerste.content) || 'Samtale').replace(/\s+/g, ' ').trim().slice(0, 120);
      const stamp = nowIso();
      const info = q.samtaleGem.run(samtaleM[1], user.id, titel, data, stamp);
      if (!info.changes) return err(res, 404, 'Samtalen findes ikke');   // en anden brugers id
      q.samtaleRyd.run(user.id, user.id);
      return send(res, 200, { ok: true, opdateret: stamp });
    }
    if (samtaleM && req.method === 'DELETE') {
      q.samtaleSlet.run(samtaleM[1], user.id);
      return send(res, 200, { ok: true });
    }

    /* ---- AI-assistenten (panelet) - med adgang til biblioteket ---- */
    if (p === '/api/ai/assistent' && req.method === 'POST') {
      try {
        return send(res, 200, await aiAssistent(body));
      } catch (e) {
        return err(res, e.status || 502, e.message);
      }
    }

    /* ---- AI-proxy ---- */
    if (p === '/api/ai' && req.method === 'POST') {
      try {
        const out = await aiMessage(body);
        return send(res, 200, out);
      } catch (e) {
        return err(res, e.status || 502, e.message);
      }
    }

    /* ---- Home Assistant: skub aabne indkoebsvarer til en todo-liste ----
     * Token'et bor kun paa serveren (settings ha_token). En vare ad gangen via
     * todo.add_item - HA har ingen bulk-service. */
    if (p === '/api/ha/push-shopping' && req.method === 'POST') {
      const haUrl = setting('ha_url', '').replace(/\/+$/, '');
      const haToken = setting('ha_token', '');
      const haEntity = setting('ha_entity', '');
      if (!haUrl || !haToken || !haEntity) return err(res, 400, 'Home Assistant er ikke sat op – udfyld URL, token og todo-enhed under Indstillinger');
      const items = q.itemsByKind.all('shopItem').map(r => JSON.parse(r.data)).filter(i => !i.done);
      if (!items.length) return err(res, 400, 'Indkøbslisten er tom');
      let ok = 0, failed = 0, lastErr = '';
      for (const it of items.slice(0, 200)) {
        try {
          const r = await netvagt.vagtFetch(haUrl + '/api/services/todo/add_item', {
            method: 'POST',
            headers: { 'Authorization': 'Bearer ' + haToken, 'Content-Type': 'application/json' },
            body: JSON.stringify({ entity_id: haEntity, item: String(it.text || '').slice(0, 250) }),
            timeoutMs: 10000, maksBytes: 1e6, tilladPrivat: adminSatte('ha_url')
          });
          if (r.ok) ok++; else { failed++; lastErr = 'HA svarede ' + r.status; }
        } catch (e) { failed++; netFejlLog('ha', e); lastErr = 'Home Assistant kunne ikke nås'; }
        if (failed >= 3 && ok === 0) break; // giv op hurtigt hvis intet virker
      }
      if (!ok) return err(res, 502, 'Kunne ikke sende til Home Assistant: ' + lastErr);
      return send(res, 200, { pushed: ok, failed });
    }

    /* ---- Todoist ----
     * Token'et bor kun paa serveren (settings todoist_token).
     * Bruger den UNIFIED API v1 (api.todoist.com/api/v1) - det gamle
     * /rest/v2 blev pensioneret i 2026 og svarer nu 410 Gone.
     * GET /projects (pagineret: {results, next_cursor}) og POST /tasks. */
    if (p.startsWith('/api/todoist/')) {
      const tdToken = setting('todoist_token', '');
      if (!tdToken) return err(res, 400, 'Todoist er ikke sat op – indsæt dit API-token under Indstillinger');
      const td = async (path2, opts) => {
        /* NB: headers saettes EFTER merge. Object.assign er "shallow", saa et
         * opts.headers (fx Content-Type paa POST) ville ellers erstatte hele
         * headers-objektet og fjerne Authorization - GET virkede, POST gav 401. */
        const o = Object.assign({ signal: AbortSignal.timeout(15000) }, opts || {});
        o.headers = Object.assign({ 'Authorization': 'Bearer ' + tdToken },
          (opts && opts.headers) || {});
        const r = await fetch('https://api.todoist.com/api/v1' + path2, o);
        if (r.status === 401 || r.status === 403) { const e = new Error('Todoist afviste tokenet – tjek at det er kopieret rigtigt'); e.status = 401; throw e; }
        if (r.status === 429) { const e = new Error('Todoist beder om at vente lidt (for mange kald)'); e.status = 429; throw e; }
        if (!r.ok) { const e = new Error('Todoist svarede ' + r.status); e.status = 502; throw e; }
        return r.status === 204 ? null : r.json();
      };

      /* projektliste, saa brugeren kan vaelge hvor varerne skal lande */
      if (p === '/api/todoist/projects' && req.method === 'GET') {
        try {
          const projects = [];
          let cursor = '';
          /* v1 er pagineret; hent maks 5 sider (=250 projekter) */
          for (let page = 0; page < 5; page++) {
            const r = await td('/projects?limit=50' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
            const rows = Array.isArray(r) ? r : (r && Array.isArray(r.results) ? r.results : []);
            for (const x of rows) {
              projects.push({ id: String(x.id), name: x.name, isInbox: !!(x.is_inbox_project || x.inbox_project) });
            }
            cursor = (r && r.next_cursor) || '';
            if (!cursor) break;
          }
          return send(res, 200, { projects });
        } catch (e) { return err(res, e.status || 502, e.message); }
      }

      if (p === '/api/todoist/push-shopping' && req.method === 'POST') {
        const items = q.itemsByKind.all('shopItem').map(r => JSON.parse(r.data)).filter(i => !i.done);
        if (!items.length) return err(res, 400, 'Indkøbslisten er tom');
        const projectId = setting('todoist_project', '');
        let ok = 0, failed = 0, lastErr = '', lastStatus = 502;
        for (const it of items.slice(0, 200)) {
          const task = { content: String(it.text || '').slice(0, 500) };
          if (projectId) task.project_id = projectId;
          /* butiksafdeling/opskrift som beskrivelse - godt naar man staar i butikken */
          const note = [it.section, it.group].filter(Boolean).join(' · ');
          if (note) task.description = note.slice(0, 500);
          try {
            await td('/tasks', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'X-Request-Id': crypto.randomUUID() },
              body: JSON.stringify(task)
            });
            ok++;
          } catch (e) {
            failed++;
            lastErr = e.message;
            lastStatus = e.status || 502;
            if (e.status === 401 || e.status === 429) break; // ugyldigt token / rate limit - stop straks
          }
          if (failed >= 3 && ok === 0) break;
        }
        if (!ok) return err(res, lastStatus === 401 ? 401 : 502, 'Kunne ikke sende til Todoist: ' + lastErr);
        return send(res, 200, { pushed: ok, failed });
      }
    }

    /* ---- doda (v46) ----
     * Samme knap som Todoist: hver aaben vare bliver en opgave i doda via
     * POST /api/v1/capture, som en noegle med det smalleste scope (`capture`)
     * maa. Teksten er dodas fangstsprog: `vare @"Projekt" #kontekst >next`,
     * og afdeling/opskrift paa linjen under bliver opgavens note. Samme
     * moenster som qlk's doda-bro (qlk/app/doda.js). */
    if (p.startsWith('/api/doda/')) {
      const base = dodaBase(setting('doda_url', ''));
      const key = setting('doda_key', '');
      if (!base || !key) return err(res, 400, 'doda er ikke sat op – angiv adresse og nøgle under Indstillinger');

      if (p === '/api/doda/test' && req.method === 'POST') {
        const r = await dodaKald(base, key, 'GET', '/api/v1/state');
        /* En capture-noegle maa ikke laese - men den kan oprette, og det er alt, vi skal. */
        if (r.ok || r.kode === 'wrong_scope') return send(res, 200, { ok: true, kanLaese: r.ok });
        return err(res, r.kode === 'bad_key' ? 401 : 502, r.besked);
      }
      if (p === '/api/doda/projects' && req.method === 'GET') {
        const r = await dodaKald(base, key, 'GET', '/api/v1/projects');
        if (r.kode === 'wrong_scope') return err(res, 403, 'Nøglen må kun oprette opgaver – skriv projektets navn i stedet');
        if (!r.ok) return err(res, r.kode === 'bad_key' ? 401 : 502, r.besked);
        const liste = (r.data.projects || []).filter(x => x && x.name && !x.deleted_at && x.status !== 'done' && x.status !== 'dropped')
          .map(x => String(x.name)).sort((a, b) => a.localeCompare(b, 'da'));
        return send(res, 200, { projects: [...new Set(liste)] });
      }
      if (p === '/api/doda/push-shopping' && req.method === 'POST') {
        const items = q.itemsByKind.all('shopItem').map(r => JSON.parse(r.data)).filter(i => !i.done);
        if (!items.length) return err(res, 400, 'Indkøbslisten er tom');
        const projekt = String(setting('doda_project', '') || 'Indkøb').replace(/"/g, '').trim();
        const kontekster = String(setting('doda_context', '')).split(/[\s,]+/)
          .map(k => k.replace(/^[#@]+/, '').replace(/[^\p{L}\p{N}_-]/gu, '')).filter(Boolean).slice(0, 5);
        let ok = 0, failed = 0, sidst = null;
        for (const it of items.slice(0, 200)) {
          const afd = body.afdelinger && typeof body.afdelinger === 'object' ? String(body.afdelinger[it.id] || '').slice(0, 60) : '';
          const r = await dodaKald(base, key, 'POST', '/api/v1/capture',
            { text: dodaOpgaveTekst(Object.assign({}, it, { section: it.section || afd }), projekt, kontekster), createNew: true });
          if (r.ok) ok++;
          else {
            failed++;
            sidst = r;
            if (r.kode === 'bad_key' || r.kode === 'wrong_scope' || r.kode === 'unreachable') break;
          }
          if (failed >= 3 && ok === 0) break;
        }
        if (!ok) return err(res, sidst && sidst.kode === 'bad_key' ? 401 : 502, 'Kunne ikke sende til doda: ' + (sidst ? sidst.besked : 'ukendt fejl'));
        return send(res, 200, { pushed: ok, failed });
      }
      return err(res, 404, 'Ukendt doda-kald');
    }

    /* ---- Cellarius (vinforslag) ----
     * Kaelderen svarer med de flasker, den har - Kokkeri sender kun retten.
     * `recipeId` slaar opskriften op her paa serveren; `text` er fri tekst
     * (madplanen, eller en ret uden opskrift). */
    if (p.startsWith('/api/cellarius/')) {
      const forb = await cellariusForbindelse();
      if (!forb.ok) return err(res, forb.kode === 'not_set' ? 400 : forb.kode === 'bad_key' ? 401 : 502, forb.besked);
      const { base, key } = forb;
      const konto = { konto: forb.konto };

      if (p === '/api/cellarius/test' && req.method === 'POST') {
        const r = await cellariusKald(base, key, 'POST', '/accounts/' + encodeURIComponent(konto.konto) + '/pairings', { recipe: 'oksemørbrad', limit: 1 });
        if (r.ok) return send(res, 200, { ok: true, konto: konto.konto, mode: 'cellarius' });
        if (r.kode !== 'not_allowed') return err(res, r.kode === 'bad_key' ? 401 : 502, r.besked);
        /* madparringen er lukket for noeglen - kan den saa laese flaskerne? */
        const b = await cellariusKald(base, key, 'GET', '/accounts/' + encodeURIComponent(konto.konto) + '/bottles');
        if (!b.ok) return err(res, b.kode === 'bad_key' ? 401 : 502, b.besked);
        return send(res, 200, { ok: true, konto: konto.konto, mode: 'ai' });
      }
      /* Kaelderens vine til vinfeltet paa madplanen (v57) - samme liste som AI-reserven. */
      if (p === '/api/cellarius/kaelder' && req.method === 'GET') {
        const k = await cellariusKaelder(base, key, konto.konto);
        if (!k.ok) return err(res, k.kode === 'bad_key' ? 401 : 502, k.besked);
        return send(res, 200, { wines: k.vine.map(v => ({
          producer: v.producer, name: v.name, vintage: v.vintage, colour: v.colour,
          region: v.region, country: v.country, bottles: v.bottles, places: v.places,
          window: v.vindue ? v.vindue.kode : null
        })) });
      }
      if (p === '/api/cellarius/pairings' && req.method === 'POST') {
        let tekst = String(body.text || '').trim().slice(0, 500);
        if (body.recipeId) {
          const row = q.recipeById.get(String(body.recipeId));
          const rec = row ? JSON.parse(row.data) : null;
          if (!rec) return err(res, 404, 'Opskriften findes ikke');
          tekst = cellariusRetTekst(rec);
        }
        if (!tekst) return err(res, 400, 'Skriv hvad I skal spise');
        const limit = Math.min(Math.max(parseInt(body.limit, 10) || 4, 1), 10);
        let r = await cellariusKald(base, key, 'POST', '/accounts/' + encodeURIComponent(konto.konto) + '/pairings', { recipe: tekst, limit });
        let kilde = 'cellarius';
        if (r.kode === 'not_allowed') { r = await cellariusAiForslag(base, key, konto.konto, tekst, limit); kilde = 'ai'; }
        if (!r.ok) return err(res, r.kode === 'bad_key' ? 401 : 502, r.besked);
        const d = r.data;
        return send(res, 200, {
          sent: tekst, source: kilde, empty: !!d.tom,
          foods: Array.isArray(d.foods) ? d.foods.map(String).slice(0, 20) : [],
          suggestions: (Array.isArray(d.suggestions) ? d.suggestions : []).slice(0, 10).map(x => ({
            id: x.id || x.wine_id || null,
            producer: String(x.producer || ''), name: String(x.name || ''),
            vintage: x.vintage == null ? null : x.vintage,
            colour: String(x.colour || x.color || ''),
            bottles: +x.bottles || 0,
            places: Array.isArray(x.places) ? x.places.map(String).slice(0, 4) : [],
            reasons: Array.isArray(x.reasons) ? x.reasons.map(String).slice(0, 6) : [],
            why: x.why ? String(x.why) : ''
          })),
          cellarUrl: base
        });
      }
      return err(res, 404, 'Ukendt Cellarius-kald');
    }

    /* ---- huti (v55): fryser, koeleskab og spisekammer ----
     * Faste fejlkoder udadtil (app/huti.js): bad_key -> 400, failed -> 424 (ikke 502:
     * et 5xx ligner »Kokkeri er nede«), not_set -> 409, read_only -> 403. */
    if (p.startsWith('/api/huti/')) {
      const hutiFejl = r => send(res, { bad_url: 400, need_key: 400, bad_key: 400, not_set: 409, read_only: 403, refused: 409 }[r.kode] || 424,
        { error: r.besked, kode: r.kode });
      /* Forbindelsen er FAELLES for alle Kokkeri-konti, og registreringen er aaben som
       * standard (sikkerhedsreviewet 14/10-2026): forbind/test/afbryd kraever admin.
       * Laesning (beholdning, forslag, maerker, linjer) er faelles Kokkeri-data som
       * opskrifterne - login er nok. »Tag ud« er begraenset i huti.js (kun madvarer). */
      if ((p === '/api/huti/forbind' || p === '/api/huti/test' || p === '/api/huti/afbryd') && !user.is_admin) {
        return send(res, 403, { error: 'Kun en administrator kan forbinde, teste eller afbryde huti', kode: 'admin_only' });
      }
      if (p === '/api/huti/forbind' && req.method === 'POST') {
        /* Admin -> en intern adresse (huti paa samme LAN-server) er tilladt. */
        const r = await hutiForb.forbind({ url: body.url, key: body.key, tilladPrivat: true });
        if (!r.ok) return hutiFejl(r);
        console.log(`[huti] ${user.username} forbandt Kokkeri til huti (${r.total} madvarer${r.canWrite ? ', kan tage ud' : ''})`);
        return send(res, 200, Object.assign({ ok: true, total: r.total, eatSoon: r.eatSoon, canWrite: r.canWrite }, { settings: appSettingsJson() }));
      }
      if (p === '/api/huti/test' && req.method === 'POST') {
        const r = await hutiForb.test();
        if (!r.ok) return hutiFejl(r);
        return send(res, 200, { ok: true, total: r.total, eatSoon: r.eatSoon, canWrite: r.canWrite, settings: appSettingsJson() });
      }
      if (p === '/api/huti/afbryd' && req.method === 'POST') {
        hutiForb.afbryd();
        console.log(`[huti] ${user.username} afbrød forbindelsen til huti`);
        return send(res, 200, { ok: true, settings: appSettingsJson() });
      }
      /* »Hent fra huti« paa indkoebslisten: hutis AABNE poster, renset. Kun laesning - Kokkeri
       * skriver intet tilbage (forbindelsen gaar én vej). Login er nok, som de andre laesekald;
       * fladen lægger de valgte poster paa Kokkeris liste med sine egne saveBulk-kald. */
      if (p === '/api/huti/indkoeb' && req.method === 'POST') {
        const r = await hutiForb.indkoeb();
        if (!r.ok) return hutiFejl(r);
        return send(res, 200, { items: r.items, total: r.total });
      }
      /* Herfra skal forbindelsen findes. Beholdningen er cachet i 3 min (frisk: true springer den over). */
      const b = await hutiForb.beholdning({ frisk: !!body.frisk });
      if (!b.ok) return hutiFejl(b);
      if (p === '/api/huti/beholdning' && req.method === 'POST') {
        return send(res, 200, { items: b.items, total: b.total, eatSoon: b.eatSoon, at: b.at });
      }
      /* Forslag til madplanen: what_can_i_cook-matcheren paa hutis ord, spis snart foerst. */
      if (p === '/api/huti/forslag' && req.method === 'POST') {
        const kat = Array.isArray(body.categories) ? body.categories.map(x => String(x || '').slice(0, 80)).slice(0, 100) : null;
        const f = mcpModul.hutiForslag(alleOpskrifter(), b.items, { kunFrokost: body.meal === 'lunch', kategorier: kat, limit: Math.min(60, +body.limit || 30) });
        return send(res, 200, {
          total: b.total, eatSoon: b.eatSoon, at: b.at,
          words: f.ord.map(o => ({ word: o.ord, soon: o.soon, n: o.varer.length })),
          recipes: f.retter.map(x => ({ id: x.r.id, title: x.r.title || '', category: x.r.category || '', rating: x.r.rating || 0,
            matched: x.n, soon: x.snart, from: x.ramt.flatMap(o => o.varer).map(v => v.id) })),
          items: b.items
        });
      }
      /* »fra huti: …« paa madplanens retter: hvilke varer bruger hver ret? */
      if (p === '/api/huti/opskrifter' && req.method === 'POST') {
        const ids = (Array.isArray(body.ids) ? body.ids : []).map(String).filter(x => /^[0-9a-zA-Z-]{6,64}$/.test(x)).slice(0, 100);
        const matches = {};
        for (const id of ids) {
          const r = hentOpskrift(id);
          if (r) matches[id] = mcpModul.hutiVarerTil(r, b.items).map(v => v.id);
        }
        return send(res, 200, { matches, items: b.items });
      }
      /* Indkoebslisten: har huti det, linjen beder om? (strengere end opskrift-matcheren) */
      if (p === '/api/huti/linjer' && req.method === 'POST') {
        const linjer = (Array.isArray(body.lines) ? body.lines : []).map(x => String(x || '').slice(0, 300)).slice(0, 400);
        return send(res, 200, { matches: linjer.map(l => mcpModul.hutiVarerTilLinje(l, b.items).map(v => v.id)), items: b.items });
      }
      /* »Tag ud i huti« - kun efter brugerens klik, kun med en skrivenoegle. */
      if (p === '/api/huti/tag-ud' && req.method === 'POST') {
        const r = await hutiForb.tagUd(body.stockId, body.amount);
        if (!r.ok) return hutiFejl(r);
        console.log(`[huti] ${user.username} tog vare #${+body.stockId} ud i huti`);
        return send(res, 200, r);
      }
      return err(res, 404, 'Ukendt huti-kald');
    }

    /* ---- adgangsnoegler og forbundne apps (MCP) ----
     * Ligger under /api/ og bruger derfor cookie-login. En connector kan
     * ALDRIG administrere sig selv: bearer-tokens godkendes kun paa /mcp. */
    if (p === '/api/access' && req.method === 'GET') {
      return send(res, 200, {
        tokens: q.ownTokens.all(user.id),
        connections: q.connectedClients.all(),
        mcpUrl: oauth.base(req) + '/mcp'
      });
    }
    if (p === '/api/access/token' && req.method === 'POST') {
      const label = String(body.label || '').trim().slice(0, 60) || 'Uden navn';
      const scope = body.scope === 'read' ? 'read' : 'full';
      const t = opretToken({ userId: user.id, label, scope });
      console.log(`[access] ${user.username} oprettede nøglen "${label}" (${scope})`);
      /* Klarteksten vises ÉN gang - kun hashen er gemt. */
      return send(res, 200, { id: t.id, token: t.raw, label, scope });
    }
    if (p === '/api/access/token/revoke' && req.method === 'POST') {
      q.deleteToken.run(String(body.id || ''), user.id);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/access/connection/revoke' && req.method === 'POST') {
      const cid = String(body.clientId || '');
      /* Tilbagekaldelse skal ramme BAADE access- og refresh-tokens. */
      const n = q.deleteTokensForClient.run(cid).changes || 0;
      q.revokeRefreshForClient.run(nowSec(), cid);
      q.deleteClient.run(cid);
      console.log(`[access] ${user.username} fjernede forbindelsen ${cid} (${n} tokens)`);
      return send(res, 200, { ok: true });
    }

    /* ---- backup / restore ---- */
    if (p === '/api/backup' && req.method === 'GET') {
      /* Backuppen indeholder ALT - ogsaa billederne. Den skrives i bidder;
       * bygget som én streng ville den vaere en halv gigabyte i heapen.
       * Raekkerne hentes én ad gangen (.iterate), og der ventes paa 'drain',
       * saa hverken raekke-arrayet eller socketens buffer holder det hele.
       * Ventetiden betyder, at andre kald kan skrive imens - derfor laeses
       * fra en SEPARAT forbindelse i én transaktion: WAL giver den et fast
       * snapshot, saa en samtidig gendannelse ikke kan dukke op halvt i filen,
       * og hovedforbindelsens BEGIN/COMMIT roeres ikke. */
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Disposition': `attachment; filename="kokkeri-backup-${new Date().toISOString().slice(0, 10)}.json"`
      });
      const snap = new DatabaseSync(DB_PATH, { readOnly: true });
      try {
        snap.exec('BEGIN');
        const stmt = snap.prepare('SELECT data FROM items WHERE deleted = 0');
        /* .iterate() kom i Node 22.13/23.4. Startsnorens fallback koerer
         * --experimental-sqlite paa aeldre Node (22.5-22.12), hvor den mangler -
         * dér hentes raekkerne samlet som foer. */
        const rows = typeof stmt.iterate === 'function' ? stmt.iterate() : stmt.all();
        const skriv = t => res.write(t) ? null : new Promise(ok => {
          const faerdig = () => { res.off('drain', faerdig); res.off('close', faerdig); ok(); };
          res.on('drain', faerdig); res.on('close', faerdig);
        });
        res.write('{"app":"kokkeri","exported":' + JSON.stringify(nowIso()) +
          ',"settings":' + JSON.stringify(appSettingsJson()) + ',"items":[');
        let bid = '', foerste = true;
        for (const row of rows) {
          bid += (foerste ? '' : ',') + row.data;
          foerste = false;
          if (bid.length > 262144) {
            const vent = skriv(bid);
            bid = '';
            if (vent) await vent;
            if (res.destroyed) return;    // klienten gik - resten er spildt arbejde
          }
        }
        res.write(bid + ']}');
        return res.end();
      } catch (e) {
        /* headeren er sendt - en fejlside kan ikke laengere naa frem */
        console.error('[backup] afbrudt:', e.message);
        return res.destroy();
      } finally {
        try { snap.close(); } catch (e) {}
      }
    }
    if (p === '/api/backup.db' && req.method === 'GET') {
      if (!user.is_admin) return err(res, 403, 'Kræver administrator-rettigheder');
      try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch (e) {}
      /* streames fra disk - fs.readFile ville laese hele databasen ind i RAM */
      let stat = null;
      try { stat = fs.statSync(DB_PATH); } catch (e) { return err(res, 500, 'Kunne ikke læse databasen'); }
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': stat.size,
        'Content-Disposition': `attachment; filename="kokkeri-${new Date().toISOString().slice(0, 10)}.db"`
      });
      const stream = fs.createReadStream(DB_PATH);
      stream.on('error', () => res.destroy());
      return stream.pipe(res);
    }
    /* ---- toem data (admin) ----
     * Bekraeftelsesordet tjekkes OGSAA her - ikke kun i browseren - saa et
     * fejlkald mod API'et ikke kan slette alt. Brugere og indstillinger
     * (kategorier, AI-noegle, logo) roeres ikke. */
    if (p === '/api/wipe' && req.method === 'POST') {
      if (!user.is_admin) return err(res, 403, 'Kræver administrator-rettigheder');
      if (String(body.confirm || '').trim().toUpperCase() !== 'KOKKERI') {
        return err(res, 400, 'Skriv KOKKERI for at bekræfte');
      }
      const kinds = (Array.isArray(body.kinds) ? body.kinds : []).filter(k => KINDS.has(k));
      if (!kinds.length) return err(res, 400, 'Vælg mindst én datatype');
      let n = 0;
      db.exec('BEGIN');
      try {
        /* billederne bor i deres egen kind - de skal med, naar opskrifterne ryddes */
        for (const k of kinds.includes('recipe') ? kinds.concat('recipeImage') : kinds) {
          n += q.deleteByKind.run(k).changes || 0;
        }
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      console.log(`[wipe] ${user.username} slettede ${n} elementer (${kinds.join(', ')})`);
      return send(res, 200, { deleted: n });
    }

    if (p === '/api/restore' && req.method === 'POST') {
      if (!user.is_admin) return err(res, 403, 'Kræver administrator-rettigheder');
      /* Gendannelse sker i portioner: en fuld backup er hundredvis af megabyte
       * (billederne), og ét POST ville baade sprænge grænsen i readBody og
       * ligge i heapen. Foerste kald kan saette replace/settings uden items. */
      const arr = Array.isArray(body.items) ? body.items : (body.begin ? [] : null);
      if (!arr) return err(res, 400, 'Forventede { items: [...] } fra en Kokkeri-backup');
      const stamp = nowIso();
      let n = 0;
      db.exec('BEGIN');
      try {
        if (body.replace) q.wipeItems.run();
        for (const raw of arr) {
          const it = sanitizeItem(raw);
          if (!it) continue;
          q.upsertItem.run(it.id, it.kind, it.json, stamp, it.deleted);
          n++;
        }
        if (body.settings && typeof body.settings === 'object') {
          if (body.settings.app) q.setSetting.run('app', JSON.stringify(body.settings.app).slice(0, SETTING_MAX.app));
          if (typeof body.settings.logo === 'string') q.setSetting.run('logo', body.settings.logo.slice(0, SETTING_MAX.logo));
        }
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      console.log(`[backup] ${user.username} gendannede ${n} elementer${body.replace ? ' (erstattede alt)' : ''}`);
      return send(res, 200, { restored: n });
    }

    /* ---- admin ---- */
    if (p.startsWith('/api/admin/')) {
      if (!user.is_admin) return err(res, 403, 'Kræver administrator-rettigheder');

      if (p === '/api/admin/users' && req.method === 'GET') {
        return send(res, 200, {
          users: q.allUsers.all().map(x => ({
            id: x.id, username: x.username, isAdmin: !!x.is_admin,
            created: x.created_at, passkeys: x.passkeys
          })),
          allowRegistration: setting('allow_registration', '1') === '1'
        });
      }
      if (p === '/api/admin/settings' && req.method === 'POST') {
        if (typeof body.allowRegistration === 'boolean') {
          q.setSetting.run('allow_registration', body.allowRegistration ? '1' : '0');
        }
        return send(res, 200, { allowRegistration: setting('allow_registration', '1') === '1' });
      }
      const m = p.match(/^\/api\/admin\/users\/(\d+)(?:\/(password|role))?$/);
      if (m) {
        const targetId = parseInt(m[1], 10);
        const target = q.userById.get(targetId);
        if (!target) return err(res, 404, 'Brugeren findes ikke');

        if (m[2] === 'password' && req.method === 'POST') {
          if (!validPassword(body.password)) return err(res, 400, 'Kodeordet skal være mindst 8 tegn');
          const salt = crypto.randomBytes(16).toString('hex');
          q.setPassword.run(salt, hashPassword(body.password, salt), targetId);
          q.deleteUserSessions.run(targetId);
          console.log(`[admin] ${user.username} satte nyt kodeord for ${target.username}`);
          return send(res, 200, { ok: true });
        }
        if (m[2] === 'role' && req.method === 'POST') {
          const makeAdmin = !!body.isAdmin;
          if (!makeAdmin && target.is_admin && q.adminCount.get().n <= 1) {
            return err(res, 400, 'Kan ikke fjerne den sidste administrator');
          }
          q.setAdmin.run(makeAdmin ? 1 : 0, targetId);
          console.log(`[admin] ${user.username} ${makeAdmin ? 'gav' : 'fjernede'} admin for ${target.username}`);
          return send(res, 200, { ok: true });
        }
        if (!m[2] && req.method === 'DELETE') {
          if (targetId === user.id) return err(res, 400, 'Du kan ikke slette dig selv');
          if (target.is_admin && q.adminCount.get().n <= 1) return err(res, 400, 'Kan ikke slette den sidste administrator');
          q.deleteUserSessions.run(targetId);
          q.deleteUserCreds.run(targetId);
          q.samtaleSletBruger.run(targetId);
          gendan.sletBruger(targetId);
          q.deleteUser.run(targetId);
          console.log(`[admin] ${user.username} slettede brugeren ${target.username}`);
          return send(res, 200, { ok: true });
        }
      }
    }

    return err(res, 404, 'Ukendt endpoint');
  } catch (e) {
    console.error('[fejl]', req.method, p, e.message);
    return err(res, 500, 'Serverfejl: ' + e.message);
  }
});

setInterval(() => {
  try { q.purgeSessions.run(nowIso()); } catch (e) {}
  /* Udloebne access-tokens, og klienter der registrerede sig uden nogensinde
   * at blive en forbindelse (man siger nej - klienten registrerer sig alligevel). */
  try { q.purgeTokens.run(nowSec()); } catch (e) {}
  try { q.purgeClients.run(nowSec() - 7 * 86400); } catch (e) {}
}, 6 * 3600e3).unref();

gendan.noedudgang(DATA_DIR, t => console.log(t));

server.listen(BIND_PORT, () => {
  console.log(`${APP_NAME}: Kokkeri lytter på port ${BIND_PORT} (data: ${DB_PATH})`);
});
