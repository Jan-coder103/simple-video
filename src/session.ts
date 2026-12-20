import type { CopiedClip } from "./core";
export const previewChanges = new EventTarget();
export function invalidatePreview() {
  previewChanges.dispatchEvent(new Event("change"));
}
let playhead = 0;
let playing = false;
let selection: string[] = [];
let tool: "hand" | "move" = "hand";
export const session = {
  get playhead() {
    return playhead;
  },
  set playhead(value: number) {
    if (playhead === value) return;
    playhead = value;
    invalidatePreview();
  },
  get playing() {
    return playing;
  },
  set playing(value: boolean) {
    if (playing === value) return;
    playing = value;
    invalidatePreview();
  },
  get selection() {
    return selection;
  },
  set selection(value: string[]) {
    if (selection === value) return;
    selection = value;
    invalidatePreview();
  },
  zoom: 70,
  trackScrollTop: 0,
  trackScrollLeft: 0,
  snapping: true,
  get tool() {
    return tool;
  },
  set tool(value: "hand" | "move") {
    if (tool === value) return;
    tool = value;
    invalidatePreview();
  },
  gap: null as { track: number; tick: number } | null,
  clipboard: null as { projectId: string; clips: CopiedClip[] } | null,
};
