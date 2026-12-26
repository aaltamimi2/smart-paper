// The rooms that films are made in, on this machine: Cloudflare's Durable Objects as the worker sees them.

import { FilmRoom } from '../../cloudflare/filmRoom.js';

/**
 * The binding FILMS. `env` is what the rooms have, and `options` are those of a room, as with its AI steps replaced.
 * `close` ends all rooms, as a new version of their Worker does: what they had in memory is gone.
 */
export function createFilms(env, options) {
  let rooms = new Map();
  const open = (id) => {
    const alarms = { setAlarm: async () => void setTimeout(() => rooms.get(id) === room && room.alarm()) };
    const room = new FilmRoom({ storage: alarms }, env, options);
    rooms.set(id, room);
    return room;
  };
  return {
    idFromName: (name) => name,
    get: (id) => ({ fetch: (url, init) => (rooms.get(id) ?? open(id)).fetch(new Request(url, init)) }),
    close: () => (rooms = new Map()),
  };
}
