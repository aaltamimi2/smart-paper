// The room a film is made in, a Durable Object of Cloudflare: one per paper, which works on when the app is closed.
// A request can't do that, because Cloudflare ends it half a minute after the app is gone.

import { takeFilmStep } from './film.js';
import { createCloudflareStore, StoreError } from './store.js';

/** How long somebody who asks waits for news */
const NEWS_MS = 25_000;
/** Before it goes on when an AI can't be reached, in case nobody is there to try again. After the last one it gives up. */
const RESTS_MS = [20_000, 60_000, 120_000];
/** Cloudflare ends an alarm after 15 minutes. What has begun takes up to 2, and a rest as long. After this long, the next one goes on. */
const LONGEST_RUN_MS = 10 * 60_000;
/** Answers that a film may take: 50 to 150 are usual. One that never ends would cost money for nothing. */
const MOST_STEPS = 500;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class FilmRoom {
  /**
   * The film that is being made: whose it is, for which paper, and the AI with its key. The key is never written down,
   * so when the room is closed on the way, as with a new version, the film goes on once the app asks for it again.
   */
  #job = null;
  /** Why the last one stopped, until somebody has heard it */
  #failure = null;
  /** Those who wait for news */
  #waiting = new Set();

  /** `draw` makes the drawings, as in filmDrawings.js. The others are for tests. */
  constructor(ctx, env, { draw, takeStep = takeFilmStep, newsMs = NEWS_MS, restsMs = RESTS_MS, runMs = LONGEST_RUN_MS } = {}) {
    Object.assign(this, { ctx, env, draw, takeStep, newsMs, restsMs, runMs });
  }

  /** Starts the film if it isn't being made, and answers when there is news of it: `{ state }`, or `{ error, status }`. Empty when there was none for a while. */
  async fetch(request) {
    const order = await request.json();
    if (this.#failure) {
      const failure = this.#failure;
      this.#failure = null;
      return Response.json(failure);
    }
    // Whoever has no key can follow a film, but not start one
    if (!this.#job && !order.model) return Response.json({ needsKey: true });
    const news = this.#news();
    if (!this.#job) {
      this.#job = { ...order, steps: 0 };
      await this.ctx.storage.setAlarm(Date.now()).catch((err) => {
        this.#job = null;
        throw err;
      });
    }
    return Response.json(await news);
  }

  #news() {
    return new Promise((resolve) => {
      const hear = (news) => {
        clearTimeout(timer);
        this.#waiting.delete(hear);
        resolve(news);
      };
      const timer = setTimeout(hear, this.newsMs, {});
      this.#waiting.add(hear);
    });
  }

  #tell(news) {
    for (const hear of [...this.#waiting]) hear(news);
  }

  #stop(news) {
    this.#job = null;
    if (news.error && !this.#waiting.size) this.#failure = news;
    this.#tell(news);
  }

  /** Called by Cloudflare. It keeps the room open for as long as this runs. */
  async alarm() {
    const job = this.#job;
    if (!job) return;
    const { steps: _, ...order } = job;
    const store = createCloudflareStore(this.env);
    const end = Date.now() + this.runMs;
    let rests = 0;
    while (Date.now() < end) {
      if (job.steps++ >= MOST_STEPS) return this.#stop({ status: 502, error: 'It takes much longer than it should. What is done so far is kept.' });
      try {
        const state = await this.takeStep({
          store,
          ...order,
          draw: this.draw,
          goesOn: () => Date.now() < end && job.steps++ < MOST_STEPS,
          tell: (state) => {
            rests = 0;
            this.#tell({ state });
          },
        });
        // Without either, the paper or its film was deleted in the meantime
        if (state.film || !state.progress) return this.#stop({ state });
        this.#tell({ state });
        rests = 0;
      } catch (err) {
        const isKnown = err instanceof StoreError;
        if (!isKnown) console.error('A step of a film failed', err);
        if ((isKnown && !err.isChance) || rests >= this.restsMs.length) {
          return this.#stop({ status: isKnown ? err.status : 500, error: isKnown ? err.message : 'The server had a problem. What is done so far is kept.' });
        }
        await sleep(this.restsMs[rests++]);
      }
    }
    await this.ctx.storage.setAlarm(Date.now());
  }
}
