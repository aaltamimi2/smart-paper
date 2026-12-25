import type { ExchangeSource, PaperDocument } from '../../types/paper';
import { CALL_MODEL, type CallFinding, type CallPlace, type CallTurn, type PaperCall } from '../../types/call';
import { isNoSignal } from '../noSignal';
import type { Reading } from '../playback/PaperPlayer';
import { splitWords } from '../playback/speechChunks';
import { commandIn, sourcesIn, spokenPart } from './answers';
import { CallRecord, newCall, type RecordContext } from './CallRecord';
import { isEcho, keytermsOf, transcribe } from './hear';
import { describeMicFailure, Microphone } from './mic';
import { captionOf, isTable, tableForModel } from '../../../server/tableText.js';
import { passageLabel, passageText } from './passages';
import { nowNote, TALK_TOOLS, talkHistory, talkInstructions } from './prompts';
import { argumentsOf, think, type Message, type ToolCall } from './think';
import { takeSentences, Voice, type CallVoice } from './voice';

const MAX_ROUNDS = 4;
/** Time to say more before the reading carries on */
const GO_ON_AFTER_MS = 700;
/** Words of the reading that the microphone can still pick up */
const ECHO_WORDS = 45;
const FIRST_RETRY_MS = 5000;
const LAST_RETRY_MS = 30_000;

export interface Spot {
  segmentIndex: number;
  wordIndex: number;
  /** What the explainer film showed and said then, when that was on instead of the reading */
  stage?: string;
}

export interface NoteToSave {
  spot: Spot;
  note: string;
  /** What was said, word for word */
  said?: string;
  /** Changes an earlier note of this call */
  id?: string;
  by?: 'ai';
  forAgents?: boolean;
  sources?: ExchangeSource[];
}

/** The open paper and what belongs to it */
export interface CallPaper {
  paper: PaperDocument;
  /** The reading, or the explainer film that is on instead */
  player: Reading;
  film?: {
    /** What is on the stage and what was just said, for the language model */
    describe: () => string;
    /** The last words of the narrator, at most this many */
    heard: (most: number) => string;
  };
  /** Calls about this paper from before, once the library has sent them */
  earlier: () => PaperCall[];
  /** The reader's notes in this paper as text */
  notes: () => string;
  /** Resolves to the note's id, or to null when notes can't be kept here */
  saveNote: (note: NoteToSave, callId: string) => Promise<string | null>;
  /** Where a note for the coding agents is now, in a sentence */
  whereIs: (noteId: string) => Promise<string>;
  /** A figure as a data address */
  picture: (assetKey: string) => Promise<string | null>;
  record: Omit<RecordContext, 'paper' | 'onFound'>;
}

export interface CallSnapshot {
  state: 'connecting' | 'listening' | 'hearing' | 'thinking' | 'speaking';
  /** The last words of either side */
  caption: { by: 'user' | 'assistant'; text: string } | null;
  isMuted: boolean;
  /** False when a button has to be held or tapped to talk */
  handsFree: boolean;
  notice: string | null;
  /** 0 to 1 */
  level: number;
  call: PaperCall;
}

/**
 * A voice call about the open paper. The reading waits while someone talks, and goes on from the same word:
 * the player is only paused and started again, never moved, unless the reader asks for another place.
 */
export class CallSession {
  private listeners = new Set<() => void>();
  private snapshot: CallSnapshot;
  private record: CallRecord;
  private readonly mic: Microphone;
  private readonly voice: Voice;
  private keyterms: string[];
  private unwatch = () => {};

  /** The reading was going when it had to wait, so it carries on afterwards */
  private goesOn = false;
  private goTo: number | null = null;
  /** The next change of the player is ours, and not the reader pressing a button */
  private isOurs = false;
  private goOnTimer = 0;

  /** Where the reading was when the reader started to talk */
  private spot: Spot;
  private saidBefore = '';
  private isHearing = false;
  /** Pieces of what is being said, on their way to becoming text */
  private pieces: Blob[] = [];
  private texts: Promise<string>[] = [];
  private understanding = 0;
  private echoes = 0;

  private reply: AbortController | null = null;
  /** Keeps what the model has written so far, for when it is talked over */
  private keepWritten: () => void = () => {};
  /** Notes of this call for the coding agents */
  private readonly agentNotes = new Set<string>();
  private news: CallFinding[] = [];
  private isOver = false;

