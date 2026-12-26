// The Worker that makes the films (wrangler.films.toml). It has no address: only the site's own Worker reaches it, by
// its binding FILMS. A Pages project can't have a Durable Object of its own, so this one stands beside it.

import { drawParts } from './filmDrawings.js';
import { FilmRoom as Room } from './filmRoom.js';

export class FilmRoom extends Room {
  constructor(ctx, env) {
    super(ctx, env, { draw: drawParts });
  }
}

export default { fetch: () => new Response('Not found', { status: 404 }) };
