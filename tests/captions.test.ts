import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  captionPages,
  captionPageAt,
  captionState,
  captionSrt,
  DEFAULT_CAPTION_STYLE,
  isCaptions,
  type Captions,
} from "../src/captions";
import { captionsAss } from "../server/caption-render";
import { renderCaptionAudio, whisperWords } from "../server/transcription";
import { createProject, newClip, TICKS, validate } from "../src/core";
import { exportProject, probe, run, runBytes } from "../server/media";

const captions: Captions = {
  source: "clips",
  style: { ...DEFAULT_CAPTION_STYLE, size: 8 },
  words: [
    { text: "Hallo", start: 400, end: 1000 },
    { text: "Welt!", start: 1100, end: 1700 },
    { text: "Tschüss!", start: 2200, end: 2600 },
  ],
};
test("active words, Unicode typewriter, silence, SRT and layout use one timeline", () => {
  const pages = captionPages(captions, 480, 270, 2500);
  assert.equal(pages.length, 2);
  assert.equal(captionPageAt(pages, 399), undefined);
  assert.equal(captionPageAt(pages, 1990), undefined);
  assert.deepEqual(captionState(pages[0], "highlight", 1150), [
    { text: "Hallo", active: false },
    { text: "Welt!", active: true },
  ]);
  assert.equal(captionState(pages[0], "typewriter", 405)[0].text, "H");
  assert.equal(captionState(pages[0], "typewriter", 1050)[0].text, "Hallo");
  assert.equal(captionState(pages[0], "typewriter", 1050)[1].text, "");
  const unicode = {
    ...pages[0],
    words: [{ text: "a\u0308b", start: 400, end: 1000 }],
  };
  assert.equal(captionState(unicode, "typewriter", 405)[0].text, "a\u0308");
  assert.match(captionSrt(pages), /00:00:00,400 --> 00:00:01,820\nHallo Welt!/);
  assert.match(captionSrt(pages), /00:00:02,200 --> 00:00:02,500/);
});

test("Whisper full JSON merges subwords, uses DTW and falls back without offsets", () => {
  const words = whisperWords(
    {
      transcription: [
        { text: "[Music]", offsets: { from: 0, to: 200 } },
        {
          text: " Großartig, oder?",
          offsets: { from: 200, to: 1000 },
          tokens: [
            { text: "[_BEG_]", t_dtw: -1 },
            { text: " Groß", t_dtw: 22 },
            { text: "artig", t_dtw: 26 },
            { text: "," },
            { text: " oder", t_dtw: 56 },
            { text: "?" },
          ],
        },
        { text: "Danke schön", offsets: { from: 1200, to: 2000 } },
      ],
    },
    1600,
  );
  assert.deepEqual(
    words.map((w) => w.text),
    ["Großartig,", "oder?", "Danke", "schön"],
  );
  assert.deepEqual(
    words.slice(0, 2).map((w) => w.start),
    [220, 560],
  );
  assert.ok(words.at(-1)!.end <= 1600);
  assert.ok(isCaptions({ ...captions, words }));
  assert.throws(() => whisperWords({}, 1000), /Unexpected transcript/);
  const p = createProject("captions", 64, 64);
  p.captions = { ...captions, words: [{ text: "oops", start: 555, end: 100 }] };
  assert.throws(() => validate(p), /Invalid automatic subtitles/);
  const malicious = {
    ...captions,
    words: [{ text: "{\\p1}\\N!", start: 100, end: 1000 }],
  };
  const doc = captionsAss(malicious, 480, 270, 1200);
  assert.ok(!doc.includes("{\\p1}"));
  assert.match(doc, /｛∖p1｝∖N!/);
});

