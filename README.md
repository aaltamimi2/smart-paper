# Smart Paper

Watch any academic paper (PDF upload or arXiv link) like a YouTube-style lecture video—preserving the **verbatim rigor of reading the paper** while rendering **equations with term-by-term spotlighting**, **professor-style spoken math**, and **synchronized cropped figures & tables** on both desktop and mobile.

## Features

- **Drag & drop PDF or paste an arXiv URL** — column-aware PDF parsing and high-DPI figure cropping right from the source pages.
- **Professor-style equation narration** — translates LaTeX formulas into natural spoken research language while highlighting each sub-expression in lockstep with the voice, plus a live Symbol X-Ray glossary.
- **Synchronized figures & tables** — pulls figures into focus when referenced in prose, with animated callout spotlights.
- **ElevenLabs narration with millisecond word sync** — progressive streaming synthesis (`with-timestamps`), custom pronunciation glossary, and built-in browser voice fallback when no key is set.
- **Two visual modes** — switch anytime between **Lecture Stage** (16:9 presentation view) and **Annotated Paper** (source page alongside notes & equations).
- **Interactive Raise Hand Q&A** — pause at any timestamp to ask questions grounded in the active equation, figure, and surrounding paper context.
- **Cross-device sync & export** — resume papers across desktop and phone, download 16:9 `.webm` videos, `.srt` captions, and YouTube chapters.

## Local Development

```bash
npm install
cp .env.example .env   # set ALLOWED_EMAILS to your Google account; API keys are optional
npm run build
npm start
```

Only the Google accounts in `ALLOWED_EMAILS` can use the server. If it is empty, the server refuses every API request, so set it on the hosted service before deploying. Run `npm test` to check the access rules.

Open `http://localhost:8080`. You can also enter your Gemini, OpenAI, and ElevenLabs API keys directly in the in-app **Voice & Keys** settings drawer (stored only in your browser).
