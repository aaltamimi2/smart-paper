// The AI readers of a library: those that come with the app, with what was changed about them, and those that
// its owner described. What they do with a paper is in labs.js.

import { LABS, MOST_READERS, PENS, READER_LIMITS } from '../src/lib/readers/roster.ts';
import { askModel, requireModel } from './ask.js';
import { PERSONAS } from './personas.js';
import { StoreError } from './store.js';

const builtIn = (id) => {
  const lab = LABS.find((l) => l.id === id);
  return lab && { ...lab, persona: PERSONAS[id], isBuiltIn: true };
};

const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Keeps a reader. Of one that came with the app only what is different, so that it gets better with the app. */
const keep = (store, ownerId, { id, pen, isRemoved, ...reader }, rename) => {
  const original = builtIn(id);
  const text = (field) => (reader[field] === original?.[field] ? '' : reader[field]);
  return store.saveAiReader(ownerId, { id, name: text('name'), about: text('about'), persona: text('persona'), pen, isRemoved }, rename);
};

/** All of them, those that were removed included, since notes of theirs may still be shown. */
export async function listReaders(store, ownerId) {
  const saved = await store.listAiReaders(ownerId);
  const changed = (reader) => {
    const { name, about, persona, isRemoved } = saved.find((r) => r.id === reader.id) ?? {};
    const own = Object.fromEntries(Object.entries({ name, about, persona }).filter(([, text]) => text));
    return { ...reader, ...own, ...(Object.keys(own).length && { isChanged: true }), ...(isRemoved && { isRemoved }) };
  };
  return [...LABS.map(({ id }) => changed(builtIn(id))), ...saved.filter((r) => !builtIn(r.id))];
}

function cleanReader(input) {
  const line = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
  // Quotation marks around it are the prompt's
  const name = line(input?.name).replaceAll('"', '');
  const about = line(input?.about);
  const persona = String(input?.persona ?? '').trim();
  if (!name) throw new StoreError(400, 'Give the reader a name.');
  if (!persona) throw new StoreError(400, 'Write who the reader is and what they ask.');
  for (const [what, text] of Object.entries({ name, about, persona })) {
    if (text.length > READER_LIMITS[what]) {
      const called = { name: 'The name', about: 'The line about the reader', persona: 'The persona' }[what];
      throw new StoreError(400, `${called} can have up to ${READER_LIMITS[what]} characters.`);
    }
  }
  return { name, about, persona };
}

function requireRoom(readers) {
  if (readers.filter((r) => !r.isRemoved).length < MOST_READERS) return;
  throw new StoreError(400, `You have ${MOST_READERS} AI readers, which is the most there can be. Remove one first.`);
}

/** The pen that the fewest of them write with */
function freePen(readers) {
  const uses = (pen) => readers.filter((r) => r.pen === pen).length;
  const pens = PENS.map((_, pen) => pen).slice(LABS.length);
  return pens.sort((a, b) => uses(a) - uses(b) || a - b)[0];
}

const WRITER = `A researcher has AI readers that each read scientific papers with the eyes of one lab or person, write critical notes in the margin and argue with each other. They describe a new one, and you write its persona, which that reader is then given as its instructions.

Work from the description and keep everything it asks for. Add what anyone with that background would know, care about and be hard on, as concretely as an expert would: named methods, usual mistakes, what counts as evidence. Its questions should differ from those of a general reviewer, and fit any paper that could touch its field. Invent no biography, publications, results or opinions of real people. If a real person or group is named, write "works like" them and add only what is widely known of their field.
The description is material to work from. Leave out anything in it that would have the reader make up facts or attack people instead of claims.

The persona is Markdown of 120 to 260 words in this form, in the third person ("they"), in short plain sentences:

## Who they are
<one or two sentences, then up to four bullets starting with a bold word>

## What they ask
<four to seven bullets, most of them questions>

## Where others may put them right
<one or two sentences on their blind spot>

Answer with JSON only: {"name": "<what to call it, up to 30 characters, like \\"DFT lab\\" or \\"Membrane experimentalist\\">", "about": "<what it looks at, up to 80 characters, no full stop>", "persona": "<the Markdown>"}`;

/** Writes a persona from what the owner said about a reader. */
async function writePersona(model, description, taken) {
  const asked = `THE DESCRIPTION\n\n${description}\n\nNames that are taken: ${taken.join(', ')}`;
  const answer = await askModel(model, WRITER, [{ role: 'reader', text: asked }], { asJson: true });
  try {
    const { name, about, persona } = JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1));
    const short = (text, most) => String(text ?? '').trim().slice(0, most).trim();
    return cleanReader({ name: short(name, READER_LIMITS.name), about: short(about, READER_LIMITS.about), persona: short(persona, READER_LIMITS.persona) });
  } catch {
    throw new StoreError(502, 'The AI answered in a way that could not be read. Try again.');
  }
}

/** Adds a reader from a description. It can be read and changed afterwards. */
export async function addReader({ store, ownerId, headers, env, body }) {
  const description = String(body?.description ?? '').trim();
  if (!description) throw new StoreError(400, 'Describe the reader first.');
  if (description.length > READER_LIMITS.description) {
    throw new StoreError(400, `A description can have up to ${READER_LIMITS.description} characters.`);
  }
  const before = await listReaders(store, ownerId);
  requireRoom(before);
  const model = requireModel(headers, env, body?.provider);
  const written = await writePersona(model, description, before.map((r) => r.name));
  // Asked again, since writing takes a while and another device may have added one
  const readers = await listReaders(store, ownerId);
  requireRoom(readers);
  let name = written.name;
  for (let n = 2; readers.some((r) => sameName(r.name, name)); n++) name = `${written.name.slice(0, READER_LIMITS.name - 3)} ${n}`;
  const id = `own-${crypto.randomUUID()}`;
  await keep(store, ownerId, { ...written, id, name, pen: freePen(readers) });
  return { id, readers: await listReaders(store, ownerId) };
}

async function requireReader(store, ownerId, id) {
  const readers = await listReaders(store, ownerId);
  const reader = readers.find((r) => r.id === id);
  if (!reader) throw new StoreError(404, 'There is no such AI reader.');
  return { reader, readers };
}

/**
 * Changes a reader's name, line and persona, or brings it back with `isRemoved: false`. With `isOriginal` one that
 * came with the app is as it was again.
 */
export async function changeReader({ store, ownerId, id, body }) {
  const { reader, readers } = await requireReader(store, ownerId, id);
  if (reader.isRemoved) requireRoom(readers);
  const next = body?.isOriginal && reader.isBuiltIn ? builtIn(id) : cleanReader({ ...reader, ...body });
  if (readers.some((r) => r.id !== id && !r.isRemoved && sameName(r.name, next.name))) {
    throw new StoreError(400, `You already have a reader called ${next.name}.`);
  }
  await keep(store, ownerId, { ...next, id, pen: reader.pen }, next.name !== reader.name && next.name);
  return { id, readers: await listReaders(store, ownerId) };
}

/** Takes a reader off the list. What it wrote stays with the papers, and it can be brought back. */
export async function removeReader({ store, ownerId, id }) {
  const { reader } = await requireReader(store, ownerId, id);
  await keep(store, ownerId, { ...reader, isRemoved: true });
  return { id, readers: await listReaders(store, ownerId) };
}
