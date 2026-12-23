import katex from 'katex';
import type { PaperSegment, WordTiming } from '../types/paper';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Renders prose containing inline `$...$` LaTeX fragments cleanly with KaTeX,
 * escaping all non-math text to prevent HTML injection.
 */
export function renderProseWithInlineMath(text: string): string {
  const parts = text.split(/(\$[^$\n]{1,180}\$)/g);
  return parts
    .map((part) => {
      if (part.startsWith('$') && part.endsWith('$') && part.length > 2) {
        const expr = part.slice(1, -1).trim();
        try {
          return katex.renderToString(expr, {
            displayMode: false,
            throwOnError: false,
            strict: false,
          });
        } catch {
          return `<code>${escapeHtml(expr)}</code>`;
        }
      }
      return escapeHtml(part).replace(/\^(\d+(?:[,−–-]\d+)*|[*†‡]|[a-f](?![\p{L}\d]))/gu, '<sup>$1</sup>');
    })
    .join('');
}

/**
 * Renders a display equation with KaTeX. When `activeTermLatex` matches a sub-expression,
 * wraps that portion in `\textcolor{#F09B4F}{...}` so the exact term lights up in lockstep
 * with the narrator's voice.
 */
export function renderDisplayEquationHtml(latex: string, activeTermLatex?: string | null): string {
  let target = String(latex || '').trim();
  if (activeTermLatex && activeTermLatex.trim().length >= 2) {
    const needle = activeTermLatex.trim();
    const idx = target.indexOf(needle);
    if (idx !== -1) {
      target =
        target.slice(0, idx) +
        `\\textcolor{#F09B4F}{${needle}}` +
        target.slice(idx + needle.length);
    }
  }
  try {
    return katex.renderToString(target, {
      displayMode: true,
      throwOnError: false,
      strict: false,
    });
  } catch {
    return `<pre class="math-fallback">${escapeHtml(latex)}</pre>`;
  }
}

export function renderInlineSymbolHtml(symbolLatex: string): string {
  try {
    return katex.renderToString(symbolLatex, {
      displayMode: false,
      throwOnError: false,
      strict: false,
    });
  } catch {
    return escapeHtml(symbolLatex);
  }
}

/**
 * Computes which equation term or figure callout should be spotlighted at `elapsedMs`,
 * using ElevenLabs word-level timings when available or normalized cue offsets otherwise.
 */
export function resolveActiveCueIndex(
  spokenText: string,
  cues: { spokenCue?: string }[] | undefined,
  elapsedMs: number,
  durationMs: number,
  wordTimings?: WordTiming[]
): number {
  if (!cues || cues.length === 0) return -1;
  const lowerSpoken = spokenText.toLowerCase();
  const safeDuration = Math.max(durationMs, 1000);

  const triggers: number[] = cues.map((cue, idx) => {
    const phrase = String(cue.spokenCue || '').trim().toLowerCase();
    if (phrase && wordTimings && wordTimings.length > 0) {
      const cueWords = phrase
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter(Boolean);
      if (cueWords.length > 0) {
        for (let i = 0; i < wordTimings.length; i++) {
          const w0 = wordTimings[i].word.toLowerCase().replace(/[^a-z0-9]/g, '');
          if (w0 === cueWords[0] || w0.startsWith(cueWords[0])) {
            if (cueWords.length === 1) return wordTimings[i].startMs;
            const nextW = (wordTimings[i + 1]?.word || '').toLowerCase().replace(/[^a-z0-9]/g, '');
            if (nextW === cueWords[1] || nextW.startsWith(cueWords[1])) {
              return wordTimings[i].startMs;
            }
          }
        }
      }
    }
    if (phrase) {
      const charIdx = lowerSpoken.indexOf(phrase);
      if (charIdx >= 0 && lowerSpoken.length > 0) {
        return Math.round((charIdx / lowerSpoken.length) * safeDuration);
      }
    }
    return Math.round((idx / cues.length) * safeDuration);
  });

  let active = -1;
  for (let i = 0; i < triggers.length; i++) {
    if (elapsedMs >= Math.max(0, triggers[i] - 250)) {
      active = i;
    }
  }
  return active;
}

/**
 * Finds the active word index in `spokenText` at `elapsedMs`.
 */
export function resolveActiveWordIndex(
  spokenText: string,
  elapsedMs: number,
  durationMs: number,
  wordTimings?: WordTiming[]
): number {
  if (wordTimings && wordTimings.length > 0) {
    for (let i = wordTimings.length - 1; i >= 0; i--) {
      if (elapsedMs >= wordTimings[i].startMs - 40) {
        return i;
      }
    }
    return 0;
  }
  const words = spokenText.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return -1;
  const ratio = Math.min(0.999, Math.max(0, elapsedMs / Math.max(durationMs, 1000)));
  return Math.floor(ratio * words.length);
}

