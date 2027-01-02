/* `liste.map(fn)` sender ogsaa indeks og hele listen med. Tager fn mere end ét
 * argument, ender de i de forkerte felter: v66 viste »[object Object]« og en
 * kategorivaelger paa Overbliks opskriftskort.
 *   node --test tests/kort.test.mjs */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const app = path.resolve(import.meta.dirname, '../app');
const filer = ['server.js', 'mcp.js', 'huti.js', ...fs.readdirSync(path.join(app, 'parts')).map(f => 'parts/' + f)];
const kilder = filer.filter(f => f.endsWith('.js')).map(f => [f, fs.readFileSync(path.join(app, f), 'utf8')]);

test('funktioner med flere argumenter gives ikke direkte til map og co.', () => {
  const flere = new Set();
  for (const [, s] of kilder) {
    for (const m of s.matchAll(/function\s+(\w+)\s*\(([^)]*,[^)]*)\)|(?:const|let)\s+(\w+)\s*=\s*(?:async\s*)?\(([^()]*,[^()]*)\)\s*=>/g)) flere.add(m[1] || m[3]);
  }
  assert.ok(flere.has('recipeCardHtml'));
  const fund = [];
  for (const [f, s] of kilder) {
    for (const m of s.matchAll(/\.(?:map|flatMap|filter|forEach|some|every|find)\((\w+)\)/g)) {
      if (flere.has(m[1])) fund.push(`${f}: ${m[0]}`);
    }
  }
  assert.deepEqual(fund, []);
});
