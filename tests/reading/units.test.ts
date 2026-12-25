import assert from 'node:assert/strict';
import { test } from 'node:test';
import { proseToSpeech } from '../../src/lib/reading/proseToSpeech.ts';

const r = String.raw;
const says = (cases: [text: string, spoken: string][]) => {
  for (const [text, spoken] of cases) assert.equal(proseToSpeech(text), spoken, text);
};

test('a range whose two ends both have a unit', () =>
  says([
    ['from 10 %−20 % of it', 'from 10 percent to 20 percent of it'],
    ['inhibits 80%–90% of growth', 'inhibits 80 percent to 90 percent of growth'],
    [r`about $80\%$–$90\%$ of it`, 'about 80 percent to 90 percent of it'],
    ['from 10 nm−20 nm', 'from 10 nanometers to 20 nanometers'],
    ['at 10 °C–20 °C', 'at 10 degrees Celsius to 20 degrees Celsius'],
    ['where 3x−4x is', 'where 3x minus 4x is'],
  ]));

test('an ångström is said however TeX writes it', () =>
  says([
    [r`a cutoff of $5\,\mathrm{\AA}$ was used`, 'a cutoff of 5 angstroms was used'],
    [r`a cutoff $r<3.5\ \AA$ was used`, 'a cutoff r less than 3.5 angstroms was used'],
    [r`a cutoff of 5 $\text{\AA}$ was used`, 'a cutoff of 5 angstroms was used'],
    [r`a cutoff of $5\,\mathring{A}$ was used`, 'a cutoff of 5 angstroms was used'],
    [r`the interior $\mathring{A}$ of it`, 'the interior A ring of it'],
  ]));

test('units in a formula keep their high powers, and are those that the text knows', () =>
  says([
    [r`$5.67\times 10^{-8}\,\mathrm{W\,m^{-2}\,K^{-4}}$`, '5.67 times 10 to the negative 8 watts per meter squared per kelvin to the 4'],
    [r`$5\,\mathrm{kW\,m^{-2}}$`, '5 kilowatts per meter squared'],
    [r`$72\,\mathrm{mN/m}$`, '72 millinewtons per meter'],
    [r`$5\,\mathrm{N}$`, '5 N'],
  ]));

test('every one of several Greek letters is said', () =>
  says([
    ['The change Δψ is large.', 'The change delta psi is large.'],
    ['Loss of ΔΨm', 'Loss of delta psi m'],
  ]));

test('units are said the same whether a formula, a hyphen or a power stands beside them', () =>
  says([
    ['a file of $5$ MB', 'a file of 5 megabytes'],
    ['a 5-kW motor at 12V', 'a 5-kilowatt motor at 12 volts'],
    ['about 1.5 × 10⁻¹⁹ J', 'about 1.5 times 10 to the negative 19 joules'],
    ['60 frames/s and 3 molecules/nm²', '60 frames per second and 3 molecules per nanometer squared'],
    ['It is shown in Figure 8h.', 'It is shown in Figure 8h.'],
  ]));
