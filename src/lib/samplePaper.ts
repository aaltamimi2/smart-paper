import type { PaperAssetRecord, PaperDocument } from '../types/paper';

function svgToDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.trim())}`;
}

const ATTENTION_DIAGRAM_SVG = svgToDataUrl(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540" width="960" height="540">
  <rect width="960" height="540" fill="#FBF9F4"/>
  <rect x="24" y="24" width="430" height="492" rx="14" fill="#F4EFE5" stroke="#D9D0C1" stroke-width="1.5"/>
  <rect x="490" y="24" width="446" height="492" rx="14" fill="#F4EFE5" stroke="#D9D0C1" stroke-width="1.5"/>
  <text x="239" y="60" font-family="system-ui, sans-serif" font-size="18" font-weight="600" fill="#1F1D1A" text-anchor="middle">Scaled Dot-Product Attention</text>
  <text x="713" y="60" font-family="system-ui, sans-serif" font-size="18" font-weight="600" fill="#1F1D1A" text-anchor="middle">Multi-Head Attention</text>

  <!-- Left panel: Scaled Dot-Product Attention -->
  <rect x="139" y="100" width="200" height="48" rx="8" fill="#E8D8C3" stroke="#B89B74" stroke-width="1.5"/>
  <text x="239" y="130" font-family="system-ui, sans-serif" font-size="16" font-weight="600" fill="#2A241E" text-anchor="middle">MatMul (Weights × V)</text>

  <rect x="139" y="182" width="200" height="44" rx="8" fill="#D5E7E3" stroke="#4D8B80" stroke-width="1.5"/>
  <text x="239" y="209" font-family="system-ui, sans-serif" font-size="15" font-weight="600" fill="#1A3B35" text-anchor="middle">SoftMax</text>

  <rect x="139" y="256" width="200" height="42" rx="8" fill="#EAE6DF" stroke="#B5ADA0" stroke-width="1.5" stroke-dasharray="5 3"/>
  <text x="239" y="282" font-family="system-ui, sans-serif" font-size="14" font-weight="500" fill="#4A453E" text-anchor="middle">Mask (optional)</text>

  <rect x="139" y="328" width="200" height="46" rx="8" fill="#F3DFC8" stroke="#C86428" stroke-width="1.5"/>
  <text x="239" y="356" font-family="system-ui, sans-serif" font-size="15" font-weight="600" fill="#6E300D" text-anchor="middle">Scale (÷ √d_k)</text>

  <rect x="139" y="404" width="200" height="46" rx="8" fill="#E8D8C3" stroke="#B89B74" stroke-width="1.5"/>
  <text x="239" y="432" font-family="system-ui, sans-serif" font-size="15" font-weight="600" fill="#2A241E" text-anchor="middle">MatMul (Q · Kᵀ)</text>

  <!-- Arrows left -->
  <g stroke="#524B42" stroke-width="2" fill="none">
    <line x1="239" y1="404" x2="239" y2="374"/>
    <line x1="239" y1="328" x2="239" y2="298"/>
    <line x1="239" y1="256" x2="239" y2="226"/>
    <line x1="239" y1="182" x2="239" y2="148"/>
    <line x1="175" y1="485" x2="175" y2="450"/>
    <line x1="239" y1="485" x2="239" y2="450"/>
    <path d="M 355 485 L 355 124 L 339 124"/>
  </g>
  <text x="175" y="504" font-family="monospace" font-size="17" font-weight="700" fill="#1F1D1A" text-anchor="middle">Q</text>
  <text x="239" y="504" font-family="monospace" font-size="17" font-weight="700" fill="#1F1D1A" text-anchor="middle">K</text>
  <text x="355" y="504" font-family="monospace" font-size="17" font-weight="700" fill="#1F1D1A" text-anchor="middle">V</text>

  <!-- Right panel: Multi-Head Attention -->
  <rect x="613" y="98" width="200" height="44" rx="8" fill="#E6E1D8" stroke="#9F978A" stroke-width="1.5"/>
  <text x="713" y="125" font-family="system-ui, sans-serif" font-size="15" font-weight="600" fill="#222" text-anchor="middle">Linear (Wᴼ)</text>

  <rect x="613" y="170" width="200" height="44" rx="8" fill="#D5E7E3" stroke="#4D8B80" stroke-width="1.5"/>
  <text x="713" y="197" font-family="system-ui, sans-serif" font-size="15" font-weight="600" fill="#1A3B35" text-anchor="middle">Concat (h heads)</text>

  <!-- Stacked attention heads -->
  <rect x="577" y="254" width="286" height="80" rx="10" fill="#EDE3D5" stroke="#B89B74" stroke-width="1.2"/>
  <rect x="565" y="246" width="286" height="80" rx="10" fill="#F2E7D8" stroke="#B89B74" stroke-width="1.3"/>
  <rect x="553" y="238" width="286" height="80" rx="10" fill="#F9EFE1" stroke="#C86428" stroke-width="1.8"/>
  <text x="696" y="274" font-family="system-ui, sans-serif" font-size="15" font-weight="600" fill="#6E300D" text-anchor="middle">Scaled Dot-Product Attention</text>
  <text x="696" y="298" font-family="monospace" font-size="13" fill="#7D4A2A" text-anchor="middle">h = 8 parallel attention heads</text>

  <!-- Three Linear projections -->
  <rect x="530" y="384" width="102" height="44" rx="8" fill="#E6E1D8" stroke="#9F978A" stroke-width="1.5"/>
  <text x="581" y="411" font-family="system-ui, sans-serif" font-size="14" font-weight="600" fill="#222" text-anchor="middle">Linear</text>

  <rect x="662" y="384" width="102" height="44" rx="8" fill="#E6E1D8" stroke="#9F978A" stroke-width="1.5"/>
  <text x="713" y="411" font-family="system-ui, sans-serif" font-size="14" font-weight="600" fill="#222" text-anchor="middle">Linear</text>

  <rect x="794" y="384" width="102" height="44" rx="8" fill="#E6E1D8" stroke="#9F978A" stroke-width="1.5"/>
  <text x="845" y="411" font-family="system-ui, sans-serif" font-size="14" font-weight="600" fill="#222" text-anchor="middle">Linear</text>

  <g stroke="#524B42" stroke-width="2" fill="none">
    <line x1="713" y1="170" x2="713" y2="142"/>
    <line x1="713" y1="238" x2="713" y2="214"/>
    <line x1="581" y1="384" x2="625" y2="318"/>
    <line x1="713" y1="384" x2="713" y2="318"/>
    <line x1="845" y1="384" x2="800" y2="318"/>
    <line x1="581" y1="485" x2="581" y2="428"/>
    <line x1="713" y1="485" x2="713" y2="428"/>
    <line x1="845" y1="485" x2="845" y2="428"/>
  </g>
  <text x="581" y="504" font-family="monospace" font-size="17" font-weight="700" fill="#1F1D1A" text-anchor="middle">V</text>
  <text x="713" y="504" font-family="monospace" font-size="17" font-weight="700" fill="#1F1D1A" text-anchor="middle">K</text>
  <text x="845" y="504" font-family="monospace" font-size="17" font-weight="700" fill="#1F1D1A" text-anchor="middle">Q</text>
</svg>
`);

