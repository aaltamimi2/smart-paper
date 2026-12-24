// Sends the notes of every project to its folder in the notes repository, without the reader doing anything.
// Runs after the answer to a request has gone out: soon after something was saved, and otherwise now and then
// to catch up on what failed or was cut off.

import { GitError, syncFolder } from '../src/lib/git/github.ts';
import { notesFolder } from '../src/lib/git/notesFolder.ts';
import { filesWithSecrets, withoutSecrets } from '../src/lib/git/private.ts';
import { projectNotes } from '../src/lib/git/projectNotes.ts';
import { slug } from '../src/lib/paperName.ts';

/** Notes made close together go in one commit. A request may work on for 30 seconds after its answer. */
const QUIET_MS = 10_000;
const WAIT_MS = 12_000;
const CATCH_UP_MS = 60_000;
const BUSY_MS = 60_000;
const RETRY_MS = 10 * 60_000;
/** Marked so that notes don't start a build or a deploy */
const MESSAGE = 'Update reading notes from Smart Paper [skip ci]';

const CHANGES = /^\/api\/(?:papers\/[^/]+\/(?:notes|labs|calls|original)|papers\/[^/]+$|exchanges|projects|ask)/;

/** Only the main site has one, also before it has access */
export const hasRepository = (env) => Boolean(String(env.NOTES_REPO ?? '').trim());

/** Where notes go, from wrangler.toml, or null when the repository or the access to it is missing. */
export function notesTarget(env) {
  const repo = String(env.NOTES_REPO ?? '').trim();
  const token = String(env.GITHUB_NOTES_TOKEN ?? '').trim();
  if (!repo || !token) return null;
  const branch = String(env.NOTES_BRANCH ?? '').trim();
  const base = String(env.NOTES_FOLDER ?? '').replace(/^\/+|\/+$/g, '');
  return { repo, token, branch, base, allowPublic: String(env.NOTES_PUBLIC) === 'true', site: env.PREVIEW_ORIGIN };
}

/** One more whenever the folders are written differently, so that those already sent are too */
const FORMAT = 2;
/** Everything is sent again after one of these changed */
const keyOf = ({ repo, branch, base, allowPublic }) => `${repo}#${branch}#${base}#${allowPublic ? 'public' : 'private'}#${FORMAT}`;
const pathIn = ({ base }, folder) => (base ? `${base}/${folder}` : folder);
const webAddress = (target, kind, path) => `https://github.com/${target.repo}/${kind}/${encodeURI(target.branch || 'HEAD')}/${encodeURI(path)}`;

export const fileUrl = (target, folder, file) => webAddress(target, 'blob', `${pathIn(target, folder)}/${file}`);
/** Whether a folder has what was saved at a time */
export const isUpToDate = (target, folder, savedAt) => folder.target === keyOf(target) && folder.syncedChange >= savedAt;

/** What a notebook's places are looked up in. A whole paper is large, so only papers with something on them load. */
async function citedPapers(store, ownerId, saved) {
  const [summaries, originals] = await Promise.all([store.listPaperSummaries(ownerId), store.listOriginals(ownerId)]);
  const sources = [...saved.notes, ...saved.paperExchanges, ...saved.exchanges, ...saved.calls.flatMap((c) => [...c.turns, ...c.findings])]
    .flatMap((item) => item.sources ?? []);
  const mentioned = new Set([...saved.notes, ...saved.paperExchanges, ...saved.calls, ...sources].map((item) => item.paperId));
  const papers = [];
  for (const paper of summaries.filter((p) => saved.paperIds.includes(p.id))) {
    const [whole] = mentioned.has(paper.id) ? await store.getPapersById(ownerId, [paper.id]) : [];
    const segments = (whole?.segments ?? []).map(({ chapterTitle, pageNumber, equationLabel, figureLabel }) => ({
      chapterTitle, pageNumber, equationLabel, figureLabel,
    }));
    papers.push({ ...paper, segments, hasFile: originals.has(paper.id) });
  }
  return papers;
}

async function sendProject(store, target, project) {
  const name = slug(withoutSecrets({ name: project.name }).name, 'project');
  const names = [name, ...Array.from({ length: 30 }, (_, i) => `${name}-${i + 2}`)];
  const folder = project.folder ?? (await store.claimGitFolder(project.ownerId, project.id, names));
  const now = Date.now();
  if (!(await store.beginGitSend(project.id, now, now - BUSY_MS))) return;
  let change = 0;
  const load = async (isPublic) => {
    if (project.isGone) return {};
    const saved = await store.getProjectNotebook(project.ownerId, project.id);
    change = saved.updatedAt;
    const papers = await citedPapers(store, project.ownerId, saved);
    const files = notesFolder(withoutSecrets({ ...projectNotes(saved, papers, isPublic || target.allowPublic), site: target.site }));
    const unsafe = filesWithSecrets(files);
    if (unsafe.length) throw new GitError('other', `Nothing was sent, because ${unsafe[0]} may hold a key or an address.`);
    return files;
  };
  try {
    await syncFolder(target.token, { ...target, folder: pathIn(target, folder) }, project.id, load, MESSAGE);
    if (project.isGone) await store.forgetGitFolder(project.id);
    else await store.endGitSend(project.id, { target: keyOf(target), change });
  } catch (err) {
    // Messages of other errors could quote notes
    const error = err instanceof GitError ? err.message : 'The notes could not be sent.';
    console.error('Sending notes failed', err instanceof GitError ? err.problem : err?.name);
    await store.endGitSend(project.id, { error });
  }
}

/** Sends every project that changed and has been quiet since. */
export async function sendNotes(store, target) {
  const now = Date.now();
  const behind = await store.listBehindProjects(keyOf(target), now - QUIET_MS, now - RETRY_MS);
  const gone = await store.listGoneProjects(now - RETRY_MS);
  // One after another, since each moves the branch
  for (const project of [...gone, ...behind]) await sendProject(store, target, project);
}

let lastCatchUp = 0;

/** What to do after a request was answered, or null when there is nothing. */
export function afterRequest({ store, env, method, pathname, wait = WAIT_MS }) {
  const target = notesTarget(env);
  if (!target) return null;
  const isChange = method !== 'GET' && method !== 'HEAD' && CHANGES.test(pathname);
  if (!isChange && Date.now() - lastCatchUp < CATCH_UP_MS) return null;
  lastCatchUp = Date.now();
  return (async () => {
    if (isChange) await new Promise((resolve) => setTimeout(resolve, wait));
    await sendNotes(store, target);
  })().catch((err) => console.error('Notes could not be sent', err?.name));
}

/** For the project page: where each folder is, and how the last send went. Nothing of the access itself. */
export async function describeFolders(store, env, ownerId) {
  const target = notesTarget(env);
  if (!target) return { folders: [] };
  const folders = await store.listGitFolders(ownerId);
  return {
    folders: folders.map(({ projectId, folder, syncedAt, error }) => {
      const path = pathIn(target, folder);
      return { projectId, repo: target.repo, path, url: webAddress(target, 'tree', path), syncedAt, isPublic: target.allowPublic, ...(error ? { error } : {}) };
    }),
  };
}
