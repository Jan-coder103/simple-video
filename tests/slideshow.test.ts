import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  createProject,
  TICKS,
  validate,
  projectDuration,
  type Asset,
} from "../src/core";
import {
  buildSlideshow,
  orderedImages,
  toggleImage,
  imageDurations,
} from "../src/slideshow";
import { exportProject, run, runBytes, probe } from "../server/media";
import { Store } from "../server/storage";
const image = (id: string, name = `${id}.png`): Asset => ({
  id,
  name,
  path: `media/${id}.png`,
  kind: "image",
  duration: 0,
  width: 32,
  height: 64,
  audio: false,
});
function project() {
  const p = createProject("Slideshow", 64, 64);
  p.assets = [
    image("a", "10.png"),
    image("b", "2.png"),
    image("c", "1.png"),
    image("d", "4.png"),
  ];
  p.slideshow = { seconds: 0.5, selected: [] };
  return buildSlideshow(p);
}
test("click order precedes natural filename order; deselect clears through clicked number", () => {
  let p = project();
  p = toggleImage(toggleImage(toggleImage(p, "a"), "d"), "b");
  assert.deepEqual(
    orderedImages(p).map((a) => a.id),
    ["a", "d", "b", "c"],
  );
  p = toggleImage(p, "d");
  assert.deepEqual(p.slideshow!.selected, ["b"]);
  assert.deepEqual(
    orderedImages(p).map((a) => a.id),
    ["b", "c", "d", "a"],
  );
  p = toggleImage(p, "b");
  assert.deepEqual(p.slideshow!.selected, []);
  assert.deepEqual(
    p.tracks[0].map((c) => c.assetId),
    ["c", "b", "d", "a"],
  );
});
test("all presets generate exact frame-aligned durations and music length, including 100 images", () => {
  const p = project();
  p.assets = Array.from({ length: 100 }, (_, i) => image(`image${i}`));
  p.assets.push({
    id: "music",
    name: "song.mp3",
    path: "media/song.mp3",
    kind: "audio",
    duration: TICKS,
    width: 0,
    height: 0,
    audio: true,
  });
  p.slideshow!.musicId = "music";
  for (const seconds of imageDurations) {
    p.slideshow!.seconds = seconds;
    const n = buildSlideshow(p);
    assert.equal(n.tracks[0].length, 100);
    assert.equal(n.tracks[0][99].start, 99 * seconds * TICKS);
    assert.equal(projectDuration(n), 100 * seconds * TICKS);
    assert.equal(n.music!.sourceOut, projectDuration(n));
    assert.equal(n.music!.loop, true);
    assert.ok(n.tracks[0].every((c) => c.imageDuration % 1000 === 0));
  }
  p.assets.push(image("overflow"));
  assert.throws(() => buildSlideshow(p), /Invalid images/);
});
test("saved settings validate; malformed selections, music, presets and loop values fail", () => {
  const p = project();
  for (const mutate of [
    (n: any) => (n.slideshow.seconds = 4),
    (n: any) => (n.slideshow.selected = ["a", "a"]),
    (n: any) => (n.slideshow.selected = ["missing"]),
    (n: any) => (n.slideshow.musicId = "a"),
  ]) {
    const n = structuredClone(p);
    mutate(n);
    assert.throws(() => validate(n));
  }
  delete p.slideshow;
  assert.doesNotThrow(() => validate(p));
});
test("native export preserves click order and black bars, repeats short MP3 and trims long MP3", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "slideshow-native-"));
  try {
    await fs.mkdir(path.join(root, "media"));
    const p = createProject("Native slideshow", 64, 64);
    for (const [id, color] of [
      ["red", "red"],
      ["blue", "blue"],
      ["green", "lime"],
    ]) {
      const a = image(id);
      await run("ffmpeg", [
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        `color=${color}:s=32x64`,
        "-frames:v",
        "1",
        path.join(root, a.path),
      ]);
      p.assets.push(a);
    }
    for (const seconds of [0.4, 4]) {
      const file = path.join(root, `media/song${seconds}.mp3`);
      await run("ffmpeg", [
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        `sine=frequency=440:duration=${seconds}`,
        "-c:a",
        "libmp3lame",
        file,
      ]);
      const music: Asset = {
        ...(await probe(file)),
        id: `music${String(seconds).replace(".", "-")}`,
        name: "song.mp3",
        path: `media/song${seconds}.mp3`,
      };
      p.assets.push(music);
      p.slideshow = {
        seconds: 0.5,
        selected: ["red", "green"],
        musicId: music.id,
      };
      const n = buildSlideshow(p);
      const store = new Store(root);
      await store.save(n);
      const restored = await store.read();
      assert.deepEqual(restored.slideshow, n.slideshow);
      const output = path.join(root, `out${seconds}.mp4`);
      await exportProject(restored, root, output, { format: "h264-mp4" });
      const metadata = JSON.parse(
        await run("ffprobe", [
          "-v",
          "error",
          "-show_format",
          "-show_streams",
          "-of",
          "json",
          output,
        ]),
      );
      assert.ok(Math.abs(Number(metadata.format.duration) - 1.5) < 0.08);
      for (const [time, channel] of [
        [0.2, 0],
        [0.7, 1],
        [1.2, 2],
      ]) {
        const pixels = await runBytes("ffmpeg", [
          "-v",
          "error",
          "-ss",
          String(time),
          "-i",
          output,
          "-frames:v",
          "1",
          "-pix_fmt",
          "rgb24",
          "-f",
          "rawvideo",
          "-",
        ]);
        assert.ok(pixels[(32 * 64 + 32) * 3 + channel] > 200, "image order");
        assert.ok(
          pixels[0] < 15 && pixels[1] < 15 && pixels[2] < 15,
          "black bars",
        );
      }
      const audio = await runBytes("ffmpeg", [
        "-v",
        "error",
        "-ss",
        "1.1",
        "-i",
        output,
        "-t",
        "0.2",
        "-ac",
        "1",
        "-f",
        "f32le",
        "-",
      ]);
      let energy = 0;
      for (let i = 0; i + 4 <= audio.length; i += 4)
        energy += audio.readFloatLE(i) ** 2;
      assert.ok(
        energy / (audio.length / 4) > 0.001,
        "music remains audible after source ends",
      );
      // A handoff keeps the standard project exportable without workstation metadata.
      delete n.slideshow;
      assert.doesNotThrow(() => validate(n));
    }
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("100-image sequence exports through the shared native pipeline", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "slideshow-hundred-"));
  try {
    await fs.mkdir(path.join(root, "media"));
    const source = path.join(root, "media/still.png");
    await run("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=red:s=16x16",
      "-frames:v",
      "1",
      source,
    ]);
    const p = createProject("100 images", 16, 16);
    p.assets = Array.from({ length: 100 }, (_, i) => ({
      ...image(`image${i}`),
      path: "media/still.png",
      width: 16,
      height: 16,
    }));
    p.slideshow = { seconds: 0.5, selected: [] };
    const output = path.join(root, "hundred.mp4");
    await exportProject(buildSlideshow(p), root, output, {
      format: "h264-mp4",
      quality: "smaller",
    });
    const metadata = JSON.parse(
      await run("ffprobe", [
        "-v",
        "error",
        "-show_format",
        "-of",
        "json",
        output,
      ]),
    );
    assert.ok(Math.abs(Number(metadata.format.duration) - 50) < 0.1);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("looped music validates extended endpoints while ordinary music retains source bounds", () => {
  const p = project();
  p.assets.push({
    id: "music",
    name: "song.mp3",
    path: "media/song.mp3",
    kind: "audio",
    duration: TICKS,
    width: 0,
    height: 0,
    audio: true,
  });
  p.slideshow!.musicId = "music";
  const n = buildSlideshow(p);
  assert.doesNotThrow(() => validate(n));
  n.music!.loop = false;
  assert.throws(() => validate(n), /Invalid music/);
  n.music!.loop = "yes" as any;
  assert.throws(() => validate(n), /Invalid music/);
  n.music!.loop = true;
  n.music!.sourceIn = TICKS;
  assert.throws(() => validate(n), /Invalid music/);
});
