import { useReducer, useRef, type ReactNode } from 'react';

export interface Actor {
  /** Actors with the same key are the same thing, and move instead of being replaced */
  key: string;
  node: ReactNode;
}

/** Shows what is on the stage, and keeps what has left it until it has faded away. */
export function Cast({ actors }: { actors: Actor[] }) {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  // Every actor keeps its place in the page: an element that is moved starts its animations again
  const known = useRef(new Map<string, { node: ReactNode; isLeaving: boolean }>());
  const here = new Set(actors.map((a) => a.key));
  known.current.forEach((one, key) => (one.isLeaving = !here.has(key)));
  for (const { key, node } of actors) {
    const one = known.current.get(key);
    if (one) one.node = node;
    else known.current.set(key, { node, isLeaving: false });
  }
  return [...known.current].map(([key, { node, isLeaving }]) => (
    <div
      key={key}
      className={`fs-actor${isLeaving ? ' is-leaving' : ''}`}
      inert={isLeaving}
      onAnimationEnd={(e) => {
        if (e.target !== e.currentTarget || !known.current.get(key)?.isLeaving) return;
        known.current.delete(key);
        redraw();
      }}
    >
      {node}
    </div>
  ));
}
