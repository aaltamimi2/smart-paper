# Smart Paper

Hear any academic paper (PDF upload or arXiv link) read **word for word**, with its **equations spoken the way a professor would** and its **figures and tables** shown as they come up, on desktop and phone.

## Features

- **Drag & drop a PDF or Word file, or paste an arXiv URL** — column-aware PDF parsing and high-DPI figure cropping right from the source pages.
- **A home page of new articles** — For you lists the hottest new work from Nature, Science, ACS and other journals, arXiv, bioRxiv and ChemRxiv, moved up when it is close to your library. Following lists the latest on topics you tag yourself.
- **Professor-style equation narration** — translates LaTeX formulas into natural spoken research language, and lights up the formula while it is said.
- **Synchronized figures & tables** — pulls figures into focus when referenced in prose.
- **Studio narration with word-by-word sync** — read by Fish Audio S3 Pro through an OpenRouter key, or by ElevenLabs. Each passage is made once, saved with the paper and replayed on every device. The browser's built-in voice takes over when there is no key or the service refuses, and always reads Word files unless ElevenLabs is chosen, because Fish may train on what it is sent.
- **Read view** — the whole paper as one scrolling page, set like an arXiv paper. The sentence being read is highlighted and its current word is bold, in the text and the captions; a formula lights up as a whole. Tap any sentence to play from there.
- **Explainer video** — the Watch view explains the paper through its figures: what each one shows, and how the authors arrive at their main claims. The AI writes the video from the paper and checks each statement against it, once you tap **Watch** and **Make the video**. That takes two to three minutes and 5 to 15 cents of your OpenRouter credit, and you can read on meanwhile. How a video is told is written down in [guides](cloudflare/film-guide/README.md), which hold for any paper. The video has a place of its own, kept to the word on each device. Watching never moves your reading spot, and never marks the paper as read. The chip under the picture opens the passage that a sentence rests on, with a button back to the video. Calls, voice notes and the chat know what is on the screen.
- **Follow the text instead** — in the menu of the Watch view: the whole paper glides past as it is read, word for word. The current sentence is in full ink with its word marked, the text around it stays on the page, and the figure being discussed sits beside it. In white, sepia or dark. The sample paper and shared links have only this one.
- **Tables the AI can read** — the values of tables in PDFs, arXiv papers and Word files go to the AI as text, each after the heading of its column, in a paper's chat, project questions and calls. Every value is checked against the printed page first. A table that can't be read with certainty is left out, and the AI says so. Readers always see the table as the paper prints it.
- **Full screen** — press the button; on a phone, the Watch view always fills the window, upright and sideways. When it follows the text, the page lies on a dark stage, and a figure or table takes its place while the sentence that names it is read, with the words under it. iPhones only leave out Safari's own bars when the app is opened from the Home Screen.
- **Play bar with chat** — playback and questions about the paper share one low bar along the bottom of the screen: a timeline and a row of buttons on phones, a single row on wider screens. The page ends above it, so it never covers the text. The voice reads on while a question is asked and answered. With a margin beside the text the chat stands there, next to the words it is about, and the text neither moves nor gets covered. On phones and in narrow windows it stands under the paragraph instead, and the page waits there while it is open. In the Watch view it opens up from the bar. The speed goes from 0.5 to 3 in steps of 0.05, with the usual speeds one tap away.
- **Shelves and reading challenge** — papers move from Want to read to Reading to Read as you listen, or by hand. Rate them in half stars, keep the dates and tags, and set a yearly goal that shows whether you are on pace.
- **Queue** — line papers up, drag them into order, and the next one starts when one ends, also with the phone locked. Your own picks are the same on every device.
- **Notes in the margin** — select any text to comment on it, say the comment aloud or highlight it, or click the empty margin beside a line. Notes stay visible on the page: in the margin on wide screens, under the paragraph on phones. The microphone in the play bar leaves a voice note at the sentence being read; the paper waits and then goes on. This needs an ElevenLabs or OpenRouter key. Notes are saved to the library and go along with questions to the AI. Every question asked while reading is saved with its answer, and both stay on the page where they belong.
- **Read again** — a paper keeps the text it got when it was added, so later improvements to how papers are read don't reach it by themselves. Such a paper offers **Read again** on its page. It is then read anew from arXiv, PubMed Central or the uploaded file, in place: the reading spot stays at its word, and notes, questions, calls and the film stay with the words they are about. A note whose words are gone is kept in Notes, with the section it was in. The change happens in one step at the end, so nothing is lost when it fails. If the file was never kept, choose it again. Passages that say something else than before are recorded again when you listen to them. The versions are in `src/lib/again/version.ts`: raise a number there when a change should reach papers that are already in the library.
- **Structures and figures in answers** — ask the AI to show a molecule or a figure, and the answer has the picture. A structure is never drawn from the AI's memory: the AI gives the name, and the app shows the drawing that ChEBI or PubChem has under exactly that name, with a link to the entry. When neither has it, the answer says so. Only the name is sent to them. The lookup is in `server/structures.js`.
- **AI readers (beta)** — AIs read each paper you open and write in its margin, each with the eyes of one lab or person and in a colour of its own. Three come with the app: the Van Lehn lab (molecular simulation), a DFT lab and an AI lab. Add your own under **Settings, AI readers**: describe one in your words, and the AI writes its persona in Markdown. It is kept in your library and takes part in every paper from then on, on all your devices. There you can also read, edit and remove every reader, those of the app included, and bring removed ones back. Switch them on and choose who takes part under **AI readers** at the top of a paper. Tap the words they underlined to read the note. They answer each other and your notes, with at most 3 answers in a row among themselves and 4 after you wrote. Three readers cost about 1 cent a paper, and there can be up to 12. They need an OpenRouter, Gemini or OpenAI key. Word files wait until you let them be read. What they write stays out of a public notes repository, and so do your answers to it and the personas. The rules for turns are in `src/lib/readers/threads.ts`, the personas of the app in `cloudflare/personas.js`, and the rules that hold for every reader in `cloudflare/labs.js`.
- **Deep research** — in the chat of a paper or a project, switch the field from **This paper** to **Deep research** and ask the literature. The summary and the papers that matter most appear in the conversation, and **See all** opens the whole list. Your next questions can be about what was found (“Which of these used Martini 3?”): the AI then reads the papers it can open, those you added since included. In a project, found papers go straight into it. The AI plans several searches of Europe PMC, arXiv and Crossref, sifts the titles, follows the citations of the best papers one step back and forward, grades them with a reason, and reads the open copies. The answer cites each paper, and a quote is only shown when it stands in that paper's text. Every paper links to its page. Open copies go into the library or a project with one tap; for the others, drop your own PDF on the paper's row. Papers you have already are recognised, also when they are there as a preprint or under a file name, and open instead of being added twice. A search takes one to two minutes and less than a cent, goes on while you read, and is kept. Of a Word document only your question is used. This needs an OpenRouter, Gemini or OpenAI key. A finished search is saved as a question of that chat, and deleting one deletes the other. The code is in `cloudflare/research.js`, `cloudflare/found.js` and `server/scholar.js`; its method takes ideas, not code, from [PaSa](https://github.com/bytedance/pasa), [Ai2 ScholarQA](https://github.com/allenai/ai2-scholarqa-lib), [PaperQA2](https://github.com/Future-House/paper-qa), [deeper-research](https://github.com/aidotse/deeper-research) and [dzhng/deep-research](https://github.com/dzhng/deep-research).
- **Calls** — tap the phone in the play bar and talk with the AI while the paper is read. The reading waits while either of you speaks and goes on from the same word. Questions are answered aloud from the paper's text. Thoughts become notes at the sentence that was being read. Claims and calculations are checked in the background, in open literature, the library and with code, and the results list their sources with the words they rest on. Calls are saved with the paper. They need an OpenRouter key, and the AI speaks with the Fish voice that reads the paper. An ElevenLabs key adds better speech recognition, and a voice for when Fish refuses.
- **Projects** — group papers of the library in projects, each with all the notes and questions on its papers. Questions asked across a project draw on its papers, notes, earlier questions and calls, and link to the passages they rest on. This needs an OpenRouter, Gemini or OpenAI key in Settings.
- **Recommendations** — the queue never runs out: after your own picks it carries on with recent open-access papers like the ones on your shelves, from arXiv, open-access journals and Hugging Face's popular papers. Drag one among your picks to play it sooner, or remove it and it isn't offered again. A recommended paper is downloaded only when it is next and the current one has under 15 minutes left, and only its first minute of audio is made ahead of time. It joins your library when it starts to play, so one you never get to leaves nothing behind. Their order is kept on the device. No API key is needed. A few search phrases from your papers are sent to arXiv and Europe PMC; nothing from Word files is.
- **Notes for your coding agents** — the server sends every library project's notes, highlights and AI conversations to `projects/<name>/` in a GitHub repository, as Markdown and one `index.json`, about half a minute after a change. Nothing is set up in the app. The folder's README tells agents how to read it, that AI answers are unchecked, and how to record a check in `checks.md`, which the app never touches. `node fetch-pdfs.mjs` there downloads the papers' PDFs into `pdfs/`, which git ignores. Asking the AI in a chat, a call or a project to leave a note for your agents saves one, lists it in `for-agents.md` and says whether it has reached GitHub. See [Notes in git](#notes-in-git).
- **Cross-device sync & export** — resume papers across desktop and phone, save a section or the whole paper as a 16:9 video that looks like the text gliding past in the Watch view, `.srt` captions, and YouTube chapters. The explainer video can't be saved as a file yet.

## Listening on a phone

Recorded audio (Fish, ElevenLabs, or the sample paper's own recording) keeps playing with the screen locked and can be controlled from the lock screen and headphones. The device's built-in voice stops when the phone locks, so the app keeps the screen on while that voice is reading. It also reads while an iPhone is on silent, as recorded audio does. When a phone cuts the voice off without telling the page, the player notices and goes on from the word it had reached.

The sample recording in `public/sample-audio` was made with the open Kokoro-82M voice model (Apache 2.0).

## On the iPhone Home Screen

In Safari, open the site, sign in, then choose Share → Add to Home Screen. The app opens without Safari's bars and goes straight to the paper you were reading. It has its own storage, so keys from **Settings** are entered once more there; the library, notes and reading spots are the same everywhere.

It needs a connection to open. There is no service worker, because one could show an old version after a deploy, get in the way of the Access login and keep papers on the phone. Instead, coming back to the app checks for a new version, which loads by itself when nothing is playing or being typed, and for a sign-in that has run out (`src/lib/homeScreen.ts`). How long a sign-in lasts is set in Cloudflare Access.

## What loads first

The first download holds what the home page and the library need, about 175 KB compressed. The rest follows in the background, one part after another: the reading screen, KaTeX, project pages, and the PDF and Word import with PDF.js (`src/parts.tsx`). A component behind one of these parts must be loaded through that file. If a plain import brings KaTeX, PDF.js or the reading screen into the first download, the build stops and shows the imports that lead there.

Files in `dist/assets` have their content in their name, and the Worker lets browsers keep them for good.

## Cloudflare Deployment (Primary)

Smart Paper runs on **Cloudflare Pages** (`smart-paper.pages.dev`) with a bundled Pages Worker (`dist/_worker.js`), **Cloudflare Access** email login, **D1** (`smart-paper-db`) for structured library metadata, and **Workers KV** (`smart-paper-blobs`) for cropped figure/page images, audio chunks, and large paper bodies:

- **Worker & storage code:** `cloudflare/worker.js`, `cloudflare/auth.js`, `cloudflare/store.js`, `cloudflare/schema.sql`, and `wrangler.toml`.
- **Open archives:** `server/` has the routes to arXiv, PubMed Central, Crossref and the other archives, which `cloudflare/worker.js` puts behind the same sign-in, and what the worker and the app both use, such as `server/tableText.js`.
- **Home page articles:** ChemRxiv's list takes several seconds to arrive, so `server/feed.js` answers with the articles kept in KV (`feed/v1/…`, shared by every instance, gone after 30 days) or with what the quicker archives give. When those are due (2 hours for For you, 6 for a topic), the page shows them and asks once more with `wait` for the newest.
- **Build & deploy:**

```bash
bun install --frozen-lockfile   # npm install -g bun@1.5.0 once
npm test
npm run typecheck
npm run test:browser   # needs `npx playwright install chromium` once
npm run build        # builds Vite SPA into dist/ and bundles dist/_worker.js
npx --yes wrangler@4 d1 execute smart-paper-db --remote --file=cloudflare/schema.sql --yes   # when schema changes
npm run deploy          # deploys primary private site (smart-paper.pages.dev)
npm run deploy:preview  # deploys token-gated agent mirror (smart-paper-preview.pages.dev)
```

- **Access & security:** Cloudflare Access gates `smart-paper.pages.dev` and `*.smart-paper.pages.dev` to the allow-listed owner emails (`ALLOWED_EMAILS`), and `_worker.js` also cryptographically verifies `Cf-Access-Jwt-Assertion` / `CF_Authorization` against the Access JWKS + `CF_ACCESS_AUD`, the Application Audience (AUD) tag of the Access application. Without `ALLOWED_EMAILS`, `CF_ACCESS_TEAM_DOMAIN` or `CF_ACCESS_AUD`, all three in `wrangler.toml`, it answers every request to the library with a `503`. Only `/preview-api/*` bypasses Access (enforcing 192-bit revocable read-only tokens). The companion `smart-paper-preview.pages.dev` host (`AGENT_PREVIEW_HOST=true`, `wrangler.preview.toml`) shares D1 + KV, returns a `401` lock page without an active 192-bit library token, and lets browser agents click around and test the owner's full live account view until the token is rotated or revoked from `smart-paper.pages.dev` Settings. Keys entered in **Settings** are kept only in the browser. The primary site can also hold them as encrypted Pages secrets, which the app never sends to the browser: `OPENROUTER_API_KEY` for chat and calls, and `ELEVENLABS_CALL_KEY` for speech in calls and voice notes but not for narration. The preview host holds none, so a library link can't spend credit.

### Notes in git

`cloudflare/notesSync.js` commits each project's notes to the repository in `wrangler.toml`: `NOTES_REPO`, `NOTES_FOLDER`, `NOTES_BRANCH` (the default branch when missing) and `NOTES_PUBLIC`. It needs one secret on the `smart-paper` Pages project, `GITHUB_NOTES_TOKEN`: a fine-grained GitHub token for that repository alone, with **Contents: Read and write**. Without it nothing is sent.

- Commits are marked `[skip ci]`, and there is none when nothing changed. A failed send is tried again after ten minutes, when the app is next used.
- Every text is checked first. One with something like a key, a token or a private link is held back whole, and email addresses are taken out. A last check of the finished files stops the send if any is left.
- With `NOTES_PUBLIC = "true"`, Word documents stay out, and so do the notes, chats and calls about them and the questions across a project that has one. Set it to `"false"` once the repository is private: everything is then sent, and a public repository is refused.
- `for-agents.md` lists what the reader asked the AI to leave for the agents, latest first, with formulas as TeX. In a chat the model ends its answer with the note (`cloudflare/agentNotes.js`), and the server saves it. What the app and the model say about GitHub comes from the last send, never from the model.
- A deleted note or project is taken out of the folder, but stays in git's history.
- `fetch-pdfs.mjs` needs nothing for papers from arXiv and PubMed Central. For PDFs uploaded by hand, set `SMART_PAPER_KEY` to the library link on the computer where the agents run. Uploaded files are kept since this was added; a paper from before gets its file with **Read again** on its page.

## Local Development

`npm run dev` shows the app alone, signed out: the sample paper plays, but there is no library and no archive. The whole site with a library of its own, kept in `.wrangler/` on this computer:

```bash
bun install --frozen-lockfile
npm run build
npx wrangler@4 d1 execute smart-paper-db --local --file=cloudflare/schema.sql
npx wrangler@4 d1 execute smart-paper-db --local --command "INSERT INTO preview_tokens (token, owner_id, scope, created_at) VALUES ('only-on-this-computer-0000', 'me@example.com', 'library', 1)"
npx wrangler@4 pages dev dist --binding AGENT_PREVIEW_HOST=true ALLOWED_EMAILS=me@example.com
```

Then open `http://localhost:8788/?preview=only-on-this-computer-0000`. Cloudflare's sign-in doesn't exist there, so a library link that only this computer knows takes its place.

`npm test` runs the unit tests: who may reach what, the worker with its storage, the archives and how papers are read.

### Browser tests

`npm run test:browser` builds the app, unless `dist/` already has these files, and uses it the way a reader does, on a phone and on a computer, in Chromium through Playwright. `npm run test:browser -- spot pausing` runs only those files of `test/browser`. The reading spot has the most tests: pauses at random moments, reloads, a week away, no signal, two devices, the Watch view and the queue.

A new feature gets its own file there, written with the helpers in `test/browser/support`. The tests run against the real Cloudflare worker with an in-memory database (`test/browser/support/server.js`). Papers are made up and every outside service is a stand-in, so no key is needed. A failed test prints a `SEED`; `SEED=<number> npm run test:browser` repeats the same random moments, and pictures of the open pages are in `test/browser/.failures`.

GitHub runs these, the unit tests and the type check on every pull request (`.github/workflows/tests.yml`), and on `main` unless the same files just passed in a pull request (`.github/workflows/main.yml`). The repository is public, and so are those logs and pictures: keep real papers, keys and preview links out of the tests.
