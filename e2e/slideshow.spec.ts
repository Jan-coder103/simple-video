import { test, expect, type Page } from "@playwright/test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
async function folder(page: Page, value: string) {
  await page.locator("#folder-path").fill(value);
  await page.getByRole("button", { name: "Go to path", exact: true }).click();
  await expect(page.locator("#folder-path")).toHaveValue(value);
  await page
    .getByRole("button", { name: "Choose this folder", exact: true })
    .click();
}
test("images workstation imports, numbers, clears prefix, persists, loops preview, exports and hands off", async ({
  page,
}) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "slideshow-ui-"));
  const failures: string[] = [];
  page.on("pageerror", (e) => failures.push(e.message));
  try {
    const source = path.join(root, "source.png"),
      music = path.join(root, "music.mp3");
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=red:s=64x128",
      "-frames:v",
      "1",
      source,
    ]);
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=0.5",
      "-c:a",
      "libmp3lame",
      music,
    ]);
    await page.goto("/");
    await page.getByRole("button", { name: "New project" }).click();
    await page.getByRole("button", { name: "16:9", exact: true }).click();
    await page.getByRole("combobox", { name: "Resolution" }).selectOption("0");
    await page.locator("#name").fill("Images project");
    await page
      .getByRole("button", { name: "Choose folder and create" })
      .click();
    await folder(page, root);
    await expect(
      page.getByRole("button", { name: "Normal editor", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Images to video edit", exact: true })
      .click();
    await page.getByRole("tab", { name: "Export", exact: true }).click();
    const go = page.getByRole("button", {
      name: "Go — choose output folder and export",
      exact: true,
    });
    await expect(go).toBeDisabled();
    await page.getByRole("tab", { name: "Import and sort" }).click();

    const buffer = await fs.readFile(source);
    await page.getByLabel("Choose images", { exact: true }).setInputFiles(
      ["10.png", "2.png", "1.png"].map((name) => ({
        name,
        mimeType: "image/png",
        buffer,
      })),
    );
    await expect(page.locator(".slideshow-card")).toHaveCount(3);
    await expect(page.locator("header [role=status]")).toHaveText("Saved");
    await page.evaluate((bytes) => {
      const transfer = new DataTransfer();
      transfer.items.add(
        new File([new Uint8Array(bytes)], "4.png", { type: "image/png" }),
      );
      document.querySelector(".slideshow-grid")!.dispatchEvent(
        new DragEvent("drop", {
          bubbles: true,
          cancelable: true,
          dataTransfer: transfer,
        }),
      );
    }, Array.from(buffer));
    await expect(page.locator(".slideshow-card")).toHaveCount(4);
    await expect(page.locator("header [role=status]")).toHaveText("Saved");
    for (const name of ["10.png", "4.png", "2.png"])
      await page
        .getByRole("button", { name: `Order ${name}`, exact: true })
        .click();
    await expect(
      page.getByRole("button", { name: "Order 4.png", exact: true }),
    ).toContainText("2");
    await page
      .getByRole("button", { name: "Order 4.png", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Order 10.png", exact: true }),
    ).toHaveAttribute("aria-pressed", "false");
    await expect(
      page.getByRole("button", { name: "Order 4.png", exact: true }),
    ).toHaveAttribute("aria-pressed", "false");
    await expect(
      page.getByRole("button", { name: "Order 2.png", exact: true }),
    ).toContainText("1");
    await page
      .getByRole("button", { name: "Reset order", exact: true })
      .click();
    await expect(
      page.locator('.slideshow-image[aria-pressed="true"]'),
    ).toHaveCount(0);
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Order 2.png", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await page
      .getByRole("button", { name: "Remove 1.png", exact: true })
      .click();
    await expect(page.locator(".slideshow-card")).toHaveCount(3);
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(page.locator(".slideshow-card")).toHaveCount(4);
    await page
      .getByRole("button", { name: "Order 10.png", exact: true })
      .focus();
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("button", { name: "Order 10.png", exact: true }),
    ).toBeFocused();
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await page.getByRole("tab", { name: "Finishing" }).click();
    await page
      .getByRole("combobox", { name: "Time per image", exact: true })
      .selectOption("1");
    await page.getByRole("tab", { name: "Import and sort" }).click();
    await page.getByLabel("Choose MP3", { exact: true }).setInputFiles(music);
    await page.getByRole("tab", { name: "Finishing" }).click();
    await expect(page.locator("header [role=status]")).toHaveText("Saved");
    await page.getByRole("tab", { name: "Export", exact: true }).click();
    await expect(go).toBeEnabled();
    await page.getByRole("tab", { name: "Import and sort" }).click();

    // Reject oversized batches without partially importing them.
    await page.getByLabel("Choose images", { exact: true }).setInputFiles(
      Array.from({ length: 97 }, (_, i) => ({
        name: `extra${i}.png`,
        mimeType: "image/png",
        buffer,
      })),
    );
    await expect(page.getByRole("alert")).toContainText(
      "up to 100 images total",
    );
    await expect(page.locator(".slideshow-card")).toHaveCount(4);
    const projectPath = path.join(root, "Images project"),
      manifest = path.join(projectPath, "project.simplevideo.json");
    await page
      .getByRole("button", { name: "Close project", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Open project", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Choose folder", exact: true })
      .click();
    await folder(page, projectPath);
    await expect(
      page.getByRole("tab", { name: "Import and sort", exact: true }),
    ).toBeVisible();
    await page.getByRole("tab", { name: "Finishing" }).click();

    await expect(
      page.getByRole("combobox", { name: "Time per image" }),
    ).toHaveValue("1");
    await page.getByRole("tab", { name: "Import and sort" }).click();
    await expect(
      page.getByRole("button", { name: "Order 2.png", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("tab", { name: "Export", exact: true }).click();
    await page.locator("[data-playback]").click();
    await expect
      .poll(
        async () =>
          Number(
            await page
              .getByRole("slider", { name: "Preview time" })
              .inputValue(),
          ),
        { timeout: 15000 },
      )
      .toBeGreaterThan(2 * 30000);
    await page.keyboard.press("Space");
    await expect(page.locator("[data-playback]")).toHaveAttribute(
      "aria-label",
      "Play",
    );
    await page
      .getByRole("combobox", { name: "Export file type" })
      .selectOption("h264-mp4");
    await page.locator("#output").fill("slideshow.mp4");
    await go.click();
    await folder(page, root);
    await expect(page.locator("#export-status")).toContainText("Exported to", {
      timeout: 45000,
    });
    const metadata = JSON.parse(
      execFileSync(
        "ffprobe",
        [
          "-v",
          "error",
          "-show_format",
          "-of",
          "json",
          path.join(root, "slideshow.mp4"),
        ],
        { encoding: "utf8" },
      ),
    );
    expect(Math.abs(Number(metadata.format.duration) - 4)).toBeLessThan(0.1);
    const disk = JSON.parse(await fs.readFile(manifest, "utf8"));
    expect(
      disk.tracks[0].map(
        (c: any) => disk.assets.find((a: any) => a.id === c.assetId).name,
      ),
    ).toEqual(["2.png", "1.png", "4.png", "10.png"]);
    expect(disk.music.sourceOut).toBe(120000);
    await page.setViewportSize({ width: 1024, height: 768 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: "test-results/images-workstation.png",
      fullPage: true,
    });
    await page
      .getByRole("button", { name: "Open in normal editor", exact: true })
      .click();
    await expect(page.locator(".time-clip")).toHaveCount(4);
    await expect(page.locator("header [role=status]")).toHaveText("Saved");
    expect(
      JSON.parse(await fs.readFile(manifest, "utf8")).slideshow,
    ).toBeUndefined();
    expect(failures).toEqual([]);
  } finally {
    await page.goto("about:blank");
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("beat sync analyzes an MP3, persists, falls back on replacement and hands off exact cuts", async ({
  page,
}) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "slideshow-beat-ui-"));
  const ffmpeg = (filter: string, file: string, args: string[] = []) =>
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      filter,
      ...args,
      file,
    ]);
  try {
    const source = path.join(root, "still.png");
    const music = path.join(root, "clicks.mp3");
    const noBeat = path.join(root, "tone.mp3");
    ffmpeg("color=red:s=64x64", source, ["-frames:v", "1"]);
    ffmpeg(
      "aevalsrc=if(gte(t\\,0.27)*lt(mod(t-0.27\\,0.5)\\,0.04)\\,0.8*sin(2*PI*920*t)\\,0):s=44100:d=2.4",
      music,
      ["-c:a", "libmp3lame"],
    );
    ffmpeg("sine=frequency=440:duration=2.4", noBeat, ["-c:a", "libmp3lame"]);
    await page.goto("/");
    await page.getByRole("button", { name: "New project" }).click();
    await page.getByRole("button", { name: "16:9", exact: true }).click();
    await page.getByRole("combobox", { name: "Resolution" }).selectOption("0");
    await page.locator("#name").fill("Beat project");
    await page
      .getByRole("button", { name: "Choose folder and create" })
      .click();
    await folder(page, root);
    await page
      .getByRole("button", { name: "Images to video edit", exact: true })
      .click();

    const sync = page.getByRole("checkbox", { name: "Sync to beat" });
    const beatStatus = page.locator("[data-beat-status]");
    await page.getByRole("tab", { name: "Finishing" }).click();
    await expect(sync).toBeDisabled();
    await page.getByRole("tab", { name: "Import and sort" }).click();

    const images = await fs.readFile(source);
    await page.getByLabel("Choose images", { exact: true }).setInputFiles(
      ["1.png", "2.png", "3.png", "4.png"].map((name) => ({
        name,
        mimeType: "image/png",
        buffer: images,
      })),
    );
    await expect(page.locator("header [role=status]")).toHaveText("Saved");
    await page.getByRole("tab", { name: "Finishing" }).click();
    await page
      .getByRole("combobox", { name: "Time per image" })
      .selectOption("1");
    await page.getByRole("tab", { name: "Import and sort" }).click();
    await page.getByLabel("Choose MP3").setInputFiles(music);
    await page.getByRole("tab", { name: "Finishing" }).click();
    await expect(sync).toBeEnabled();
    await sync.check();
    await expect(beatStatus).toContainText("Beat sync on");
    await expect(page.locator("header [role=status]")).toHaveText("Saved");
    const projectPath = path.join(root, "Beat project");
    const manifest = path.join(projectPath, "project.simplevideo.json");
    const read = async () => JSON.parse(await fs.readFile(manifest, "utf8"));
    const starts = (disk: Awaited<ReturnType<typeof read>>) =>
      disk.tracks[0].map((c: { start: number }) => c.start);
    const synced = starts(await read());
    expect(synced).not.toEqual([0, 30000, 60000, 90000]);

    await page
      .getByRole("button", { name: "Close project", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Open project", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Choose folder", exact: true })
      .click();
    await folder(page, projectPath);
    await page.getByRole("tab", { name: "Finishing" }).click();
    await expect(sync).toBeChecked();
    await expect(beatStatus).toContainText("Beat sync on");

    await page.getByRole("tab", { name: "Import and sort" }).click();
    await page.getByLabel("Choose MP3").setInputFiles(noBeat);
    await page.getByRole("tab", { name: "Finishing" }).click();
    await expect(beatStatus).toContainText("Using the fixed time preset");
    await expect(page.locator("header [role=status]")).toHaveText("Saved");
    expect(starts(await read())).toEqual([0, 30000, 60000, 90000]);

    await page.getByRole("tab", { name: "Import and sort" }).click();
    await page.getByLabel("Choose MP3").setInputFiles(music);
    await page.getByRole("tab", { name: "Finishing" }).click();
    await expect(beatStatus).toContainText("Beat sync on");
    await expect(page.locator("header [role=status]")).toHaveText("Saved");
    expect(starts(await read())).toEqual(synced);
    await sync.uncheck();
    await expect(page.locator("header [role=status]")).toHaveText("Saved");
    expect(starts(await read())).toEqual([0, 30000, 60000, 90000]);
    await sync.check();
    await page
      .getByRole("button", { name: "Open in normal editor", exact: true })
      .click();
    await expect(page.locator(".time-clip")).toHaveCount(4);
    await expect(page.locator("header [role=status]")).toHaveText("Saved");
    const handedOff = await read();
    expect(handedOff.slideshow).toBeUndefined();
    expect(starts(handedOff)).toEqual(synced);
  } finally {
    await page.goto("about:blank");
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("drop effects work without beat sync, match the preview frame and reanalyze a replacement", async ({
  page,
}) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "slideshow-drop-ui-"));
  const ffmpeg = (filter: string, file: string, args: string[] = []) =>
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      filter,
      ...args,
      file,
    ]);
  try {
    const source = path.join(root, "still.png");
    const music = path.join(root, "drop.mp3");
    const flat = path.join(root, "flat.mp3");
    ffmpeg(
      "color=black:s=64x64,drawbox=x=0:y=0:w=32:h=64:c=white:t=fill",
      source,
      ["-frames:v", "1"],
    );
    ffmpeg(
      "aevalsrc=(0.55*sin(2*PI*62*t)+0.21*sin(2*PI*622*t))*if(lt(t\\,2)\\,0.10\\,0.85):s=44100:d=3",
      music,
      ["-c:a", "libmp3lame"],
    );
    ffmpeg("sine=frequency=440:duration=3", flat, ["-c:a", "libmp3lame"]);
    await page.goto("/");
    await page.getByRole("button", { name: "New project" }).click();
    await page.getByRole("button", { name: "16:9", exact: true }).click();
    await page.getByRole("combobox", { name: "Resolution" }).selectOption("0");
    await page.locator("#name").fill("Drop project");
    await page
      .getByRole("button", { name: "Choose folder and create" })
      .click();
    await folder(page, root);
    await page
      .getByRole("button", { name: "Images to video edit", exact: true })
      .click();
    const flash = page.getByRole("checkbox", { name: "Drop flashes" });
    const shake = page.getByRole("checkbox", { name: "Drop screen shake" });
    const status = page.locator("[data-impact-status]");
    await page.getByRole("tab", { name: "Finishing" }).click();
    await expect(flash).toBeDisabled();
    await expect(shake).not.toBeChecked();
    await page.getByRole("tab", { name: "Import and sort" }).click();

    await page.getByLabel("Choose images").setInputFiles(source);
    await expect(page.locator("header [role=status]")).toHaveText("Saved");
    await page.getByRole("tab", { name: "Finishing" }).click();
    await page
      .getByRole("combobox", { name: "Time per image" })
      .selectOption("5");
    await page.getByRole("tab", { name: "Import and sort" }).click();
    await page.getByLabel("Choose MP3").setInputFiles(music);
    await page.getByRole("tab", { name: "Finishing" }).click();
    await expect(flash).toBeEnabled();
    await flash.check();
    await expect(status).toContainText("1 music accent");
    await shake.check();
    await expect(
      page.getByRole("checkbox", { name: "Sync to beat" }),
    ).not.toBeChecked();
    await expect(page.locator("header [role=status]")).toHaveText("Saved");

    const projectPath = path.join(root, "Drop project");
    const manifest = path.join(projectPath, "project.simplevideo.json");
    const read = async () => JSON.parse(await fs.readFile(manifest, "utf8"));
    const effects = (await read()).impactEffects;
    expect(effects).toMatchObject({ flash: true, shake: true });
    const hit = effects.frames[0];
    const slider = page.getByRole("slider", { name: "Preview time" });
    const seek = async (frame: number) =>
      slider.evaluate((node, tick) => {
        const input = node as HTMLInputElement;
        input.value = String(tick);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }, frame * 1000);
    const pixel = (middle: boolean) =>
      page.locator(".export-preview canvas").evaluate((node, center) => {
        const c = node as HTMLCanvasElement;
        return c
          .getContext("2d")!
          .getImageData(center ? c.width / 2 + 12 : 30, c.height / 2, 1, 1)
          .data[0];
      }, middle);
    await seek(hit - 1);
    await expect.poll(() => pixel(false)).toBeLessThan(12);
    await expect.poll(() => pixel(true)).toBeLessThan(45);
    await seek(hit);
    await expect.poll(() => pixel(false)).toBeGreaterThan(35);
    await expect.poll(() => pixel(true)).toBeGreaterThan(180);
    await seek(hit + 5);
    await expect.poll(() => pixel(false)).toBeLessThan(12);
    await expect.poll(() => pixel(true)).toBeLessThan(45);

    await page
      .getByRole("button", { name: "Close project", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Open project", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Choose folder", exact: true })
      .click();
    await folder(page, projectPath);
    await page.getByRole("tab", { name: "Finishing" }).click();
    await expect(flash).toBeChecked();
    await expect(shake).toBeChecked();
    await expect(status).toContainText("1 music accent");
    await page.getByRole("tab", { name: "Import and sort" }).click();
    await page.getByLabel("Choose MP3").setInputFiles(flat);
    await page.getByRole("tab", { name: "Finishing" }).click();
    await expect(status).toContainText("No strong music accents");
    await expect(page.locator("header [role=status]")).toHaveText("Saved");
    expect((await read()).impactEffects).toBeUndefined();
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(status).toContainText("1 music accent");
    await page
      .getByRole("button", { name: "Open in normal editor", exact: true })
      .click();
    await expect(page.locator("header [role=status]")).toHaveText("Saved");
    expect((await read()).impactEffects).toEqual(effects);
  } finally {
    await page.goto("about:blank");
    await fs.rm(root, { recursive: true, force: true });
  }
});
