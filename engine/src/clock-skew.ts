/**
 * F-031 FR-13: how far this PC's clock is from GitHub's, read from the `Date`
 * header of GitHub calls the engine already makes. Codes depend on the clock,
 * so a refused code can say when the clock looks wrong.
 */
export class ClockSkew {
  private offsetMs: number | undefined;

  /** Records one answer's `Date` header against the local time it arrived. */
  note(dateHeader: string | null | undefined, localMs = Date.now()): void {
    if (!dateHeader) return;
    const server = Date.parse(dateHeader);
    if (Number.isFinite(server)) this.offsetMs = localMs - server;
  }

  /** Whole seconds the PC is ahead (positive) or behind, when known. */
  offsetS(): number | undefined {
    return this.offsetMs === undefined ? undefined : Math.round(this.offsetMs / 1000);
  }
}

/** The engine's one reading, updated by every GitHub call. */
export const githubClock = new ClockSkew();

/** More than one 30-second step off: enough to make a right code fail. */
export const CLOCK_WARN_S = 30;