  /** What was said or asked without a signal. It goes out when there is one again. */
  private unheard: { pieces: Blob[]; spot: Spot; saidBefore: string } | null = null;
  private unanswered: { turn: CallTurn; spot: Spot } | null = null;
  private retryTimer = 0;
  private retryWait = FIRST_RETRY_MS;

  constructor(private open: CallPaper) {
    this.record = this.newRecord();
    this.spot = this.here();
    this.keyterms = keytermsOf(open.paper);
    this.snapshot = {
      state: 'connecting',
      caption: null,
      isMuted: false,
      handsFree: true,
      notice: null,
      level: 0,
      call: this.record.call,
    };
    this.voice = new Voice({
      headers: () => this.open.record.headers(),
      voice: () => this.speaksWith(),
      onSentence: (text) => this.update({ state: this.isHearing ? 'hearing' : 'speaking', caption: { by: 'assistant', text } }),
    });
    this.mic = new Microphone({
      onStart: () => this.startedTalking(),
      onSpeech: (wav, isLast) => this.heardSpeech(wav, isLast),
      onNothing: () => {
        this.isHearing = false;
        this.pieces = [];
        this.texts = [];
        this.wasNothing();
      },
      onLevel: (level) => this.update({ level }),
      onAvailable: (available) =>
        this.update({ notice: available ? null : 'Your phone has paused the microphone. It comes back when you open Smart Paper again.' }),
    });
  }

  /** Asked for every sentence, since the call can move on to another paper */
  speaksWith: () => CallVoice = () => ({ voiceId: '' });

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = (): CallSnapshot => this.snapshot;

  private update(patch: Partial<CallSnapshot>): void {
    this.mic.turns.overVoice = this.voice.isTalking || this.open.player.getSnapshot().isPlaying;
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach((fn) => fn());
  }

  /* ----------------------------------------------- starting and ending */

  /** Call this from a tap. Rejects with a message for the reader when there is no microphone. */
  async start(): Promise<void> {
    const wasPlaying = this.open.player.getSnapshot().isPlaying;
    this.voice.unlock();
    this.watchPlayer();
    try {
      await this.mic.start();
    } catch (err) {
      this.unwatch();
      this.isOver = true;
      throw new Error(describeMicFailure(err));
    }
    if (this.isOver) return this.mic.stop();
    // Turning on the microphone makes some phones pause what is playing
    if (wasPlaying) this.ours(() => this.open.player.play());
    this.update({ state: 'listening' });
    document.addEventListener('visibilitychange', this.cameBack);
    window.addEventListener('online', this.sendHeld);
  }

  end(): void {
    if (this.isOver) return;
    this.isOver = true;
    document.removeEventListener('visibilitychange', this.cameBack);
    window.removeEventListener('online', this.sendHeld);
    window.clearTimeout(this.retryTimer);
    window.clearTimeout(this.goOnTimer);
    this.unwatch();
    this.stopAnswer();
    this.mic.stop();
    if (this.goesOn) this.open.player.play();
    void this.record.end();
  }

  /** The queue moved on to another paper. The call goes along, with a record of its own. */
  moveTo(open: CallPaper): void {
    if (this.isOver) return;
    this.stopAnswer();
    void this.record.end();
    this.unheard = null;
    this.unanswered = null;
    this.pieces = [];
    this.texts = [];
    this.open = open;
    this.spot = this.here();
    this.goesOn = false;
    this.goTo = null;
    this.news = [];
    this.keyterms = keytermsOf(open.paper);
    this.record = this.newRecord();
    this.watchPlayer();
    this.update({ call: this.record.call, caption: null, state: this.isHearing ? 'hearing' : 'listening' });
  }

  /** The reader went from the paper to its film, or back. The call goes on, and minds the other voice from now on. */
  follow(open: CallPaper): void {
    if (this.isOver) return;
    window.clearTimeout(this.goOnTimer);
    this.open = open;
    this.goesOn = false;
    this.goTo = null;
    this.watchPlayer();
    this.settle();
  }

  private newRecord(): CallRecord {
    const { open } = this;
    const { paper, record } = open;
    let isKept = false;
    const made: CallRecord = new CallRecord(newCall(paper), {
      ...record,
      paper,
      onChange: (call) => {
        // An empty call leaves no trace
        isKept ||= call.turns.length > 0;
        if (isKept) record.onChange(call);
        if (!this.isOver && this.record === made) this.update({ call });
      },
      onFound: (finding) => this.found(made, finding, open),
    });
    return made;
  }

