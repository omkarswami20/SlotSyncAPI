/** Injection token for the current time in UTC ms, so tests can replace the clock. */
export const CLOCK = Symbol('CLOCK');
export type Clock = () => number;

export const clockProvider = { provide: CLOCK, useValue: (() => Date.now()) satisfies Clock };
