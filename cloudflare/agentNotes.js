// Notes that the reader asks the AI to leave for their coding agents, in a chat about a paper or a project.
// The model only writes the words. This saves the note, and it alone says what became of it.

import { cleanText } from '../src/lib/git/private.ts';
import { AGENTS_FILE } from '../src/lib/git/notesFolder.ts';
import { isForEveryone } from '../src/lib/git/projectNotes.ts';
import { readQuestion } from '../src/lib/question.ts';
import { answerNote } from '../src/lib/reader/notes.ts';
import { fileUrl, hasRepository, isUpToDate, notesTarget } from './notesSync.js';

const NOTE = /<for-agents>([\s\S]*?)(?:<\/for-agents>|$)/i;
/** How many of a paper's latest notes for agents the model is told about */
const TOLD = 5;

/** For the model's instructions. `sending` is what became of earlier notes. */
export const agentNoteRules = (sending) => `NOTES FOR CODING AGENTS
The reader has coding agents that read their notes in a GitHub repository. Only when the reader asks to leave something for their agents, their project or its repository, to test or look into later, end your answer with that note, in exactly this form:
<for-agents>
The note
</for-agents>
- Write it for someone who has not seen this conversation: what to find out or test and why, the method, numbers, conditions and formulas it rests on, and what to report back. Take all of that from the text here, and say what is still open instead of guessing. The passage goes along by itself.
- Before it, write one sentence that says what the note asks. The app saves the note, sends it and shows the reader how that went, so don't say that it is saved, added or sent.
- That is all you can do outside this conversation. Never say that you did anything else, such as changing code, files or a repository.
- If the reader asks what became of a note, go by this alone: ${sending}`;

/** Takes the note out of an answer. */
export function splitAnswer(text) {
  const note = NOTE.exec(text)?.[1].trim() ?? '';
  const rest = text.replace(NOTE, '').trim();
  if (!note) return { answer: rest || text, note: '' };
  return { answer: rest || 'This is the note for your coding agents.', note };
}

/** Saves what an answer leaves for the agents, at the words that were asked about. Gives null when that fails. */
export async function saveAgentNote(store, ownerId, paper, asked, note) {
  const { question, segmentIndex, sources, exchangeId, projectId } = asked;
  try {
    const { quote, place } = paper.segments?.length ? answerNote(paper, { question, answer: note, segmentIndex }) : { quote: '' };
    return await store.saveNote(ownerId, paper.id, crypto.randomUUID(), {
      quote, place, note, by: 'ai', said: readQuestion(question).question, sources, forAgents: true, exchangeId, projectId, edition: paper.edition,
    });
  } catch (err) {
    console.error('A note for the agents could not be saved', err?.name);
    return null;
  }
}

/** The words that were not saved stay with the answer, and it says so. */
export const withUnsavedNote = (answer, note) =>
  `${answer}\n\n**The note could not be saved.** Ask again to try once more. It would have said:\n\n${note}`;

const SENT = 'sent';

/** What became of notes for agents, in the order given: { state, text, url? } each. */
export async function sendingOf(store, env, ownerId, notes) {
  if (!notes.length) return [];
  const target = notesTarget(env);
  const [projects, folders, papers] = await Promise.all([
    store.listProjects(ownerId),
    target ? store.listGitFolders(ownerId) : [],
    target?.allowPublic ? store.listPaperSummaries(ownerId) : [],
  ]);
  return notes.map((note) => {
    const around = projects.filter((p) => p.paperIds.includes(note.paperId));
    if (!around.length) {
      return { state: 'nowhere', text: 'Saved in the app, but not on GitHub: this paper is in no project. Put it in one, and the note goes there.' };
    }
    if (!hasRepository(env)) return { state: 'elsewhere', text: 'Saved in the app. Only the main site sends notes to GitHub.' };
    if (!target) return { state: 'off', text: 'Saved in the app, but not on GitHub yet: the app has no access to it. It goes there once that is set up.' };
    if (cleanText(note.note) !== note.note && cleanText(note.note).startsWith('[Not sent')) {
      return { state: 'held', text: 'Saved in the app, but kept out of GitHub: something in it looks like a key or a private link.' };
    }
    const open = target.allowPublic ? around.filter((p) => isForEveryone(note, p, papers)) : around;
    if (!open.length) {
      return { state: 'held', text: 'Saved in the app, but kept out of GitHub, which is public: it draws on a Word document of yours, or on a paper outside the project.' };
    }
    const results = open.map((project) => {
      const folder = folders.find((f) => f.projectId === project.id);
      const url = folder && fileUrl(target, folder.folder, AGENTS_FILE);
      if (folder && isUpToDate(target, folder, note.updatedAt)) return { state: SENT, text: `On GitHub, with the notes of “${project.name}”.`, url };
      if (folder?.error) return { state: 'failed', text: `Saved in the app, but not on GitHub yet: ${folder.error} It is tried again later.` };
      return { state: 'waiting', text: 'Saved in the app, and on its way to GitHub.' };
    });
    return results.find((r) => r.state === SENT) ?? results.find((r) => r.state === 'failed') ?? results[0];
  });
}

/** The same for the model, about the latest notes. */
export async function sendingForModel(store, env, ownerId, notes) {
  const latest = notes.filter((n) => n.forAgents).slice(-TOLD);
  if (!latest.length) return 'no note has been left for the agents here yet.';
  const states = await sendingOf(store, env, ownerId, latest);
  return latest.map((n, i) => `\n  "${n.note.replace(/\s+/g, ' ').slice(0, 120)}…": ${states[i].text}`).join('');
}
