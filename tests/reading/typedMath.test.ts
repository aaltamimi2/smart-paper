import assert from 'node:assert/strict';
import { test } from 'node:test';
import { proseToSpeech } from '../../src/lib/reading/proseToSpeech.ts';

const SPOKEN: Record<string, [typed: string, spoken: string][]> = {
  'powers and units': [
    ['about 1.5 × 10⁻¹⁹ J.', 'about 1.5 times 10 to the negative 19 joules.'],
    ['4 kJ mol⁻¹ nm⁻²', '4 kilojoules per mole per nanometer squared'],
    ['3 g/cm³ and 5 m/s²', '3 grams per centimeter cubed and 5 meters per second squared'],
    ['20.5 ms/frame at ~7 MB/s', '20.5 milliseconds per frame at about 7 megabytes per second'],
    ['30–40 µs', '30 to 40 microseconds'],
    ['a 5 mM NACL bath', 'a 5 millimolar NACL bath'],
    ['100K people in the 1990s at 77 K', '100K people in the 1990s at 77 kelvin'],
  ],
  'orders and functions': [
    ['O(n log n)', 'big O of n log n'],
    ['Θ(m^(5/2))', 'theta of m to the 5 over 2'],
    ['O(q²–q³) steps', 'big O of q squared to q cubed steps'],
    ['log₂(n) for H(n)', 'log base 2 of n for H of n'],
  ],
  'typed formulas': [
    ['|u_i − u_j|² = s_ij²', 'u sub i minus u sub j squared equals s sub i j squared'],
    ['A B⁻¹ Aᵀ η = κ', 'A B inverse A transpose eta equals kappa'],
    ['R_kl = −R_lk', 'R sub k l equals negative R sub l k'],
    ['q ← q + (a/b)Δs', 'q becomes q plus (a over b) delta s'],
    ['L/Δx and 1/h', 'L over delta x and 1 over h'],
  ],
  'ordinary text stays as it is': [
    ['I/O, and/or, bead(s), warmup_steps', 'I/O, and/or, bead(s), warmup steps'],
    ['α-helix in H₂O with Ca²⁺', 'alpha helix in H2O with calcium 2 plus'],
    ['as shown before.^12,13 Next', 'as shown before. Next'],
    ['https://example.org/a?x=1&y=2 is down', 'the linked address is down'],
  ],
};

for (const [group, cases] of Object.entries(SPOKEN))
  test(group, () => {
    for (const [typed, spoken] of cases) assert.equal(proseToSpeech(typed), spoken);
  });
