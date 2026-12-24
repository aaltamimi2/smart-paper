import assert from 'node:assert/strict';
import { test } from 'node:test';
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