  private cameBack = (): void => {
    if (!document.hidden) this.mic.wake();
  };

  /* --------------------------------------------------------- controls */

  toggleMute = (): void => {
    const isMuted = !this.snapshot.isMuted;
    this.mic.muted = isMuted;
    this.update({ isMuted });
  };

  setHandsFree = (handsFree: boolean): void => {
    this.mic.handsFree = handsFree;
    this.echoes = 0;
    this.update({ handsFree, notice: null });
  };

  /** For talking by button. */
  startTalking = (): void => {
    this.voice.unlock();
    this.mic.startTalking();
  };
  stopTalking = (): void => this.mic.stopTalking();

  dismissNotice = (): void => this.update({ notice: null });

  /** Something typed during the call */
  type = (text: string, askedAt: number): void => {
    const { segmentIndex, wordIndex } = this.open.player.getSnapshot();
    this.wait();
    this.takeTurn(text.trim(), 'text', { segmentIndex: askedAt, wordIndex: askedAt === segmentIndex ? wordIndex : 0, stage: this.open.film?.describe() });
  };

  /* ------------------------------------------------------ the reading */

  private ours(change: () => void): void {
    this.isOurs = true;
    change();
    this.isOurs = false;
  }

  private watchPlayer(): void {
    this.unwatch();
    const { player } = this.open;
    let { isPlaying, segmentIndex } = player.getSnapshot();
    this.unwatch = player.subscribe(() => {
      const now = player.getSnapshot();
      const started = now.isPlaying && !isPlaying;
      const movedOn = now.segmentIndex !== segmentIndex;
      isPlaying = now.isPlaying;
      segmentIndex = now.segmentIndex;
      this.mic.turns.overVoice = isPlaying || this.voice.isTalking;
      // Pressing play during an answer means: enough, read on
      if (started && !this.isOurs) this.cutShort();
      if (movedOn && isPlaying) this.tellNews();
    });
  }

  /** The reading stops where it is until everybody is done talking. */
  private wait(): void {
    window.clearTimeout(this.goOnTimer);
    const { player } = this.open;
    if (!player.getSnapshot().isPlaying) return;
    this.goesOn = true;
    this.ours(() => player.pause());
  }

  private get isBusy(): boolean {
    return this.isHearing || this.understanding > 0 || this.reply !== null || this.voice.isTalking;
  }

  /** Everybody is done talking. The reading carries on after a moment, in which more can be said. */
  private settle(): void {
    if (this.isBusy || this.isOver) return;
    this.update({ state: 'listening' });
    if (this.news.length && !this.goesOn) return this.tellNews();
    window.clearTimeout(this.goOnTimer);
    this.goOnTimer = window.setTimeout(() => {
      if (this.isBusy || this.isOver) return;
      const { player } = this.open;
      const { goTo, goesOn } = this;
      this.goTo = null;
      this.goesOn = false;
      this.ours(() => {
        if (goTo !== null) player.seekTo(goTo);
        if (goesOn) player.play();
      });
    }, GO_ON_AFTER_MS);
  }

  private cutShort(): void {
    window.clearTimeout(this.goOnTimer);
    this.goesOn = false;
    this.goTo = null;
    this.stopAnswer();
    if (!this.isHearing) this.update({ state: 'listening' });
  }

  /* --------------------------------------------------------- listening */

  private startedTalking(): void {
    const { player, film } = this.open;
    if (!this.isHearing && this.pieces.length === 0) {
      this.spot = this.here();
      const { segmentIndex, wordIndex } = this.spot;
      const reading = film ? film.heard(ECHO_WORDS) : this.readBefore(segmentIndex, wordIndex);
      this.saidBefore = this.voice.isTalking ? this.voice.recent : player.getSnapshot().isPlaying ? reading : '';
    }
    this.isHearing = true;
    this.wait();
    // It may only be a cough, so the voice waits and an answer in the making goes on
    this.voice.pause();
    this.update({ state: 'hearing', notice: null });
  }

  private here(): Spot {
    const { segmentIndex, wordIndex } = this.open.player.getSnapshot();
    return { segmentIndex, wordIndex, stage: this.open.film?.describe() };
  }

