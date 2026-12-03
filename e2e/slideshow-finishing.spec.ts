import { test, expect, type Locator, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { slideshowFrames, type BeatGrid } from "../src/slideshow-beats";

const beatGrid: BeatGrid = {
  loopSeconds: 9.5,
  beats: [
    [6, 0.18],
    [16, 0.95],
    [27, 0.32],
    [42, 0.2],
    [58, 0.4],
    [73, 0.94],
    [91, 0.3],
    [110, 0.6],
    [128, 0.31],
    [148, 0.98],
    [163, 0.39],
    [184, 0.2],
    [201, 0.95],
    [224, 0.26],
    [241, 0.4],
    [257, 0.95],
    [275, 0.17],
  ].map(([f, strength]) => ({ time: f / 30, strength })),
};
async function chooseFolder(page: Page, folder: string) {
  await page.locator("#folder-path").fill(folder);
  await page.getByRole("button", { name: "Go to path", exact: true }).click();
  await page
    .getByRole("button", { name: "Choose this folder", exact: true })
    .click();
}
async function seek(slider: Locator, frame: number) {
  await slider.evaluate((node, at) => {
    const input = node as HTMLInputElement;
    input.value = String(at);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }, frame * 1000);
}
function rgb(canvas: Locator, point?: { x: number; y: number }) {
  return canvas.evaluate((node, p) => {
    const c = node as HTMLCanvasElement;
    return Array.from(
      c
        .getContext("2d")!
        .getImageData(p?.x ?? c.width / 2, p?.y ?? c.height / 2, 1, 1).data,
    ).slice(0, 3);
  }, point);
}

test("same-excerpt cut previews are non-destructive; photo grid stays at the end and survives handoff", async ({
  page,
}) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "slideshow-finishing-"));
  const fixtures = ["red", "lime", "blue"];
  try {
    for (const color of fixtures)
      execFileSync("ffmpeg", [
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        `color=${color}:s=64x64`,
        "-frames:v",
        "1",
        path.join(root, color + ".png"),
      ]);
    const music = path.join(root, "track.mp3");
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=360:duration=9.5",
      "-c:a",
      "libmp3lame",
      music,
    ]);
    await page.route("**/api/slideshow-beats?*", (route) =>
      route.fulfill({ json: beatGrid }),
    );
    await page.goto("/");
    await page.getByRole("button", { name: "New project" }).click();
    await page.getByRole("button", { name: "16:9", exact: true }).click();
    await page.getByRole("combobox", { name: "Resolution" }).selectOption("0");
    await page.locator("#name").fill("Finish");
    await page
      .getByRole("button", { name: "Choose folder and create" })
      .click();
    await chooseFolder(page, root);
    await page
      .getByRole("button", { name: "Images to video edit", exact: true })
      .click();
    const buffers = await Promise.all(
      fixtures.map((color) => fs.readFile(path.join(root, color + ".png"))),
    );
    await page.getByLabel("Choose images", { exact: true }).setInputFiles(
      Array.from({ length: 12 }, (_, i) => ({
        name: `${String(i + 1).padStart(2, "0")}-${fixtures[i % 3]}.png`,
        buffer: buffers[i % 3],
        mimeType: "image/png",
      })),
    );
    await expect(page.locator(".slideshow-card")).toHaveCount(12);
    await expect(page.locator("header [role=status]")).toHaveText("Saved");
    await page.getByRole("tab", { name: "Finishing" }).click();
    await page.getByLabel("Time per image").selectOption("1");
    await page.getByRole("tab", { name: "Import and sort" }).click();
    await page.getByLabel("Choose MP3").setInputFiles(music);
    await page.getByRole("tab", { name: "Finishing" }).click();
    await expect(page.locator("header [role=status]")).toHaveText("Saved");
    const folder = path.join(root, "Finish");
    const manifest = path.join(folder, "project.simplevideo.json");
    const read = async () => JSON.parse(await fs.readFile(manifest, "utf8"));
    const original = await read();

    const fullSlider = page.getByRole("slider", { name: "Preview time" });
    await seek(fullSlider, 60);
    const open = page.getByRole("button", {
      name: "Compare cuts",
      exact: true,
    });
    await open.click();
    const dialog = page.getByRole("dialog", { name: "Compare cuts" });
    const slider = dialog.getByRole("slider", { name: "Preview time" });
    await expect(slider).toHaveAttribute("min", "60000");
    await expect(slider).toHaveAttribute("max", "360000");
    const dynamic = dialog.getByRole("button", {
      name: "Dynamic",
      exact: true,
    });
    const calm = dialog.getByRole("button", { name: "Calm", exact: true });
    const strong = dialog.getByRole("button", {
      name: "Strong beats",
      exact: true,
    });
    await expect(calm).toHaveAttribute("aria-pressed", "true");

    const calmCuts = slideshowFrames(12, 1, beatGrid, "calm");
    const dynamicCuts = slideshowFrames(12, 1, beatGrid, "dynamic");
    const clipAt = (edges: number[], f: number) =>
      edges.findLastIndex((x) => x <= f);
    const diffFrame = Array.from({ length: 275 }, (_, i) => i + 65).find(
      (f) => clipAt(calmCuts, f) % 3 !== clipAt(dynamicCuts, f) % 3,
    )!;
    expect(diffFrame).toBeGreaterThan(60);
    const canvas = dialog.locator("canvas");
    await seek(slider, diffFrame);
    await expect
      .poll(async () =>
        (await rgb(canvas)).indexOf(Math.max(...(await rgb(canvas)))),
      )
      .toBe(clipAt(calmCuts, diffFrame) % 3);
    await dynamic.click();
    await expect(slider).toHaveValue("60000");
    await seek(slider, diffFrame);
    await expect
      .poll(async () =>
        (await rgb(canvas)).indexOf(Math.max(...(await rgb(canvas)))),
      )
      .toBe(clipAt(dynamicCuts, diffFrame) % 3);
    await strong.click();
    await expect(slider).toHaveValue("60000");
    await seek(slider, 356);
    await dialog.locator("[data-playback]").click();
    await expect(slider).toHaveValue("360000", { timeout: 8000 });
    await expect(dialog.locator("[data-playback]")).toHaveAttribute(
      "aria-label",
      "Play",
    );
    await dialog
      .getByRole("button", { name: "Close without applying", exact: true })
      .click();
    await expect(dialog).toHaveCount(0);
    expect((await read()).revision).toBe(original.revision);
    await expect(fullSlider).toHaveValue("60000");

    await open.click();
    await dynamic.click();
    await dialog
      .getByRole("button", { name: "Apply this cut style", exact: true })
      .click();
    await expect(page.locator("header [role=status]")).toHaveText("Saved");
    const applied = await read();
    expect(applied.slideshow.cutVariant).toBe("dynamic");
    expect(
      applied.tracks[0].map((c: { start: number }) => c.start / 1000),
    ).toEqual(dynamicCuts.slice(0, -1));
    expect(applied.music.sourceOut).toBe(original.music.sourceOut);

    await page.getByRole("checkbox", { name: "Photo grid outro" }).check();
    await page
      .getByLabel("Featured photo")
      .selectOption({ label: "03-blue.png" });
    await expect(page.locator("header [role=status]")).toHaveText("Saved");
    const saved = await read();
    const outro = saved.photoOutro;
    expect(outro.tiles).toHaveLength(9);
    expect(outro.endFrame).toBe(360);
    expect(
      saved.assets.find((a: { id: string }) => a.id === outro.tiles[0].assetId)
        .name,
    ).toBe("03-blue.png");
    const tile = outro.tiles[0];
    const point = {
      x: Math.floor(tile.x + tile.width / 2),
      y: Math.floor(tile.y + tile.height / 2),
    };
    const normalCanvas = page.locator(".export-preview canvas");
    await seek(fullSlider, tile.showFrame);
    await expect
      .poll(async () => (await rgb(normalCanvas, point))[2])
      .toBeGreaterThan(200);
    // The outro still refreshes its beat timing on replacement with cut sync off.
    await page.getByRole("checkbox", { name: "Sync to beat" }).uncheck();
    const reimport = page.waitForRequest(
      (req) =>
        req.url().includes("/api/import?") &&
        req.headers()["x-slideshow-outro"] === "1",
    );
    await page.getByRole("tab", { name: "Import and sort" }).click();
    await page.getByLabel("Choose MP3").setInputFiles(music);
    await page.getByRole("tab", { name: "Finishing" }).click();
    await reimport;
    await expect(page.locator("header [role=status]")).toHaveText("Saved");
    const replacement = await read();
    expect(replacement.slideshow.beatGrid.beats).toEqual([]); // a steady tone
    expect(replacement.photoOutro.endFrame).toBe(360);
    await page
      .getByRole("button", { name: "Close project", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Open project", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Choose folder", exact: true })
      .click();
    await chooseFolder(page, folder);
    await page.getByRole("tab", { name: "Finishing" }).click();
    await expect(
      page.getByRole("checkbox", { name: "Photo grid outro" }),
    ).toBeChecked();
    await expect(
      page.getByLabel("Featured photo").locator("option:checked"),
    ).toHaveText("03-blue.png");
    await page
      .getByRole("button", { name: "Open in normal editor", exact: true })
      .click();
    await expect(page.locator("header [role=status]")).toHaveText("Saved");
    expect((await read()).photoOutro).toEqual(replacement.photoOutro);
    expect((await read()).slideshow).toBeUndefined();
  } finally {
    await page.goto("about:blank");
    await fs.rm(root, { recursive: true, force: true });
  }
});
