/** Someone thinking aloud stops for a moment, so a voice note only ends after a longer silence */
const END_MS = 3500;
/** Less than this is a cough or a click */
const TALK_MS = 300;
/** How far above the room's own noise talking is, on the microphone's scale of 0 to 1 */
const ABOVE_NOISE = 0.16;

/** Tells when the reader has said something and then stopped. Made for a level about ten times a second. */
export class SilenceWatch {
  /** Starts low, because some talk before the first quiet moment */
  private noise = 0.3;
  private talkedMs = 0;
  private quietMs = 0;
  private last: number | null = null;

  /** Takes the level at a time in milliseconds. True once the note is over. */
  next(level: number, at: number): boolean {
    const passed = this.last === null ? 0 : Math.min(500, at - this.last);
    this.last = at;
    // Drops to a quieter room at once and rises slowly, so that talking doesn't count as noise
    this.noise = level < this.noise ? level : this.noise + (level - this.noise) * 0.004;
    if (level > this.noise + ABOVE_NOISE) {
      this.talkedMs += passed;
      this.quietMs = 0;
    } else {
      this.quietMs += passed;
    }
    return this.talkedMs >= TALK_MS && this.quietMs >= END_MS;
  }
}
