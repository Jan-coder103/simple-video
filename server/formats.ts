export const targets = [
  {
    id: "av1-webm",
    label: "AV1 · WebM",
    ext: "webm",
    encoder: "libaom-av1",
    audio: "libopus",
  },
  {
    id: "av1-mp4",
    label: "AV1 · MP4",
    ext: "mp4",
    encoder: "libaom-av1",
    audio: "aac",
  },
  {
    id: "h264-mp4",
    label: "H.264 · MP4 (widely compatible)",
    ext: "mp4",
    encoder: "libx264",
    audio: "aac",
  },
  {
    id: "vp9-webm",
    label: "VP9 · WebM",
    ext: "webm",
    encoder: "libvpx-vp9",
    audio: "libopus",
  },
  {
    id: "h264-mov",
    label: "H.264 · MOV",
    ext: "mov",
    encoder: "libx264",
    audio: "aac",
  },
  {
    id: "h264-mkv",
    label: "H.264 · MKV",
    ext: "mkv",
    encoder: "libx264",
    audio: "aac",
  },
] as const;

export type VideoTarget = (typeof targets)[number];
export function targetById(id = "av1-webm"): VideoTarget {
  const target = targets.find((t) => t.id === id);
  if (!target) throw Error("Unsupported output format");
  return target;
}
export function encodingArgs(
  target: VideoTarget,
  quality = "balanced",
  project = false,
) {
  let crf = quality === "smaller" ? 40 : quality === "higher" ? 24 : 32;
  const args = ["-c:v", target.encoder];
  if (target.encoder === "libx264") {
    crf = quality === "smaller" ? 28 : quality === "higher" ? 18 : 23;
    args.push("-preset", "medium");
  } else if (target.encoder === "libaom-av1") {
    if (project)
      crf = quality === "smaller" ? 43 : quality === "higher" ? 25 : 35;
    args.push("-cpu-used", "8", "-b:v", "0");
  } else args.push("-deadline", "good", "-cpu-used", "4", "-b:v", "0");
  args.push(
    "-crf",
    String(crf),
    "-c:a",
    target.audio,
    "-b:a",
    target.audio === "aac" ? "192k" : "128k",
  );
  if (target.ext === "mp4" || target.ext === "mov")
    args.push("-movflags", "+faststart");
  return args;
}
