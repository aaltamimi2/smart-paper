const SPEEDS = [0.85, 1, 1.25, 1.5, 1.75, 2];

/** The speed that one tap on the button leads to */
export const nextSpeed = (rate: number) => SPEEDS[(SPEEDS.indexOf(rate) + 1) % SPEEDS.length];