/**
 * Deterministic Audible-style spoken hygiene for verbatim prose:
 * Preserves 100% of the authors' sentences while muting numeric citation brackets [12, 14]
 * (shown visually as chips), expanding scholarly abbreviations cleanly, and pronouncing
 * Unicode math symbols naturally instead of garbling them.
 */
export function verbatimProseToSpeech(raw: string): string {
  let out = raw
    // Mute bare numeric citations like [12], [1, 4–7], [2,3] from audio (displayed visually as chips)
    .replace(/\s*\[\s*\d+(?:\s*[,;–-]\s*\d+)*\s*\]/g, '')
    // Natural spoken expansions for common academic abbreviations
    .replace(/\bet al\./gi, 'and colleagues')
    .replace(/\be\.g\.,?/gi, 'for example,')
    .replace(/\bi\.e\.,?/gi, 'that is,')
    .replace(/\bFig\.\s*(\d)/g, 'Figure $1')
    .replace(/\bFigs\.\s*(\d)/g, 'Figures $1')
    .replace(/\bEq\.\s*\(?(\d+)\)?/g, 'Equation $1')
    .replace(/\bEqs\.\s*\(?(\d+)\)?/g, 'Equations $1')
    .replace(/\bSec\.\s*(\d)/g, 'Section $1')
    .replace(/\bTab\.\s*(\d)/g, 'Table $1')
    .replace(/\bw\.r\.t\./gi, 'with respect to')
    .replace(/\bs\.t\./gi, 'such that')
    // Strip URLs from speech cleanly
    .replace(/https?:\/\/\S+/g, 'the linked URL');

  out = mathTextToSpoken(out);
  return out.replace(/\s+([.,;:!?])/g, '$1').replace(/\s+/g, ' ').trim();
}

/**
 * Deterministic math-to-natural-professor-speech helper used for inline math tokens
 * and offline fallback compilation.
 */
export function mathTextToSpoken(raw: string): string {
  const greek: Record<string, string> = {
    'α': 'alpha', 'β': 'beta', 'γ': 'gamma', 'δ': 'delta', 'ε': 'epsilon',
    'ζ': 'zeta', 'η': 'eta', 'θ': 'theta', 'λ': 'lambda', 'μ': 'mu',
    'ν': 'nu', 'ξ': 'xi', 'π': 'pi', 'ρ': 'rho', 'σ': 'sigma',
    'τ': 'tau', 'φ': 'phi', 'ψ': 'psi', 'ω': 'omega',
    'Σ': 'the sum', 'Π': 'the product', 'Δ': 'delta', 'Ω': 'omega',
    '∑': 'the sum over', '∏': 'the product over', '∫': 'the integral of',
    '√': 'the square root of', '∞': 'infinity', '≈': 'is approximately',
    '≠': 'is not equal to', '≤': 'is at most', '≥': 'is at least',
    '∈': 'in', '∉': 'not in', '⊂': 'subset of', '∀': 'for all',
    '∃': 'there exists', '→': 'maps to', '↦': 'maps to', '×': 'times',
    '·': 'dot', '∇': 'the gradient of', '∂': 'partial derivative of',
    '±': 'plus or minus', '⊤': 'transpose',
  };
  let out = raw;
  for (const [sym, word] of Object.entries(greek)) {
    out = out.split(sym).join(` ${word} `);
  }
  out = out
    .replace(/\\frac\{([^}]+)\}\{([^}]+)\}/g, '$1 divided by $2')
    .replace(/\\sqrt\{([^}]+)\}/g, 'the square root of $1')
    .replace(/\\sum_?\{?([^}\s]*)\}?\^?\{?([^}\s]*)\}?/g, 'the sum')
    .replace(/\\mathbb\{E\}/g, 'the expectation')
    .replace(/\\mathbb\{R\}/g, 'real space')
    .replace(/\\text\{([^}]+)\}/g, '$1')
    .replace(/\\(theta|alpha|beta|gamma|lambda|sigma|tau|mu|phi|psi|omega|delta|epsilon)/g, ' $1 ')
    .replace(/\\[a-zA-Z]+/g, ' ')
    .replace(/[{}_^]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return out;
}

export function estimateSpeechDurationMs(spokenText: string): number {
  const words = spokenText.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(2600, Math.round((words / 2.55) * 1000));
}

export function formatTimeMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function computeSegmentStartOffsets(
  segments: PaperSegment[],
  audioDurations?: Record<string, number>
): { starts: number[]; totalMs: number } {
  const starts: number[] = [];
  let cursor = 0;
  for (const seg of segments) {
    starts.push(cursor);
    cursor += audioDurations?.[seg.id] || seg.estimatedDurationMs || 5000;
  }
  return { starts, totalMs: cursor };
}
