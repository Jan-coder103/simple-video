/** Play is an intention. Buffering may suspend transport without canceling it. */
export class PlaybackGate {
  running = false;
  buffering = false;
  update(wantsPlay: boolean, currentReady: boolean, aheadReady: boolean) {
    if (!wantsPlay) {
      this.running = false;
      this.buffering = false;
      return false;
    }
    if (!currentReady) this.running = false;
    if (!this.running) this.running = currentReady && aheadReady;
    this.buffering = !this.running;
    return this.running;
  }
  reset() {
    this.running = false;
    this.buffering = false;
  }
}
export function coversBuffer(
  ranges: Pick<TimeRanges, "length" | "start" | "end">,
  start: number,
  end: number,
) {
  for (let i = 0; i < ranges.length; i++)
    if (ranges.start(i) <= start + 0.04 && ranges.end(i) >= end - 0.04)
      return true;
  return false;
}
