/* Drinks-siden: hvad der er en drink, og hvad »Vis kun de udvalgte« viser.
 *   node --test tests/drinks.test.mjs */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const dele = path.resolve(import.meta.dirname, '../app/parts');
const laes = f => fs.readFileSync(path.join(dele, f), 'utf8');
const stump = (s, a, b) => {
  const i = s.indexOf(a), j = s.indexOf(b, i);
  assert.ok(i >= 0 && j > i, 'findes ikke: ' + a);
  return s.slice(i, j);
};
const p5d = laes('p5d_drinks.js');
const ctx = vm.createContext({});
vm.runInContext([
  stump(laes('p1_core.js'), 'function normName', '/* ------'),
  stump(p5d, 'const DRINK_RE', 'const drinksValg'),
  stump(p5d, 'function drinksVist', 'async function'),
  'this.erDrink = erDrink; this.vist = drinksVist; this.udvalgte = drinksUdvalgte;'
].join('\n'), ctx);
const { erDrink, vist, udvalgte } = ctx;

test('kategori eller tag gør en opskrift til en drink', () => {
  for (const r of [{ category: 'Drikkevarer' }, { category: 'Cocktails' }, { category: 'Drinks' }, { tags: ['Sommer', 'Cocktail'] }, { category: 'Dessert', tags: ['drinks'] }]) {
    assert.equal(erDrink(r), true, JSON.stringify(r));
  }
});
test('mad er ikke en drink, heller ikke med ordet i titlen', () => {
  for (const r of [null, {}, { category: 'Forret', title: 'Rejecocktail' }, { title: 'Drinksnacks', category: 'Forret' }, { tags: ['cocktailpølser'] }]) {
    assert.equal(erDrink(r), false, JSON.stringify(r));
  }
});
const alle = [{ id: 'a', title: 'Mojito', ingredients: ['5 cl rom'] }, { id: 'b', title: 'Negroni' }, { id: 'c', title: 'Daiquiri', ingredients: ['6 cl Rom'] }];
const ider = l => l.map(r => r.id).join();
test('til fest vises kun de udvalgte, også selv om der er søgt', () => {
  assert.equal(ider(vist(alle, { ids: ['b', 'slettet'], kunUdvalgte: true }, 'rom')), 'b');
  assert.equal(ider(udvalgte(alle, { ids: ['b', 'slettet'] })), 'b');
  assert.equal(ider(vist(alle, { ids: ['slettet'], kunUdvalgte: true }, '')), '');
});
test('ellers vises alle, og søgningen kigger også i ingredienserne', () => {
  assert.equal(ider(vist(alle, { ids: ['b'], kunUdvalgte: false }, '')), 'a,b,c');
  assert.equal(ider(vist(alle, { ids: [] }, 'ROM')), 'a,c');
});