  private readBefore(segmentIndex: number, wordIndex: number): string {
    const spoken = (i: number) => splitWords(this.open.paper.segments[i]?.spokenText ?? '');
    return [...spoken(segmentIndex - 1), ...spoken(segmentIndex).slice(0, Math.max(0, wordIndex) + 4)].slice(-ECHO_WORDS).join(' ');
  }

  private heardSpeech(wav: Blob, isLast: boolean): void {
    this.pieces.push(wav);
    const text = this.write(wav);
    // Its failure is looked at when all has been said
    text.catch(() => {});
    this.texts.push(text);
    if (!isLast) return;
    this.isHearing = false;
    const { pieces, texts, spot, saidBefore } = this;
    this.pieces = [];
    this.texts = [];
    this.understand(texts, { pieces, spot, saidBefore });
  }

  private write = (wav: Blob): Promise<string> => transcribe(wav, this.keyterms, this.open.record.headers());

  private understand(texts: Promise<string>[], said: { pieces: Blob[]; spot: Spot; saidBefore: string }): void {
    this.update({ state: 'thinking' });
    this.understanding += 1;
    const { paper } = this.open;
    const go = (on: () => void) => {
      this.understanding -= 1;
      if (this.isOver) return;
      if (this.open.paper.id === paper.id) return on();
      // It was about a place in that paper
      this.update({ notice: 'Another paper was opened before you were understood. Please say it again.' });
      this.wasNothing();
    };
    void Promise.all(texts).then(
      (all) => go(() => this.understood(all.join(' ').trim(), said.spot, said.saidBefore)),
      (err) => go(() => {
        if (isNoSignal(err)) {
          // Said in several goes, it is still one thing to answer
          const before = this.unheard;
          this.unheard = before ? { ...before, pieces: [...before.pieces, ...said.pieces] } : said;
          this.waitForSignal();
        } else this.update({ notice: err instanceof Error ? err.message : 'What you said could not be understood.' });
        this.wasNothing();
      })
    );
  }

  private waitForSignal(): void {
    this.update({ notice: 'No signal. Your question is kept, and gets its answer when the signal is back.' });
    window.clearTimeout(this.retryTimer);
    // A phone with one bar says it is online all the time
    this.retryTimer = window.setTimeout(this.sendHeld, this.retryWait);
    this.retryWait = Math.min(this.retryWait * 2, LAST_RETRY_MS);
  }

  private sendHeld = (): void => {
    const { unheard, unanswered } = this;
    if (this.isOver || !(unheard || unanswered)) return;
    window.clearTimeout(this.retryTimer);
    if (this.isBusy || !navigator.onLine) {
      this.retryTimer = window.setTimeout(this.sendHeld, this.retryWait);
      return;
    }
    this.update({ notice: null });
    if (unheard) {
      this.unheard = null;
      this.understand(unheard.pieces.map(this.write), unheard);
    } else if (unanswered) {
      this.unanswered = null;
      this.respond(unanswered.turn, unanswered.spot);
    }
  };

  private wasNothing(): void {
    if (this.isHearing || this.understanding > 0 || this.isOver) return;
    this.voice.resume();
    this.update({ state: this.voice.isTalking ? 'speaking' : this.reply ? 'thinking' : 'listening' });
    this.settle();
  }

  private understood(text: string, spot: Spot, saidBefore: string): void {
    this.retryWait = FIRST_RETRY_MS;
    if (!text) {
      this.mic.turns.distrust();
      this.update({ notice: 'I didn’t catch that. Please say it again.' });
      return this.wasNothing();
    }
    if (saidBefore && isEcho(text, saidBefore)) {
      this.mic.turns.distrust();
      this.echoes += 1;
      if (this.echoes >= 3 && this.snapshot.handsFree) {
        this.setHandsFree(false);
        this.update({ notice: 'Your microphone keeps picking up the paper. Tap Talk to speak, or put on headphones.' });
      }
      return this.wasNothing();
    }
    this.mic.turns.trust();
    this.echoes = 0;
    const command = commandIn(text);
    if (command) {
      this.update({ caption: { by: 'user', text } });
      this.stopAnswer();
      this.goesOn = command === 'continue';
      // A voice that was cut off takes a moment to end, and nothing goes on before it has
      void this.voice.finished().then(() => this.settle());
      return;
    }
    this.takeTurn(text, 'voice', spot);
  }

