import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TEX } from '../../src/lib/reading/mathLayout.ts';
import { speakWord, texToSpeech } from '../../src/lib/reading/texToSpeech.ts';

const r = String.raw;

const SPOKEN: Record<string, [tex: string, spoken: string][]> = {
  'subscripts and superscripts': [
    [r`d_{k}`, 'd sub k'],
    [r`h_{t-1}`, 'h sub t minus 1'],
    [r`W^{Q}_{i}`, 'W sub i superscript Q'],
    [r`W_{i}^{Q}`, 'W sub i superscript Q'],
    [r`QK^{T}`, 'Q K transpose'],
    [r`u_{i}^{T}=R_{T}^{-1}R_{S}u_{i}`, 'u sub i superscript T equals R sub T inverse R sub S u sub i'],
    [r`x_{i}^{T}x_{j}`, 'x sub i transpose x sub j'],
    [r`x_{t}^{T}Qx_{t}+x_{T}^{T}Px_{T}`, 'x sub t transpose Q x sub t plus x sub T transpose P x sub T'],
    [r`2^{T}`, '2 to the T'],
    [r`10^{-9}`, '10 to the negative 9'],
    [r`A^{-1}`, 'A inverse'],
    [r`x_{0:T}`, 'x sub 0 to T'],
    [r`f''(x)`, 'f double prime of x'],
    [r`B_{*}`, 'B star'],
  ],
  'short inline expressions': [
    [r`N=6`, 'N equals 6'],
    [r`0.1\%`, '0.1 percent'],
    [r`512\times 512`, '512 by 512'],
    [r`4.3\times`, '4.3 times'],
    [r`2\times 10^{7}`, '2 times 10 to the 7'],
    [r`x\in\mathbb{R}^{n\times d}`, 'x in R to the n by d'],
    [r`x_{1},\ldots,x_{n}`, 'x sub 1 through x sub n'],
    [r`\{6,3,2,1\}`, 'the set 6, 3, 2, 1'],
    [r`\gamma\in[0,1]`, 'gamma in the interval from 0 to 1'],
    [r`\leq 5.40`, 'at most 5.40'],
    [r`\hat{y}_i`, 'y hat sub i'],
    [r`\bar{\alpha}_{t}`, 'alpha bar sub t'],
    [r`\{x\in S\mid x>0\}`, 'the set of x in S such that x is greater than 0'],
    [r`\lfloor n/2\rfloor`, 'the floor of n over 2'],
  ],
  'words typed as italic letters': [
    [r`step\_num^{-0.5}`, 'step num to the negative 0.5'],
    [r`warmup\_steps=4000`, 'warmup steps equals 4000'],
    [r`P_{drop}`, 'P drop'],
    [r`Var[y_{l}]`, 'the variance of y sub l'],
    [r`max(0,x)`, 'the maximum of 0 and x'],
    [r`kx+nd`, 'k x plus n d'],
    [
      r`PE_{(pos,2i)}=sin(pos/10000^{2i/d_{\text{model}}})`,
      'P E sub pos comma 2 i equals sine of pos over 10000 to the 2 i over d model',
    ],
  ],
  'fractions, roots and products': [
    [r`\frac{1}{2}`, 'one half'],
    [r`\frac{a}{b}`, 'a over b'],
    [r`\frac{a+b}{c+d}`, 'a plus b, all over the quantity c plus d'],
    [r`2(a+b)`, '2 times the quantity a plus b'],
    [
      r`\text{softmax}(\frac{QK^{T}}{\sqrt{d_{k}}})V`,
      'softmax of Q K transpose over the square root of d sub k, times V',
    ],
    [r`\left(\frac{N_{c}}{N}\right)^{\alpha_{N}}`, 'N sub c over N, all to the alpha sub N'],
    [r`\frac{\partial L}{\partial w}`, 'the partial derivative of L with respect to w'],
  ],
  'sums, limits and norms': [
    [r`\sum_{i=1}^{n}x_{i}`, 'the sum from i equals 1 to n of x sub i'],
    [r`\sum_{t>1}L_{t}`, 'the sum over t greater than 1 of L sub t'],
    [r`\int_0^1 x^2\,dx`, 'the integral from 0 to 1 of x squared d x'],
    [r`\operatorname*{arg\,max}_{x} f(x)`, 'the arg max over x of f of x'],
    [r`\|x\|^{2}`, 'the squared norm of x'],
    [r`\nabla_{\theta}\log p(x)`, 'the gradient with respect to theta of log p of x'],
  ],
  'probability': [
    [r`p(x|y)`, 'p of x given y'],
    [r`\mathcal{N}(0,I)`, 'a normal distribution with mean 0 and covariance I'],
    [r`D_{KL}(p\|q)`, 'the KL divergence from p to q'],
    [r`\mathbb{D}_{\text{KL}}[\pi(y|x)||\pi_{\text{ref}}(y|x)]`, 'the KL divergence from pi of y given x to pi ref of y given x'],
    [r`\mathbb{E}_{x\sim p}[f(x)]`, 'the expected value over x drawn from p of f of x'],
    [r`\mathbb{E}_{x\sim p}[\cdot]`, 'the expected value over x drawn from p'],
  ],
  'vectors and derivatives': [
    [r`\nabla\cdot(D\nabla C)`, 'the divergence of D grad C'],
    [r`\nabla\times\mathbf{B}`, 'the curl of B'],
    [r`\nabla^{2}u`, 'the Laplacian of u'],
    [r`\nabla^{s}u`, 'grad s of u'],
    [r`(u\cdot\nabla)u`, 'u dot grad u'],
    [r`1-\hat{t}_i\cdot\hat{t}_{i+1}`, '1 minus t hat sub i dot t hat sub i plus 1'],
    [r`\mathbf{k}\cdot\mathbf{x}`, 'k dot x'],
    [r`\oint E\cdot dl`, 'the contour integral of E dot d l'],
    [r`2\cdot\mathbf{x}`, '2 times x'],
    [r`\int\!\!\int\!\!\int f`, 'the triple integral of f'],
  ],
  'states of quantum mechanics': [
    [r`|\phi\rangle\langle\phi|`, 'ket phi bra phi'],
    [r`\langle\psi|H|\psi\rangle`, 'psi, H, psi'],
    [r`\left\langle\psi\middle|H\middle|\psi\right\rangle`, 'psi, H, psi'],
    [r`\langle\phi|\psi\rangle`, 'the inner product of phi and psi'],
    [r`|v\rangle\langle v|\otimes|w\rangle\langle w|`, 'ket v bra v tensor ket w bra w'],
    [r`\langle |x|\rangle`, 'the average of the absolute value of x'],
    [r`\langle S\rangle`, 'the average S'],
    [r`|\|F\|_2^2-\|F\|^2|`, 'the absolute value of the squared L2 norm of F, minus the squared norm of F'],
    [r`\||p|w\|`, 'the norm of the absolute value of p, times w'],
  ],
  'what a power belongs to': [
    [r`(2H)^2`, '2 H, all squared'],
    [r`2H^2`, '2 H squared'],
    [r`(\text{Tr}\,\varepsilon)^2`, 'the trace of epsilon, squared'],
    [r`(-1)^n`, 'negative 1 to the n'],
    [r`x_{i+1}`, 'x sub i plus 1'],
    [r`x_i+1`, 'x sub i, plus 1'],
  ],
  'conditions': [
    [r`\kappa(j)=j\quad(1\leq j\leq r)`, 'kappa of j equals j, for j from 1 to r'],
    [r`P(1\leq X\leq r)`, 'P of X from 1 to r'],
    [r`\sum_{\begin{subarray}{c}i<j\\ j\leq n\end{subarray}}a_{ij}`, 'the sum over i less than j and j at most n of a sub i j'],
    [r`x=1\text{ when }\frac{a}{b}>1`, 'x equals 1 when a over b is greater than 1'],
    [r`10^{-7}–10^{-5}`, '10 to the negative 7 to 10 to the negative 5'],
  ],
  'about and drawn from': [
    [r`z\sim 1`, 'z is about 1'],
    [r`\lambda\sim L^2`, 'lambda is about L squared'],
    [r`x\sim\mathcal{D}`, 'x is drawn from D'],
    [r`a\sim\pi(\cdot|s)`, 'a is drawn from pi of dot given s'],
    [r`n\sim\mathcal{C}\mathcal{N}(0,1)`, 'n is drawn from a complex normal distribution with mean 0 and variance 1'],
  ],
  'symbols by their name': [
    [r`10^{12}\,{\rm M_\odot}`, '10 to the 12 solar masses'],
    [r`\log(M_*/M_\odot)`, 'log of M star over the solar mass'],
    [r`\mathbb{C}(y)`, 'C of y'],
    [r`z\in\mathbb{C}`, 'z in the complex numbers'],
    [r`\mathbb{V}(y)`, 'V of y'],
    [r`\mathbb{V}[X]`, 'the variance of X'],
    [r`\sigma^{\mu\nu}`, 'sigma mu nu'],
    [r`T_\mu^\nu`, 'T mu nu'],
    [r`\Delta G^{\ddagger}`, 'Delta G double dagger'],
    [r`\Delta G^\circ`, 'Delta G naught'],
    [r`\mathrm{Zn}^{2+}`, 'zinc 2 plus'],
    [r`{}^{13}\mathrm{C}`, 'carbon 13'],
    [r`5.2\,\mathrm{kcal\,mol^{-1}}`, '5.2 kilocalories per mole'],
    [r`h*/\gamma`, 'h star over gamma'],
    [r`\varpi`, 'varpi'],
  ],
  'commands with a star behind them, or of their own': [
    [r`\alpha*\beta`, 'alpha times beta'],
    [r`u^{\prime*}`, 'u prime star'],
    [r`X\simeq*`, 'X is approximately star'],
    [r`a\hspace*{1em}b`, 'a b'],
    [r`\operatorname*{argmax}_x f`, 'the arg max over x of f'],
    [r`\begin{alignedat}{2}x&=y\\ &=z\end{alignedat}`, 'x equals y; which equals z'],
  ],
  'signs that must not be dropped': [
    [r`A\Longleftrightarrow B`, 'A if and only if B'],
    [r`P\Leftarrow\Rightarrow Q`, 'P if and only if Q'],
    [r`\arg_{\theta}\min f(\theta)`, 'the arg min over theta of f of theta'],
    [r`\cot\theta=1`, 'cotangent theta equals 1'],
    [r`\sec x`, 'secant x'],
    [r`5\,\mathrm{sec}`, '5 sec'],
    [r`x\in\varnothing`, 'x in the empty set'],
    [r`a\nmid b`, 'a does not divide b'],
    [r`\bigoplus_i V_i`, 'the direct sum over i of V sub i'],
    ['∆G', 'Delta G'],
    [r`V^\perp`, 'V perp'],
    [r`I_\perp`, 'I perpendicular'],
  ],
  'names that every object has': [
    [r`\text{constructor}(x)`, 'constructor of x'],
    [r`\mathrm{valueOf}`, 'value Of'],
  ],
  'layout environments': [
    [
      r`f(x)=\begin{cases}x,&\text{if }x>0\\ 0,&\text{otherwise}\end{cases}`,
      'f of x equals either x, if x is greater than 0; or 0, otherwise',
    ],
    [r`\begin{aligned}a&=b\\ &=c\end{aligned}`, 'a equals b; which equals c'],
    [r`\begin{pmatrix}a&b\\ c&d\end{pmatrix}`, 'a 2 by 2 matrix with rows a, b; c, d'],
    [r`\underbrace{a+b}_{\text{total}}`, 'a plus b, labeled total'],
  ],
};

