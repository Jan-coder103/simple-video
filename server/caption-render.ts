import {
  CAPTION_FONT,
  captionPages,
  captionState,
  captionY,
  type Captions,
} from "../src/captions";

function assTime(frame: number) {
  const cs = Math.floor((frame * 100) / 30);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${Math.floor(cs / 360000)}:${two(Math.floor(cs / 6000) % 60)}:${two(Math.floor(cs / 100) % 60)}.${two(cs % 100)}`;
}
// Transcript text must never become ASS override tags, drawings or escapes.
function literal(text: string) {
  return text.replaceAll("{", "｛").replaceAll("}", "｝").replaceAll("\\", "∖");
}

export function captionsAss(
  captions: Captions,
  width: number,
  height: number,
  durationMs: number,
) {
  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: ${width}
PlayResY: ${height}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Captions,${CAPTION_FONT},32,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,2,0,5,0,0,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
  const events: string[] = [];
  for (const page of captionPages(captions, width, height, durationMs)) {
    const start = Math.ceil((page.start * 30) / 1000);
    const end = Math.ceil((page.end * 30) / 1000);
    const layout = `{\\an5\\pos(${Math.round(width / 2)},${Math.round(captionY(captions.style.position, height, page.size))})\\fs${page.size}\\bord${Math.max(1, page.size * 0.065).toFixed(2)}}`;
    let last = "",
      since = start;
    const flush = (frame: number) => {
      if (last && frame > since)
        events.push(
          `Dialogue: 0,${assTime(since)},${assTime(frame)},Captions,,0,0,0,,${layout}${last}`,
        );
    };
    for (let frame = start; frame < end; frame++) {
      const ms = (frame * 1000) / 30;
      const state = captionState(page, captions.style.animation, ms);
      const text =
        captions.style.animation === "highlight"
          ? state
              .map(({ text, active }) =>
                active ? `{\\c&H6AE1FF&}${literal(text)}{\\c}` : literal(text),
              )
              .join(" ")
          : state
              .map((piece, i) => {
                const word = i ? " " + page.words[i].text : page.words[i].text;
                const visible = piece.text && i ? " " + piece.text : piece.text;
                const hidden = literal(word.slice(visible.length));
                return (
                  literal(visible) +
                  (hidden ? `{\\alpha&HFF&}${hidden}{\\alpha&H00&}` : "")
                );
              })
              .join("");
      if (text !== last) {
        flush(frame);
        last = text;
        since = frame;
      }
    }
    flush(end);
  }
  return header + events.join("\n") + "\n";
}
