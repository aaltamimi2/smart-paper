# Working on Smart Paper

What the app does and how it is deployed is in `README.md`. This file is only what has cost time or caused bugs before.

## Commands

| What | Command | Takes |
|---|---|---|
| Install, also after merging `main` | `bun install --frozen-lockfile` | 1 s |
| Types | `npm run typecheck` | 1 s |
| Unit tests | `npm test` | 10 s |
| Some browser tests | `npm run test:browser -- spot pausing` | 10 to 60 s |
| All browser tests | `npm run test:browser` | about 200 s |

- Use bun to install and to add packages (`bun add`, `npm i -g bun@1.5.0` where it is missing). GitHub installs from `bun.lock`, so a package added with npm makes every check fail.
- The browser tests use the build in `dist/`. `npm run test:browser` builds when something has changed; `node --test test/browser/…` does not, and stops when the build is old.
- Run only the browser files that your change touches. GitHub runs all of them on every pull request, on four machines, so running them all here as well is wasted time, also at the end and after merging `main`. When you do need all of them, run them alone on the machine with a timeout of 600000 ms, because the default of 120000 is too short, and wait for that one command instead of asking for its state in a loop.
- After merging `main`, stop at conflicts, then install, and only then build and test. Chain these with `&&`, never `;`.

## Reading the code

A command's output is cut off at 30,000 characters, about 500 lines here. Find the place with `grep -n` first and print only that part, and don't print several whole files in one command. Search many files with `grep -l` or `| cut -c1-160 | head -50`: the names of all browser tests alone nearly fill a command's output, so choose the file by its name and list only its tests. The long files are `src/styles/site.css` (3,800 lines), `cloudflare/store.js`, `src/App.tsx`, `cloudflare/film.js`, `src/lib/reading/texToSpeech.ts`, `cloudflare/worker.js` and `src/lib/playback/PaperPlayer.ts` (1,200 and more each).

- `src/App.tsx` holds the library, the queue and what is open. The screens are in `src/components`, the logic in `src/lib`: `playback` (the voice), `reading` (PDF, arXiv and formulas to text), `film` (the explainer video), `annotate`, `call`, `recommend`.
- `cloudflare/worker.js` is the server and `cloudflare/store.js` its database. `server/` has its routes to the archives of papers.
- Addresses are in `src/lib/route.ts`: `#/paper/<id>`, `#/paper/<id>/read`, `#/library`, `#/challenge`.

## Changing something

- Change a thing everywhere it shows. Before you start, `grep` for every place that works out the same value (a year, a name, a count, a limit). At the end, open each screen that shows it: a card and the page behind it, Read and Watch, phone and computer. A screen where the new value stands next to the old one looks broken to the owner, so change the old one too, also when the code has a reason for it. If you do leave one, name it in your answer.
- In your answer, say only of screens you have opened that they are right.
- When a control gets a wider range or a new choice, follow the value to where it takes effect. Limits further down (`Math.max`, a list of allowed values) can undo it silently.
- Style rules for one view must name that view. Look at narrow phones (360 px), sideways (667 × 375) and a computer.
- A saved video shows the Watch view with a stand-in player, `FilmClock` in `src/components/video/film.tsx`. What the view uses of the player is listed in `ShownPlayer`. Never cast to get around that type.
- TypeScript's library is ES2022, without `findLast` and `findLastIndex` (use `at`, `filter` or a loop). Node runs the unit tests without compiling, so the files they reach import each other with `.ts` at the end and have no `enum` or `constructor(private x)`.

## Tests that prove something

- Watch a new test fail without your fix: `git stash push -- src cloudflare server`, run it, `git stash pop`. A test that passes on the old code proves nothing.
- A test that fails now and then may have found a real bug. Find out what a reader would have lost before you make the test wait longer.
- An issue is fixed when you have followed its own steps and seen the right thing, not because a commit says so.
- These tests run in Chromium. Say so when something could differ on an iPhone, and don't call it checked there.

## Looking at the app

The browser tests' helpers start the app with an empty library, stand-in services and made-up papers. No sign-in, key or server of your own is needed. Save this outside the repository, with its full path in the import:

```js
// look.mjs: npm run build && node --test --test-force-exit /tmp/look.mjs
import { browserTest } from '/path/to/smart-paper/test/browser/support/app.js';

browserTest('look', async (reader) => {
  const id = await reader.addPaper();
  const device = await reader.device(); // a phone; { desktop: true } for a computer
  const page = await device.visit(`paper/${id}`); // or library, challenge, '' for Home
  await page.waitForTimeout(500);
  await page.screenshot({ path: '/tmp/page.png' });

  const screen = await device.open(id); // reading, with screen.play(), pause(), tapSentence(), show('Watch')
  await screen.play();
  await screen.wait(1500);
  await screen.page.screenshot({ path: '/tmp/read.png' });
});
```

`screen.page.setViewportSize({ width: 844, height: 390 })` turns the phone. Other papers are in `test/browser/support/paper.js`, and `reader.services` in `server.js` there says what the AI, the voice and the archives answer.

## Git and GitHub

- The repository is public. No keys, private links, real papers or anything from the owner's library go into code, comments, tests or commits, not even for a moment.
- GitHub refuses a review request for the account that opened the pull request. Assign it instead.
- Don't wait for GitHub's checks with `sleep`. Subscribe to the pull request where you can, and end your turn.