for (const [group, cases] of Object.entries(SPOKEN)) {
  for (const [tex, spoken] of cases) {
    test(`${group}: ${tex}`, () => assert.equal(texToSpeech(tex), spoken));
  }
}

test('every sign that the PDF and Word readers write as a command has words', () => {
  const silent = new Set([r`\bullet`, r`\{`, r`\}`, r`\_`, r`\langle`, r`\rangle`, r`\lfloor`, r`\rfloor`, r`\lceil`, r`\rceil`]);
  const names = 'arccos arcsin arctan arg cos cosh cot coth csc deg det dim exp gcd inf ker lg lim liminf limsup ln log max min Pr sec sin sinh sup tan tanh'.split(' ');
  const commands = [...Object.values(TEX).filter((c) => c.startsWith('\\')), ...names.map((n) => `\\${n}`), r`\surd`, r`\backslash`, r`\bigvee`, r`\bigwedge`];
  for (const command of commands.filter((c) => !silent.has(c))) assert.notEqual(texToSpeech(`a ${command} b`), 'a b', command);
});

test('broken TeX from the PDF reader never throws and never leaks syntax', () => {
  const broken = [
    r`\frac{1}{2}(1+`, r`(a+b`, r`a+b)`, r`\{x_{i}`, r`\|x`, r`x\|)`, r`\left(\frac{a}{b}`, r`\right)`, r`}{`, r`x^`, r`_{i}`, r`\frac`,
    r`\begin{cases}a&b`, r`\end{cases}`, r`\unknowncommand{x}`, r`\sum_{y}|\pi(y|x)\exp \{z(r(x,y))\}=1`, '\\', '&', '^_^',
    '('.repeat(20000), '{'.repeat(20000), '|x|'.repeat(5000),
  ];
  for (const tex of broken) {
    const spoken = texToSpeech(tex);
    assert.doesNotMatch(spoken, /[\\_^{}$&|=<>()[\]]|unknowncommand|undefined/, `${tex.slice(0, 40)} → ${spoken.slice(0, 80)}`);
  }
});

test('nothing to say gives an empty string', () => {
  assert.equal(texToSpeech(''), '');
  assert.equal(texToSpeech(r`\quad`), '');
});

test('speakWord separates the parts of a name', () => {
  assert.equal(speakWord('MultiHead'), 'Multi Head');
  assert.equal(speakWord('d_model'), 'd model');
  assert.equal(speakWord('nats/token'), 'nats per token');
});
