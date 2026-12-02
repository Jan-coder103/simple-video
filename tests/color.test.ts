import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  neutralColor,
  correctPixels,
  colorFilter,
  type ColorCorrection,
} from "../src/color";
import {
  createProject,
  newClip,
  validate,
  updateClip,
  History,
  split,
  TICKS,
} from "../src/core";
import { Store } from "../server/storage";
import { run, runBytes, exportProject } from "../server/media";

function fixture() {
  const p = createProject("Color", 64, 64);
  p.assets.push({
    id: "still",
    name: "Still",
    path: "media/still.png",
    kind: "image",
    duration: 0,
    width: 64,
    height: 64,
    audio: false,
  });
  const c = newClip(p.assets[0]);
  c.imageDuration = TICKS;
  p.tracks[0].push(c);
  return p;
}
test("color defaults preserve old manifests; invalid corrections are rejected", () => {
  const p = fixture();
  assert.equal(validate(p), p);
  assert.equal(colorFilter(), "");
  assert.equal(colorFilter({ ...neutralColor }), "");
  for (const patch of [
    { exposure: 3 },
    { contrast: -101 },
    { saturation: 201 },
    { temperature: NaN },
    { exposure: undefined },
  ]) {
    assert.throws(
      () =>
        updateClip(p, p.tracks[0][0].id, {
          color: { ...neutralColor, ...patch } as ColorCorrection,
        }),
      /color correction/,
    );
  }
  const pixels = new Uint8ClampedArray([32, 127, 220, 92]);
  correctPixels(pixels, { ...neutralColor });
  assert.deepEqual([...pixels], [32, 127, 220, 92]);
});
test("color corrections survive undo, redo, split, save and reopen", async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "video-color-store-"));
  try {
    const h = new History(fixture()),
      id = h.project.tracks[0][0].id;
    const color = {
      exposure: 0.6,
      contrast: 15,
      saturation: 80,
      temperature: 20,
    };
    h.commit(updateClip(h.project, id, { color }));
    h.undo();
    assert.equal(h.project.tracks[0][0].color, undefined);
    h.redo();
    assert.deepEqual(h.project.tracks[0][0].color, color);
    h.commit(split(h.project, TICKS / 2));
    assert.ok(
      h.project.tracks[0].every(
        (c) => JSON.stringify(c.color) === JSON.stringify(color),
      ),
    );
    const store = new Store(folder);
    await store.save(h.project);
    assert.deepEqual(
      (await store.read()).tracks[0].map((c) => c.color),
      [color, color],
    );
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
});
test("preview RGB math matches actual FFmpeg filters and preserves alpha", async () => {
  const folder = await fs.mkdtemp(
    path.join(os.tmpdir(), "video-color-pixels-"),
  );
  try {
    const input = Buffer.from([
      25, 80, 160, 255, 180, 90, 40, 128, 100, 100, 100, 255, 240, 200, 150, 0,
    ]);
    const file = path.join(folder, "input.rgba");
    await fs.writeFile(file, input);
    for (const color of [
      { ...neutralColor, exposure: 1 },
      { ...neutralColor, contrast: 40 },
      { ...neutralColor, saturation: 0 },
      { ...neutralColor, temperature: -100 },
      { exposure: -0.5, contrast: 25, saturation: 150, temperature: 60 },
      { exposure: 2, contrast: -100, saturation: 200, temperature: 100 },
    ]) {
      const expected = new Uint8ClampedArray(input);
      correctPixels(expected, color);
      const actual = await runBytes("ffmpeg", [
        "-v",
        "error",
        "-f",
        "rawvideo",
        "-pixel_format",
        "rgba",
        "-video_size",
        "4x1",
        "-i",
        file,
        "-vf",
        "format=rgba" + colorFilter(color),
        "-frames:v",
        "1",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgba",
        "-",
      ]);
      for (let i = 0; i < actual.length; i++)
        assert.ok(
          Math.abs(actual[i] - expected[i]) <= 2,
          `${JSON.stringify(color)} channel ${i}: ${actual[i]} vs ${expected[i]}`,
        );
    }
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
});
test("project export applies correction before compositing and keeps other layers unchanged", async () => {
  const folder = await fs.mkdtemp(
    path.join(os.tmpdir(), "video-color-export-"),
  );
  try {
    await fs.mkdir(path.join(folder, "media"));
    await run("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=0x804020:s=64x64",
      "-frames:v",
      "1",
      path.join(folder, "media/still.png"),
    ]);
    const p = fixture();
    p.tracks[0][0].color = { ...neutralColor, saturation: 0 };
    const top = newClip(p.assets[0]);
    top.imageDuration = TICKS;
    top.transform.scale = 0.5;
    p.tracks[1].push(top);
    await exportProject(p, folder, path.join(folder, "out.webm"), {
      quality: "higher",
    });
    const pixels = await runBytes("ffmpeg", [
      "-v",
      "error",
      "-i",
      path.join(folder, "out.webm"),
      "-frames:v",
      "1",
      "-pix_fmt",
      "rgb24",
      "-f",
      "rawvideo",
      "-",
    ]);
    assert.ok(
      Math.abs(pixels[0] - pixels[1]) < 5 &&
        Math.abs(pixels[1] - pixels[2]) < 5,
      "corrected lower layer is gray",
    );
    const center = (32 * 64 + 32) * 3;
    assert.ok(
      pixels[center] > pixels[center + 1] + 35,
      "uncorrected overlay retains color",
    );
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
});
