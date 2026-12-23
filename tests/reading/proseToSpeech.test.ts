import assert from 'node:assert/strict';
import { test } from 'node:test';
import { proseToSpeech } from '../../src/lib/reading/proseToSpeech.ts';
import { texToSpeech } from '../../src/lib/reading/texToSpeech.ts';
import { readChemrxivLink } from '../../src/lib/paperView.ts';

const said: [string, string][] = [
  // Units
  ['It ran for 3 $\\mu$s at 303 K, then 1 ns.', 'It ran for 3 microseconds at 303 kelvin, then 1 nanosecond.'],
  ['a 0.5-nm step', 'a 0.5-nanometer step'],
  ['about 10 kJ $\\text{mol}^{-1}$ here', 'about 10 kilojoules per mole here'],
  ['4.5 $\\times10^{-5}$ $\\text{bar}^{-1}$', '4.5 times 10 to the negative 5 per bar'],
  ['in kg/m^3.', 'in kilograms per meter cubed.'],
  ['a 40K vocabulary and 8 K tokens', 'a 40K vocabulary and 8K tokens'],
  ['at 1% w/v', 'at 1 percent weight per volume'],
  // Citation marks
  ['in water.^4−11 The layer^12,13 grew', 'in water. The layer grew'],
  ['a value of 2.0^49 was', 'a value of 2.0 was'],
  ['models such as [17, 18] are', 'models such as references 17 and 18 are'],
  // Signs
  ['Figure 5a–d shows lipid−water bonds', 'Figure 5a to d shows lipid-water bonds'],
  ['p < 0.05 and n = 12', 'p less than 0.05 and n equals 12'],
];
for (const [text, speech] of said) test(`prose is said as a reader would: ${text}`, () => assert.equal(proseToSpeech(text), speech));

test('labels above and below a letter are not powers, and formulas of molecules are plain', () => {
  assert.equal(texToSpeech('\\mu_{S}^{0,\\text{aq}\\to b}'), 'mu sub S superscript 0 aq to b');
  assert.equal(texToSpeech('\\text{CH}_{2}'), 'CH 2');
  assert.equal(texToSpeech('\\langle S\\rangle'), 'the average S');
});

test('a ChemRxiv link or DOI leads to the page of the paper', () => {
  assert.equal(readChemrxivLink('https://doi.org/10.26434/chemrxiv-2024-abc12-v2'), 'https://doi.org/10.26434/chemrxiv-2024-abc12-v2');
  assert.equal(readChemrxivLink('chemrxiv.org/engage/chemrxiv/article-details/65a?x=1'), 'https://chemrxiv.org/engage/chemrxiv/article-details/65a');
  assert.equal(readChemrxivLink('1706.03762'), null);
});