const SAMPLE_PAGE_SVG = svgToDataUrl(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 700 940" width="700" height="940">
  <rect width="700" height="940" fill="#FAF8F3"/>
  <text x="350" y="76" font-family="Georgia, serif" font-size="26" font-weight="700" fill="#1A1917" text-anchor="middle">Attention Is All You Need</text>
  <text x="350" y="108" font-family="system-ui, sans-serif" font-size="12" fill="#5A554E" text-anchor="middle">Ashish Vaswani, Noam Shazeer, Niki Parmar, Jakob Uszkoreit, Llion Jones, Aidan N. Gomez, Łukasz Kaiser, Illia Polosukhin</text>
  <line x1="60" y1="130" x2="640" y2="130" stroke="#DDD6C8" stroke-width="1.5"/>
  <text x="60" y="166" font-family="Georgia, serif" font-size="16" font-weight="700" fill="#1A1917">Abstract</text>
  <text x="60" y="192" font-family="Georgia, serif" font-size="12.5" fill="#32302C">The dominant sequence transduction models are based on complex recurrent or convolutional</text>
  <text x="60" y="212" font-family="Georgia, serif" font-size="12.5" fill="#32302C">neural networks that include an encoder and a decoder. We propose a new simple network</text>
  <text x="60" y="232" font-family="Georgia, serif" font-size="12.5" fill="#32302C">architecture, the Transformer, based solely on attention mechanisms, dispensing with</text>
  <text x="60" y="252" font-family="Georgia, serif" font-size="12.5" fill="#32302C">recurrence and convolutions entirely.</text>
  <text x="60" y="302" font-family="Georgia, serif" font-size="16" font-weight="700" fill="#1A1917">3.2.1 Scaled Dot-Product Attention</text>
  <rect x="60" y="322" width="580" height="86" rx="8" fill="#F2ECE0" stroke="#D8CEBE"/>
  <text x="350" y="372" font-family="Georgia, serif" font-size="18" font-style="italic" fill="#1A1917" text-anchor="middle">Attention(Q, K, V) = softmax( QKᵀ / √dₖ ) V</text>
  <text x="60" y="452" font-family="Georgia, serif" font-size="16" font-weight="700" fill="#1A1917">3.2.2 Multi-Head Attention</text>
  <rect x="60" y="472" width="580" height="86" rx="8" fill="#F2ECE0" stroke="#D8CEBE"/>
  <text x="350" y="522" font-family="Georgia, serif" font-size="16" font-style="italic" fill="#1A1917" text-anchor="middle">MultiHead(Q, K, V) = Concat(head₁, ..., headₕ) Wᴼ</text>
  <text x="60" y="608" font-family="Georgia, serif" font-size="16" font-weight="700" fill="#1A1917">Table 1 · Maximum path lengths &amp; per-layer complexity</text>
  <rect x="60" y="628" width="580" height="190" rx="8" fill="#FFFFFF" stroke="#D8CEBE"/>
  <line x1="60" y1="670" x2="640" y2="670" stroke="#D8CEBE"/>
  <text x="80" y="654" font-family="system-ui, sans-serif" font-size="12" font-weight="700" fill="#222">Layer Type</text>
  <text x="270" y="654" font-family="system-ui, sans-serif" font-size="12" font-weight="700" fill="#222">Complexity / Layer</text>
  <text x="455" y="654" font-family="system-ui, sans-serif" font-size="12" font-weight="700" fill="#222">Max Path Length</text>
  <rect x="61" y="672" width="578" height="44" fill="#FCF0E4"/>
  <text x="80" y="699" font-family="system-ui, sans-serif" font-size="12.5" font-weight="700" fill="#9E4612">Self-Attention</text>
  <text x="270" y="699" font-family="monospace" font-size="12.5" fill="#9E4612">O(n² · d)</text>
  <text x="455" y="699" font-family="monospace" font-size="12.5" font-weight="700" fill="#9E4612">O(1)</text>
  <text x="80" y="744" font-family="system-ui, sans-serif" font-size="12.5" fill="#3B3834">Recurrent</text>
  <text x="270" y="744" font-family="monospace" font-size="12.5" fill="#3B3834">O(n · d²)</text>
  <text x="455" y="744" font-family="monospace" font-size="12.5" fill="#3B3834">O(n)</text>
  <text x="80" y="788" font-family="system-ui, sans-serif" font-size="12.5" fill="#3B3834">Convolutional</text>
  <text x="270" y="788" font-family="monospace" font-size="12.5" fill="#3B3834">O(k · n · d²)</text>
  <text x="455" y="788" font-family="monospace" font-size="12.5" fill="#3B3834">O(log_k(n))</text>
</svg>
`);

export const SAMPLE_PAPER: PaperDocument = {
  id: 'sample_attention_is_all_you_need',
  ownerId: 'sample',
  isSample: true,
  title: 'Attention Is All You Need',
  authors: 'Ashish Vaswani, Noam Shazeer, Niki Parmar, Jakob Uszkoreit, Llion Jones, Aidan N. Gomez, Łukasz Kaiser, Illia Polosukhin',
  venue: 'NeurIPS 2017 · arXiv:1706.03762',
  abstract:
    'The dominant sequence transduction models are based on complex recurrent or convolutional neural networks that include an encoder and a decoder. We propose a new simple network architecture, the Transformer, based solely on attention mechanisms, dispensing with recurrence and convolutions entirely.',
  sourceType: 'arxiv',
  sourceRef: '1706.03762',
  pageCount: 15,
  status: 'ready',
  mathMode: 'professor',
  figureInterludes: true,
  chapters: [
    { id: 'ch_1', title: 'Abstract', startSegmentIndex: 0, endSegmentIndex: 1 },
    { id: 'ch_2', title: '3.2.1 Scaled Dot-Product Attention', startSegmentIndex: 2, endSegmentIndex: 4 },
    { id: 'ch_3', title: '3.2.2 Multi-Head Attention', startSegmentIndex: 5, endSegmentIndex: 7 },
    { id: 'ch_4', title: '3.5 Positional Encoding', startSegmentIndex: 8, endSegmentIndex: 9 },
  ],
  symbolRegistry: [
    { symbol: 'Q', spoken: 'Q', meaning: 'Matrix of query vectors packed together', firstChapter: '3.2.1 Scaled Dot-Product Attention' },
    { symbol: 'K', spoken: 'K', meaning: 'Matrix of key vectors matched against queries', firstChapter: '3.2.1 Scaled Dot-Product Attention' },
    { symbol: 'V', spoken: 'V', meaning: 'Matrix of value vectors aggregated by attention weights', firstChapter: '3.2.1 Scaled Dot-Product Attention' },
    { symbol: 'd_k', spoken: 'd sub k', meaning: 'Dimensionality of each query and key vector (64 per head)', firstChapter: '3.2.1 Scaled Dot-Product Attention' },
    { symbol: 'h', spoken: 'h', meaning: 'Number of parallel attention heads (h = 8 in the base model)', firstChapter: '3.2.2 Multi-Head Attention' },
    { symbol: 'W^O', spoken: 'W-O', meaning: 'Final output linear projection matrix after concatenating heads', firstChapter: '3.2.2 Multi-Head Attention' },
    { symbol: 'd_{\\text{model}}', spoken: 'd-model', meaning: 'Model embedding dimension (512 in the base Transformer)', firstChapter: '3.5 Positional Encoding' },
  ],
  pronunciationGlossary: [
    { term: 'Vaswani', spoken: 'Vahs-wah-nee' },
    { term: 'BLEU', spoken: 'blue' },
    { term: 'WMT', spoken: 'W-M-T' },
  ],
  segments: [
    {
      id: 'seg_0',
      index: 0,
      chapterId: 'ch_1',
      chapterTitle: 'Abstract',
      type: 'prose',
      pageNumber: 1,
      pageAssetKey: 'page_1',
      displayText:
        'The dominant sequence transduction models are based on complex recurrent or convolutional neural networks that include an encoder and a decoder. The best performing models also connect the encoder and decoder through an attention mechanism.',
      spokenText:
        'The dominant sequence transduction models are based on complex recurrent or convolutional neural networks that include an encoder and a decoder. The best performing models also connect the encoder and decoder through an attention mechanism.',
      estimatedDurationMs: 13500,
    },
    {
      id: 'seg_1',
      index: 1,
      chapterId: 'ch_1',
      chapterTitle: 'Abstract',
      type: 'prose',
      pageNumber: 1,
      pageAssetKey: 'page_1',
      displayText:
        'We propose a new simple network architecture, the Transformer, based solely on attention mechanisms, dispensing with recurrence and convolutions entirely. Experiments on two machine translation tasks show these models to be superior in quality while being more parallelizable and requiring significantly less time to train.',
      spokenText:
        'We propose a new simple network architecture, the Transformer, based solely on attention mechanisms, dispensing with recurrence and convolutions entirely. Experiments on two machine translation tasks show these models to be superior in quality while being more parallelizable and requiring significantly less time to train.',
      citations: ['[2]', '[19]'],
      estimatedDurationMs: 17500,
    },
    {
      id: 'seg_2',
      index: 2,
      chapterId: 'ch_2',
      chapterTitle: '3.2.1 Scaled Dot-Product Attention',
      type: 'prose',
      pageNumber: 4,
      pageAssetKey: 'page_1',
      displayText:
        'We call our particular attention "Scaled Dot-Product Attention" (Figure 2, left). The input consists of queries and keys of dimension $d_k$, and values of dimension $d_v$. We compute the dot products of the query with all keys, divide each by $\\sqrt{d_k}$, and apply a softmax function to obtain the weights on the values.',
      spokenText:
        'We call our particular attention Scaled Dot-Product Attention, shown on the left of Figure 2. The input consists of queries and keys of dimension d sub k, and values of dimension d sub v. We compute the dot products of the query with all keys, divide each by the square root of d sub k, and apply a softmax function to obtain the weights on the values.',
      activeSymbols: ['Q', 'K', 'V', 'd_k'],
      referencedFigureKey: 'fig_2',
      referencedFigureLabel: 'Figure 2',
      referencedFigureCaption: '(left) Scaled Dot-Product Attention. (right) Multi-Head Attention consisting of several attention layers running in parallel.',
      estimatedDurationMs: 19500,
    },
    {
      id: 'seg_3',
      index: 3,
      chapterId: 'ch_2',
      chapterTitle: '3.2.1 Scaled Dot-Product Attention',
      type: 'equation',
      pageNumber: 4,
      pageAssetKey: 'page_1',
      equationLabel: 'Equation (1)',
      latex: '\\text{Attention}(Q, K, V) = \\text{softmax}\\left(\\frac{Q K^T}{\\sqrt{d_k}}\\right) V',
      displayText:
        'In practice, we compute the attention function on a set of queries simultaneously, packed together into a matrix $Q$.',
      spokenText:
        'In Equation 1, attention over queries Q, keys K, and values V takes the dot product of queries and keys, scales those similarity scores down by the square root of the key dimension d sub k to keep gradients well-behaved, normalizes them with a softmax, and multiplies by the value matrix V.',
      equationTerms: [
        { id: 't1', latex: 'Q K^T', label: 'Query–Key Similarity', spokenCue: 'dot product of queries and keys' },
        { id: 't2', latex: '\\sqrt{d_k}', label: 'Variance Scaling Factor', spokenCue: 'square root of the key dimension' },
        { id: 't3', latex: '\\text{softmax}', label: 'Attention Weights', spokenCue: 'normalizes them with a softmax' },
        { id: 't4', latex: 'V', label: 'Weighted Value Sum', spokenCue: 'multiplies by the value matrix' },
      ],
      activeSymbols: ['Q', 'K', 'V', 'd_k'],
      estimatedDurationMs: 18500,
    },
    {
      id: 'seg_4',
      index: 4,
      chapterId: 'ch_2',
      chapterTitle: '3.2.1 Scaled Dot-Product Attention',
      type: 'figure',
      pageNumber: 4,
      pageAssetKey: 'page_1',
      assetKey: 'fig_2',
      figureLabel: 'Figure 2',
      figureCaption: '(left) Scaled Dot-Product Attention. (right) Multi-Head Attention consisting of several attention layers running in parallel.',
      displayText:
        'Figure 2 illustrates the exact dataflow: queries and keys meet in a matrix multiply, pass through scaling, optional masking, and softmax, before weighting the values.',
      spokenText:
        'Looking at Figure 2 on the left, queries Q and keys K enter the bottom matrix multiply, flow up through the square-root scaling block and softmax, and then re-weight the values V at the top. On the right, Multi-Head Attention runs eight of these heads in parallel before concatenating and projecting the output.',
      callouts: [
        { label: 'Q · Kᵀ & Scaling', box: [0.12, 0.59, 0.25, 0.27], spokenCue: 'bottom matrix multiply' },
        { label: 'SoftMax × V', box: [0.12, 0.17, 0.25, 0.28], spokenCue: 're-weight the values' },
        { label: '8 Parallel Heads', box: [0.55, 0.41, 0.34, 0.21], spokenCue: 'eight of these heads in parallel' },
      ],
      activeSymbols: ['Q', 'K', 'V', 'h'],
      estimatedDurationMs: 19500,
    },
    {
      id: 'seg_5',
      index: 5,
      chapterId: 'ch_3',
      chapterTitle: '3.2.2 Multi-Head Attention',
      type: 'prose',
      pageNumber: 4,
      pageAssetKey: 'page_1',
      displayText:
        'Instead of performing a single attention function with $d_{\\text{model}}$-dimensional keys, values and queries, we found it beneficial to linearly project the queries, keys and values $h$ times with different, learned linear projections.',
      spokenText:
        'Instead of performing a single attention function with full model-dimensional keys, values and queries, we found it beneficial to linearly project the queries, keys and values h times with different, learned linear projections.',
      activeSymbols: ['d_{\\text{model}}', 'h'],
      estimatedDurationMs: 13500,
    },
    {
      id: 'seg_6',
      index: 6,
      chapterId: 'ch_3',
      chapterTitle: '3.2.2 Multi-Head Attention',
      type: 'equation',
      pageNumber: 5,
      pageAssetKey: 'page_1',
      equationLabel: 'Equation (2)',
      latex: '\\text{MultiHead}(Q, K, V) = \\text{Concat}(\\text{head}_1, \\dots, \\text{head}_h) W^O',
      displayText:
        'Multi-head attention allows the model to jointly attend to information from different representation subspaces at different positions.',
      spokenText:
        'In Equation 2, Multi-Head Attention runs each projected attention head independently, concatenates all h head outputs side by side, and mixes them back into model dimension using the learned output projection matrix W-O.',
      equationTerms: [
        { id: 'm1', latex: '\\text{head}_1, \\dots, \\text{head}_h', label: 'Parallel Subspace Heads', spokenCue: 'each projected attention head' },
        { id: 'm2', latex: '\\text{Concat}', label: 'Feature Concatenation', spokenCue: 'concatenates all h head outputs' },
        { id: 'm3', latex: 'W^O', label: 'Output Projection', spokenCue: 'learned output projection matrix' },
      ],
      activeSymbols: ['h', 'W^O'],
      estimatedDurationMs: 15000,
    },
    {
      id: 'seg_7',
      index: 7,
      chapterId: 'ch_3',
      chapterTitle: '3.2.2 Multi-Head Attention',
      type: 'prose',
      pageNumber: 5,
      pageAssetKey: 'page_1',
      displayText:
        'In this work we employ $h = 8$ parallel attention layers, or heads. For each of these we use $d_k = d_v = d_{\\text{model}}/h = 64$. Due to the reduced dimension of each head, the total computational cost is similar to that of single-head attention with full dimensionality.',
      spokenText:
        'In this work we employ h equals 8 parallel attention layers, or heads. For each of these we set the key and value dimension to 64. Due to the reduced dimension of each head, the total computational cost is similar to that of single-head attention with full dimensionality.',
      activeSymbols: ['h', 'd_k', 'd_{\\text{model}}'],
      estimatedDurationMs: 16500,
    },
    {
      id: 'seg_8',
      index: 8,
      chapterId: 'ch_4',
      chapterTitle: '3.5 Positional Encoding',
      type: 'prose',
      pageNumber: 6,
      pageAssetKey: 'page_1',
      displayText:
        'Since our model contains no recurrence and no convolution, in order for the model to make use of the order of the sequence, we must inject some information about the relative or absolute position of the tokens in the sequence.',
      spokenText:
        'Since our model contains no recurrence and no convolution, in order for the model to make use of the order of the sequence, we must inject some information about the relative or absolute position of the tokens in the sequence.',
      estimatedDurationMs: 13500,
    },
    {
      id: 'seg_9',
      index: 9,
      chapterId: 'ch_4',
      chapterTitle: '3.5 Positional Encoding',
      type: 'equation',
      pageNumber: 6,
      pageAssetKey: 'page_1',
      equationLabel: 'Equation (3)',
      latex: 'PE_{(pos, 2i)} = \\sin\\left(\\frac{pos}{10000^{2i / d_{\\text{model}}}}\\right)',
      displayText:
        'We use sine and cosine functions of different frequencies, allowing the model to easily learn to attend by relative positions.',
      spokenText:
        'For positional encoding, each even channel 2i uses a sine wave of the token position pos, whose wavelength grows geometrically from 2 pi up to 10,000 times 2 pi across the model dimension d-model—so any fixed relative offset becomes a clean linear transformation.',
      equationTerms: [
        { id: 'p1', latex: 'PE_{(pos, 2i)}', label: 'Even Dimension Encoding', spokenCue: 'each even channel' },
        { id: 'p2', latex: '\\sin', label: 'Sinusoidal Basis', spokenCue: 'sine wave of the token position' },
        { id: 'p3', latex: '10000^{2i / d_{\\text{model}}}', label: 'Geometric Wavelengths', spokenCue: 'wavelength grows geometrically' },
      ],
      activeSymbols: ['d_{\\text{model}}'],
      estimatedDurationMs: 17000,
    },
  ],
  estimatedDurationMs: 163500,
  progressSegmentIndex: 0,
  createdAt: 1735000000000,
  updatedAt: 1735000000000,
};

export const SAMPLE_PAPER_ASSETS: Record<string, PaperAssetRecord> = {
  fig_2: {
    ownerId: 'sample',
    paperId: SAMPLE_PAPER.id,
    assetKey: 'fig_2',
    kind: 'figure',
    pageNumber: 4,
    dataUrl: ATTENTION_DIAGRAM_SVG,
    width: 960,
    height: 540,
    createdAt: 1735000000000,
  },
  page_1: {
    ownerId: 'sample',
    paperId: SAMPLE_PAPER.id,
    assetKey: 'page_1',
    kind: 'page',
    pageNumber: 1,
    dataUrl: SAMPLE_PAGE_SVG,
    width: 700,
    height: 940,
    createdAt: 1735000000000,
  },
};