  /* --------------------------------------------------------- answering */

  private placeOf({ segmentIndex, wordIndex }: Spot): CallPlace | undefined {
    const segment = this.open.paper.segments[segmentIndex];
    if (!segment) return undefined;
    return {
      segmentId: segment.id,
      segmentIndex,
      word: Math.max(0, wordIndex),
      label: passageLabel(segment),
      quote: isTable(segment) ? captionOf(segment) : passageText(segment),
    };
  }

  private stopAnswer(): void {
    if (this.reply) this.keepWritten();
    this.reply?.abort();
    this.reply = null;
    this.voice.stop();
  }

  private takeTurn(text: string, via: CallTurn['via'], spot: Spot): void {
    if (!text) return;
    this.stopAnswer();
    this.unanswered = null;
    this.respond(this.record.addTurn({ role: 'user', via, text, place: this.placeOf(spot) }), spot);
  }

  private respond(turn: CallTurn, spot: Spot): void {
    this.update({ state: this.isHearing ? 'hearing' : 'thinking', caption: { by: 'user', text: turn.text }, notice: null });
    const reply = new AbortController();
    this.reply = reply;
    void this.answer(turn, spot, reply.signal)
      .catch((err) => {
        if (reply.signal.aborted) return;
        if (isNoSignal(err)) {
          this.unanswered = { turn, spot };
          this.waitForSignal();
        } else this.update({ notice: err instanceof Error ? err.message : 'The AI could not answer.' });
      })
      .finally(() => {
        if (this.reply !== reply) return;
        this.reply = null;
        this.settle();
      });
  }

  private async answer(turn: CallTurn, spot: Spot, signal: AbortSignal): Promise<void> {
    const { paper, earlier, notes, record } = this.open;
    const own = this.record;
    const heard = splitWords(paper.segments[spot.segmentIndex]?.spokenText ?? '').slice(0, spot.wordIndex + 1).slice(-25).join(' ');
    const messages: Message[] = [
      { role: 'system', content: talkInstructions(paper, notes(), earlier()) },
      ...talkHistory(own.call.turns.slice(0, own.call.turns.findIndex((t) => t.id === turn.id))),
      { role: 'user', content: `${nowNote(paper, own.call, spot.segmentIndex, heard, spot.stage)}\n\n${turn.text}` },
    ];

    let saidSomething = false;
    /** The last answer, whose end may never be heard */
    let answered: CallTurn | null = null;
    for (let round = 0; round < MAX_ROUNDS; round++) {
      let sent = 0;
      let written = '';
      let isKept = false;
      const speak = (isDone: boolean) => {
        const spoken = spokenPart(written);
        const { sentences, rest } = takeSentences(spoken.slice(sent), isDone);
        sent = spoken.length - rest.length;
        for (const s of sentences) this.voice.say(s);
      };
      const keep = (interrupted: boolean) => {
        const text = spokenPart(written).trim();
        if (!text || isKept) return;
        isKept = true;
        saidSomething = true;
        const sources = sourcesIn(written, paper);
        answered = own.addTurn({ role: 'assistant', via: 'voice', text, model: CALL_MODEL, ...(sources.length ? { sources } : {}), ...(interrupted ? { interrupted } : {}) });
      };
      this.keepWritten = () => keep(true);
      const message = await think({
        messages,
        tools: TALK_TOOLS,
        effort: 'minimal',
        maxTokens: 3000,
        conversation: own.call.id,
        headers: record.headers(),
        signal,
        onText: (answer) => {
          if (signal.aborted) return;
          written = answer;
          speak(false);
        },
      }).catch((err) => {
        if (!signal.aborted) keep(true);
        throw err;
      });
      if (signal.aborted) return;
      speak(true);
      keep(false);
      this.keepWritten = () => answered && own.changeTurn(answered.id, { interrupted: true });

      const calls = message.tool_calls ?? [];
      messages.push(message);
      let needsMore = false;
      for (const call of calls) {
        const { content, picture, isSilent } = await this.use(call, turn, spot, own);
        messages.push({ role: 'tool', tool_call_id: call.id, content });
        if (picture) messages.push({ role: 'user', content: [{ type: 'text', text: 'The picture you asked for:' }, { type: 'image_url', image_url: { url: picture } }] });
        if (!isSilent) needsMore = true;
      }
      // Once something was said, a saved note or started work needs no second answer
      if (signal.aborted || !calls.length || (saidSomething && !needsMore)) break;
    }
    await this.voice.finished();
  }

