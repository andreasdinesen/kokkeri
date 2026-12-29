/* Menuens faelles indkoebsliste: samlMenuVarer() ud af kilden.
 *   node tests/menuer.test.mjs */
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
const p1 = laes('p1_core.js'), p1b = laes('p1b_food.js'), p5c = laes('p5c_menuer.js');
const ctx = vm.createContext({});
vm.runInContext([
  stump(p1, 'function num(v)', 'function fmt(n'), stump(p1, 'function normName', '/* ------'),
  stump(p1, 'const UFRAC', 'function scaleIngredient'),
  stump(p1b, 'const UNIT_WORDS', 'function mergeKey'),
  stump(p5c, 'const MENU_MAAL', '/* menuens varer'), 'this.saml = samlMenuVarer;'
].join('\n'), ctx);
const saml = (...l) => JSON.parse(JSON.stringify(ctx.saml(l.map(([text, ret]) => ({ text, ret })))));

test('samme vare i to retter bliver én linje med begge retter', () => {
  assert.deepEqual(saml(['2 dl fløde', 'Pavlova'], ['3 dl fløde', 'Sauce']), [{ text: '5 dl fløde', retter: ['Pavlova', 'Sauce'] }]);
});
test('g/kg og ml/cl/dl/l regnes om', () => {
  assert.equal(saml(['500 g smør', 'A'], ['1 kg smør', 'B'])[0].text, '1,5 kg smør');
  assert.equal(saml(['5 cl fløde', 'A'], ['2 dl fløde', 'B'])[0].text, '2,5 dl fløde');
  assert.equal(saml(['5 dl mælk', 'A'], ['1 l mælk', 'B'])[0].text, '1,5 l mælk');
});
test('maengden forsvinder ikke, naar den ene linje er uden tal', () => {
  assert.equal(saml(['løg', 'A'], ['2 løg', 'B'])[0].text, '2 løg');
});
test('forskellige enheder og varer blandes ikke', () => {
  assert.equal(saml(['2 spsk sukker', 'A'], ['200 g sukker', 'B'], ['1 citron', 'B']).length, 3);
});
test('intervaller laegges ikke sammen, og en enlig vare er uroert', () => {
  assert.deepEqual(saml(['2-3 fed hvidløg', 'A'], ['2-3 fed hvidløg', 'B']).map(v => v.text), ['2-3 fed hvidløg', '2-3 fed hvidløg']);
  assert.equal(saml(['1 ½ dl creme fraiche, 38 %', 'A'])[0].text, '1 ½ dl creme fraiche, 38 %');
});
test('store maengder kan laeses igen (intet tusindpunktum)', () => {
  const een = saml(['800 stk rejer', 'A'], ['800 stk rejer', 'B'])[0].text;
  assert.equal(een, '1600 stk rejer');
  assert.equal(saml([een, 'A'], ['200 stk rejer', 'B'])[0].text, '1800 stk rejer');
});
test('skaleret maengde rundes op til noget, man kan koebe', () => {
  const een = s => saml([s, 'A'])[0].text;
  assert.equal(een('17,75 æg'), '18 æg');
  assert.equal(een('5,63 dl fløde'), '6 dl fløde');
  assert.equal(een('393,75 g sukker'), '395 g sukker');
  assert.equal(een('400 g smør, blødt'), '400 g smør, blødt');
  assert.equal(een('½ citron'), '½ citron');
  assert.equal(een('2,5-3,5 fed hvidløg'), '2,5-3,5 fed hvidløg');
});

/* madplanen: hvornaar er et traek en ombytning? */
const p5 = laes('p5_mealplan.js');
vm.runInContext(stump(p5, 'const slotOf =', '\n') + '\n' + stump(p5, 'function planFortraengte', '/* Flyt ALLE') + '\nthis.fort = planFortraengte;', ctx);
const byttes = (e, til, ...andre) => ctx.fort([e, ...andre], e, til).map(x => x.id).join();
const ret = (id, date, slot) => ({ id, date, slot });
test('én ret paa hver dag bytter plads', () => {
  assert.equal(byttes(ret('a', '29'), '31', ret('b', '31')), 'b');
});
test('flere retter paa en af dagene: retten laegges til, intet byttes', () => {
  assert.equal(byttes(ret('a', '29'), '31', ret('b', '31'), ret('c', '29')), '');
  assert.equal(byttes(ret('a', '29'), '31', ret('b', '31'), ret('c', '31')), '');
});
test('et andet maaltid tæller ikke med', () => {
  assert.equal(byttes(ret('a', '29'), '31', ret('b', '31', 'lunch')), '');
  assert.equal(byttes(ret('a', '29'), '31', ret('b', '31'), ret('c', '29', 'lunch')), 'b');
});
test('print: skaermens min-height er slaaet fra (ellers tom side 2 i Safari)', () => {
  const css = fs.readFileSync(path.resolve(dele, '../public/style.css'), 'utf8');
  assert.match(stump(css, '@media print {', '.printsheet .plogo'), /html, body \{ min-height: 0;/);
});