test("audio for transcription follows clip start and excludes the music source", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "caption-audio-"));
  try {
    await fs.mkdir(path.join(root, "media"));
    const video = path.join(root, "media", "voice.mp4");
    const music = path.join(root, "media", "song.mp3");
    await run("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=black:s=64x64:r=30:d=1",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=1",
      "-c:v",
      "libx264",
      "-c:a",
      "aac",
      "-shortest",
      video,
    ]);
    await run("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=680:duration=1",
      music,
    ]);
    const p = createProject("speech", 64, 64);
    p.assets.push(
      {
        ...(await probe(video)),
        name: "voice.mp4",
        path: "media/voice.mp4",
        id: "voice",
      },
      {
        ...(await probe(music)),
        name: "song.mp3",
        path: "media/song.mp3",
        id: "song",
      },
    );
    p.tracks[0].push({
      ...newClip(p.assets[0]),
      start: TICKS,
      sourceOut: TICKS,
    });
    p.music = {
      assetId: "song",
      start: 0,
      sourceIn: 0,
      sourceOut: TICKS,
      volume: 1,
      muted: false,
    };
    const signal = new AbortController().signal;
    const take = async (source: "clips" | "music") => {
      const wav = path.join(root, source + ".wav");
      const ms = await renderCaptionAudio(
        p,
        wav,
        source,
        async (file) => path.join(root, file),
        signal,
      );
      assert.equal(ms, 2000);
      return runBytes("ffmpeg", ["-v", "error", "-i", wav, "-f", "s16le", "-"]);
    };
    const clips = await take("clips"),
      soundtrack = await take("music");
    const max = (pcm: Buffer, time: number) => {
      let max = 0;
      for (let i = time * 32000; i < time * 32000 + 3200; i += 2)
        max = Math.max(max, Math.abs(pcm.readInt16LE(i)));
      return max;
    };
    assert.deepEqual([max(clips, 0), max(soundtrack, 1)], [0, 0]);
    assert.ok(max(clips, 1) > 100 && max(soundtrack, 0) > 100);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("native MP4 burns both animations into the planned output frames", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "caption-export-"));
  try {
    await fs.mkdir(path.join(root, "media"));
    const image = path.join(root, "media", "black.png");
    await run("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=black:s=320x180",
      "-frames:v",
      "1",
      image,
    ]);
    const p = createProject("Captions", 320, 180);
    p.assets.push({
      ...(await probe(image)),
      name: "black.png",
      path: "media/black.png",
      id: "still",
    });
    p.tracks[0].push({ ...newClip(p.assets[0]), imageDuration: 3 * TICKS });
    const output = async (animation: "highlight" | "typewriter") => {
      p.captions = { ...captions, style: { ...captions.style, animation } };
      const target = path.join(root, animation + ".mp4");
      await exportProject(p, root, target, { format: "h264-mp4" });
      return runBytes("ffmpeg", [
        "-v",
        "error",
        "-i",
        target,
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-",
      ]);
    };
    const measure = (raw: Buffer, frame: number) => {
      const stride = 320 * 180 * 3;
      let lit = 0,
        yellow = 0,
        low = 0;
      for (let i = frame * stride; i < (frame + 1) * stride; i += 3) {
        const [r, g, b] = [raw[i], raw[i + 1], raw[i + 2]];
        if (r > 150 && g > 140) {
          lit++;
          if (r - b > 45 && g - b > 35) yellow++;
          if (Math.floor((i - frame * stride) / 960) > 120) low++;
        }
      }
      return { lit, yellow, low };
    };
    const highlight = await output("highlight");
    assert.equal(highlight.length, 90 * 320 * 180 * 3);
    assert.equal(measure(highlight, 11).lit, 0);
    const tagged = measure(highlight, 12);
    assert.ok(
      tagged.yellow > 12 &&
        tagged.lit > tagged.yellow &&
        tagged.low === tagged.lit,
      JSON.stringify(tagged),
    );
    assert.equal(measure(highlight, 31).yellow, 0); // between spoken words, neither is highlighted
    const writer = await output("typewriter");
    const first = measure(writer, 12);
    const full = measure(writer, 29);
    assert.ok(
      first.lit > 8 && full.lit > first.lit * 2,
      JSON.stringify({ first, full }),
    );
    assert.equal(first.yellow + full.yellow, 0);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