  private async use(
    call: ToolCall,
    turn: CallTurn,
    spot: Spot,
    own: CallRecord
  ): Promise<{ content: string; picture?: string; isSilent?: boolean }> {
    const args = argumentsOf(call);
    const { paper, picture, saveNote, whereIs } = this.open;
    const passage = Number.isInteger(args.passage) ? paper.segments[args.passage as number] : undefined;
    switch (call.function.name) {
      case 'save_note': {
        const note = String(args.note ?? '').trim() || turn.text;
        const at = passage ? { segmentIndex: args.passage as number, wordIndex: 0 } : spot;
        const forAgents = args.for_agents === true;
        const earlier = own.call.turns.find((t) => t.noteId && t.noteId === args.replaces)?.noteId;
        // A thought in the margin stays one
        const replaces = earlier && this.agentNotes.has(earlier) === forAgents ? earlier : undefined;
        try {
          const id = await saveNote({ spot: at, note, said: turn.text, id: replaces, ...(forAgents ? { forAgents, by: 'ai' as const } : {}) }, own.call.id);
          if (!id) return { content: 'Notes can’t be kept for this paper.' };
          own.changeTurn(turn.id, { noteId: id });
          if (forAgents) {
            this.agentNotes.add(id);
            return { content: `Saved as note ${id}. ${await whereIs(id).catch(() => 'Where it went is not known yet.')}` };
          }
          return { content: `Saved as note ${id}.`, isSilent: true };
        } catch {
          this.update({ notice: 'Your note could not be saved in the paper. It is kept with this call.' });
          return { content: 'The note could not be saved.' };
        }
      }
      case 'start_background_work': {
        const request = String(args.request ?? '').trim();
        if (!request) return { content: 'Say what to find out.' };
        own.startWork({ kind: args.kind === 'analysis' ? 'analysis' : 'literature', request, turnId: turn.id, place: turn.place });
        return { content: 'Started. The result is announced later.', isSilent: true };
      }
      case 'control_reading':
        if (args.action === 'pause') this.goesOn = false;
        else if (args.action === 'go_to' && !passage) return { content: 'There is no such passage.' };
        else {
          if (args.action === 'go_to') this.goTo = args.passage as number;
          this.goesOn = true;
        }
        return { content: 'Done.', isSilent: true };
      case 'look_at_figure': {
        // Numbers read off a picture can be wrong, so a table that has its text comes as text
        if (passage?.table) return { content: tableForModel(passage) };
        const url = passage?.assetKey ? await picture(passage.assetKey).catch(() => null) : null;
        return url
          ? {
              content: `The picture follows.${passage && isTable(passage) ? ' The app could not read the cells of this table. Say what it shows, but give no numbers from it: tell them to check those on the page.' : ''}`,
              picture: url,
            }
          : { content: 'There is no picture of this. Go by its caption.' };
      }
      default:
        return { content: 'There is no such tool.' };
    }
  }

  /* --------------------------------------------------- background work */

  private found(record: CallRecord, finding: CallFinding, open: CallPaper): void {
    if (finding.status === 'done' && finding.place) {
      const spot = { segmentIndex: finding.place.segmentIndex, wordIndex: finding.place.word };
      open.saveNote({ spot, note: finding.headline, by: 'ai', sources: finding.sources }, record.call.id).catch(() => {});
    }
    if (this.isOver || record !== this.record) return;
    this.news.push(finding);
    // While the paper is being read, the news waits for the end of the passage
    if (!this.open.player.getSnapshot().isPlaying) this.tellNews();
  }

  private tellNews(): void {
    if (this.isBusy || this.isOver) return;
    const finding = this.news.shift();
    if (!finding) return;
    this.wait();
    const text = finding.status === 'done' ? `Your check is back. ${finding.headline}` : `One check could not be finished: ${finding.request}`;
    this.record.addTurn({ role: 'assistant', via: 'voice', text, model: CALL_MODEL, findingId: finding.id });
    const { sentences } = takeSentences(text, true);
    sentences.forEach((s) => this.voice.say(s));
    void this.voice.finished().then(() => this.settle());
  }
}
