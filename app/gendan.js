'use strict';
/* Glemt kodeord (genoprettelseskoder) - uden mail.
 *
 * Kokkeri kender ingen mailadresser og har ingen mailserver, saa vejen ind igen er:
 *  1. Otte engangskoder, brugeren selv laver under Indstillinger > Konto (gemt som hash).
 *  2. En administrator saetter et nyt kodeord (fanen Brugere) - fandtes i forvejen.
 *  3. Noedudgangen: laeg filen glemt-kodeord.txt med brugernavnet ved siden af
 *     databasen og genstart. Serveren skriver én kode i loggen, som gaelder i en time.
 *     Den, der kan laegge en fil i datamappen, kan i forvejen aendre databasen -
 *     filen giver altsaa ingen ny magt.
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ANTAL = 8;
const TEGN = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // 32 tegn, uden I, O, 0 og 1
const NOED_FIL = 'glemt-kodeord.txt';
const NOED_MINUTTER = 60;

/* 12 tegn a 5 bit = 60 bit. 256 gaar op i 32, saa resten er ikke skaev. */
function nyKode() {
  const t = [...crypto.randomBytes(12)].map(b => TEGN[b % 32]).join('');
  return t.match(/.{4}/g).join('-');
}
/* Koden tastes af fra papir: smaa bogstaver, mellemrum og manglende streger er i orden. */
const normaliser = k => String(k || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const hashKode = k => crypto.createHash('sha256').update(normaliser(k)).digest('hex');

function opret(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS recovery_codes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    hash TEXT NOT NULL,          -- sha256, aldrig klartekst
    created_at TEXT NOT NULL,
    expires_at TEXT,             -- kun noedkoden fra loggen udloeber
    used_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_recovery_user ON recovery_codes(user_id);`);
  const ind = db.prepare('INSERT INTO recovery_codes (user_id, hash, created_at, expires_at) VALUES (?,?,?,?)');
  const slet = db.prepare('DELETE FROM recovery_codes WHERE user_id = ?');
  const sletNoed = db.prepare('DELETE FROM recovery_codes WHERE user_id = ? AND expires_at IS NOT NULL');
  const brug = db.prepare(`UPDATE recovery_codes SET used_at = ?
    WHERE user_id = ? AND hash = ? AND used_at IS NULL AND (expires_at IS NULL OR expires_at > ?)`);
  const antal = db.prepare('SELECT COUNT(*) AS n FROM recovery_codes WHERE user_id = ? AND used_at IS NULL AND expires_at IS NULL');
  const nu = () => new Date().toISOString();

  return {
    /* De gamle koder doer i samme aandedrag. */
    nyeKoder(userId) {
      const koder = Array.from({ length: ANTAL }, nyKode);
      const t = nu();
      db.exec('BEGIN');
      try {
        slet.run(userId);
        for (const k of koder) ind.run(userId, hashKode(k), t, null);
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      return koder;
    },
    /* Tjek og forbrug i ét UPDATE, saa en kode ikke kan gaa om. */
    brugKode(userId, kode) {
      const t = nu();
      return brug.run(t, userId, hashKode(kode), t).changes === 1;
    },
    tilbage: userId => antal.get(userId).n,
    sletBruger: userId => { slet.run(userId); },

    /* Kaldes ved opstart. Maa aldrig vaelte serveren, og skriver »advarsel«, ikke
     * »[fejl]« - panelets watcher taeller fejl-linjer. */
    noedudgang(dataDir, log) {
      const fil = path.join(dataDir, NOED_FIL);
      try {
        if (!fs.existsSync(fil)) return null;
        const navn = fs.readFileSync(fil, 'utf8').replace(/^\uFEFF/, '').trim();
        /* Filen skal vaek FOER koden laves: kan den ikke slettes, ville hver
         * genstart skrive en ny gyldig kode i loggen. */
        fs.unlinkSync(fil);
        let u = null;
        if (navn) u = db.prepare('SELECT id, username FROM users WHERE lower(username) = lower(?)').get(navn);
        else {
          const admins = db.prepare('SELECT id, username FROM users WHERE is_admin = 1').all();
          if (admins.length === 1) u = admins[0];
        }
        if (!u) {
          const alle = db.prepare('SELECT username FROM users ORDER BY id').all().map(x => x.username).join(', ');
          log(`[glemt kodeord] advarsel: ${navn ? 'brugeren i filen findes ikke' : 'filen er tom'}. ` +
            `Skriv ét brugernavn i ${NOED_FIL} og genstart. Brugere: ${alle || '(ingen)'}`);
          return null;
        }
        const kode = nyKode();
        sletNoed.run(u.id);
        ind.run(u.id, hashKode(kode), nu(), new Date(Date.now() + NOED_MINUTTER * 60e3).toISOString());
        log(`[glemt kodeord] Engangskode til ${u.username}: ${kode} (gælder i ${NOED_MINUTTER} minutter). ` +
          'Brug den under »Glemt kodeord?« på login-siden.');
        return kode;
      } catch (e) {
        log(`[glemt kodeord] advarsel: ${NOED_FIL} kunne ikke behandles: ${e.message}`);
        return null;
      }
    }
  };
}

module.exports = { opret, normaliser, NOED_FIL, ANTAL };
