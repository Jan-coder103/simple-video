import { test, expect, type Page } from "@playwright/test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createProject, newClip, TICKS, type Project } from "../src/core";
async function recordMedia(page: Page) {
  await page.addInitScript(() => {
    (window as any).previewVideos = [];
    const create = document.createElement.bind(document);
    document.createElement = ((
      tag: string,
      options?: ElementCreationOptions,
    ) => {
      const el = create(tag, options);
      if (tag === "video") (window as any).previewVideos.push(el);
      return el;
    }) as typeof document.createElement;
  });
}
async function open(page: Page, folder: string) {
  await page.goto("/");
  await page.getByRole("button", { name: "Open project", exact: true }).click();
  await page
    .getByRole("button", { name: "Choose folder", exact: true })
    .click();
  await page.locator("#folder-path").fill(folder);
  await page.getByRole("button", { name: "Go to path", exact: true }).click();
  await expect(page.locator("#folder-path")).toHaveValue(folder);
  await page
    .getByRole("button", { name: "Choose this folder", exact: true })
    .click();
  await page.getByRole("button", { name: "Cut and edit", exact: true }).click();
}
async function seek(page: Page, seconds: number) {
  await page
    .getByRole("slider", { name: "Preview time", exact: true })
    .evaluate((el: HTMLInputElement, seconds) => {
      el.value = String(seconds * 30000);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }, seconds);
}
async function pixel(page: Page) {
  return page
    .locator(".editor-preview canvas")
    .evaluate((el: HTMLCanvasElement) => [
      ...el.getContext("2d")!.getImageData(el.width / 2, el.height / 2, 1, 1)
        .data,
    ]);
}
function project(): Project {
  const p = createProject("Preview performance", 640, 360);
  p.assets.push({
    id: "source",
    name: "source.webm",
    path: "media/source.webm",
    kind: "video",
    duration: 2 * TICKS,
    width: 64,
    height: 64,
    audio: true,
  });
  return p;
}
async function stop(page: Page) {
  const button = page.getByRole("button", {
    name: "Automatic previews: on",
    exact: true,
  });
  if (await button.count()) {
    await button.click();
    await expect(
      page.getByRole("button", {
        name: "Automatic previews: paused",
        exact: true,
      }),
    ).toBeVisible();
  }
}
test("loaded video and canvas survive selections, edits and tabs; the decoder pool stays bounded", async ({
  page,
}) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "video-persistent-"));
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await fs.mkdir(path.join(root, "media"));
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=red:s=64x64:r=30:d=2",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=2",
      "-c:v",
      "libvpx-vp9",
      "-c:a",
      "libopus",
      path.join(root, "media/source.webm"),
    ]);
    const p = project();
    for (let i = 0; i < 24; i++) {
      const c = newClip(p.assets[0]);
      c.start = i * 2 * TICKS;
      p.tracks[0].push(c);
    }
    // Two cuts fall within the initial lookahead. Store the later one first.
    const [first, nearest, later] = p.tracks[0];
    first.sourceOut = TICKS / 2;
    nearest.start = TICKS / 2;
    nearest.sourceIn = TICKS;
    later.start = 1.5 * TICKS;
    for (let i = 3; i < p.tracks[0].length; i++)
      p.tracks[0][i].start = 3.5 * TICKS + (i - 3) * 2 * TICKS;
    p.tracks[0].splice(1, 2, later, nearest);
    await fs.writeFile(
      path.join(root, "project.simplevideo.json"),
      JSON.stringify(p),
    );
    await recordMedia(page);
    await open(page, root);
    await stop(page);
    await expect.poll(async () => (await pixel(page))[0]).toBeGreaterThan(200);
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (window as any).previewVideos.filter((v: HTMLVideoElement) =>
              v.getAttribute("src"),
            ).length,
        ),
      )
      .toBeGreaterThanOrEqual(2);
    await expect
      .poll(() =>
        page.evaluate(() =>
          (window as any).previewVideos.some(
            (v: HTMLVideoElement) =>
              !!v.getAttribute("src") && Math.abs(v.currentTime - 1) < 0.1,
          ),
        ),
      )
      .toBe(true);
    await page.evaluate(() => {
      (window as any).savedCanvas = document.querySelector(
        ".editor-preview canvas",
      );
      (window as any).savedVideos = [...(window as any).previewVideos];
    });
    await page.locator(".time-clip").first().click();
    const exposure = page.getByRole("spinbutton", {
      name: "Exposure (stops)",
      exact: true,
    });
    await exposure.fill("-0.5");
    await exposure.press("Tab");
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await page
      .getByRole("button", { name: "Sound and music", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Cut and edit", exact: true })
      .click();
    expect(
      await page.evaluate(
        () =>
          (window as any).savedCanvas ===
          document.querySelector(".editor-preview canvas"),
      ),
    ).toBe(true);
    expect(
      await page.evaluate(() =>
        (window as any).savedVideos.every((v: HTMLVideoElement) =>
          v.getAttribute("src"),
        ),
      ),
    ).toBe(true);
    expect(
      await page.evaluate(() => (window as any).previewVideos.length),
    ).toBe(await page.evaluate(() => (window as any).savedVideos.length));
    await seek(page, 0.2);
    await page
      .getByRole("button", { name: "Cut at playhead", exact: true })
      .click();
    await expect(page.locator(".time-clip")).toHaveCount(25);
    for (let seconds = 4; seconds < 47; seconds += 3) {
      await seek(page, seconds);
      await expect
        .poll(async () => (await pixel(page))[0])
        .toBeGreaterThan(200);
      // Allow the requested decoder to load, rather than only testing the retained last frame.
      await expect
        .poll(() =>
          page.evaluate(() =>
            (window as any).previewVideos.some(
              (v: HTMLVideoElement) =>
                !!v.getAttribute("src") &&
                v.readyState >= 2 &&
                !v.seeking &&
                Math.abs(
                  v.currentTime -
                    ((Number(
                      document.querySelector<HTMLInputElement>(
                        '[aria-label="Preview time"]',
                      )!.value,
                    ) /
                      30000 -
                      3.5) %
                      2),
                ) < 0.15,
            ),
          ),
        )
        .toBe(true);
    }
    expect(
      await page.evaluate(
        () =>
          (window as any).previewVideos.filter((v: HTMLVideoElement) =>
            v.getAttribute("src"),
          ).length,
      ),
    ).toBeLessThanOrEqual(16);
    await page
      .getByRole("button", { name: "Close project", exact: true })
      .click();
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (window as any).previewVideos.filter((v: HTMLVideoElement) =>
              v.getAttribute("src"),
            ).length,
        ),
      )
      .toBe(0);
    expect(errors).toEqual([]);
  } finally {
    await page.goto("about:blank");
    await fs.rm(root, { recursive: true, force: true });
  }
});
test("automatic sections become usable progressively, keep source timing across boundaries and fall back safely", async ({
  page,
  request,
}) => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "video-progressive-ui-"),
  );
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await fs.mkdir(path.join(root, "media"));
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=red:s=64x64:r=10:d=30",
      "-f",
      "lavfi",
      "-i",
      "color=blue:s=64x64:r=10:d=5",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=35",
      "-filter_complex",
      "[0:v][1:v]concat=n=2:v=1:a=0[v]",
      "-map",
      "[v]",
      "-map",
      "2:a",
      "-c:v",
      "libvpx-vp9",
      "-c:a",
      "libopus",
      path.join(root, "media/source.webm"),
    ]);
    const p = project();
    p.assets[0].duration = 35 * TICKS;
    p.tracks[0].push(newClip(p.assets[0]));
    await fs.writeFile(
      path.join(root, "project.simplevideo.json"),
      JSON.stringify(p),
    );
    await recordMedia(page);
    await open(page, root);
    await expect
      .poll(
        () =>
          page.evaluate(() =>
            (window as any).previewVideos.some(
              (v: HTMLVideoElement) =>
                v.src.includes("previewChunk=0") && v.readyState >= 2,
            ),
          ),
        { timeout: 20000 },
      )
      .toBe(true);
    const cache = path.join(root, ".cache/source.webm");
    await expect
      .poll(async () => await fs.readdir(cache), { timeout: 20000 })
      .toContain("preview-v2-30.webm");
    await seek(page, 31);
    await expect.poll(async () => (await pixel(page))[2]).toBeGreaterThan(200);
    await expect
      .poll(() =>
        page.evaluate(() =>
          (window as any).previewVideos.some(
            (v: HTMLVideoElement) =>
              v.src.includes("previewChunk=30") &&
              Math.abs(v.currentTime - 1) < 0.15,
          ),
        ),
      )
      .toBe(true);
    await seek(page, 29.8);
    await page.getByRole("button", { name: "Play", exact: true }).click();
    await expect
      .poll(
        () =>
          page
            .getByRole("slider", { name: "Preview time", exact: true })
            .inputValue(),
        { timeout: 15000 },
      )
      .not.toBe(String(29.8 * TICKS));
    await expect
      .poll(
        async () =>
          Number(
            await page
              .getByRole("slider", { name: "Preview time", exact: true })
              .inputValue(),
          ),
        { timeout: 15000 },
      )
      .toBeGreaterThan(30.5 * TICKS);
    await page.getByRole("button", { name: "Pause", exact: true }).click();
    await expect.poll(async () => (await pixel(page))[2]).toBeGreaterThan(200);
    await stop(page);
    const token = (await page
      .locator('meta[name="app-token"]')
      .getAttribute("content"))!;
    const headers = { "x-app-token": token };
    for (const start of [-30, 1, "../../media/source.webm"]) {
      expect(
        (
          await request.get(
            `/api/media?project=${p.id}&asset=source&previewChunk=${encodeURIComponent(String(start))}`,
            { headers },
          )
        ).ok(),
      ).toBe(false);
    }
    await page
      .getByRole("button", { name: "Clear media cache", exact: true })
      .click();
    await expect
      .poll(async () => (await pixel(page))[2], { timeout: 15000 })
      .toBeGreaterThan(200);
    expect(
      await page.evaluate(() =>
        (window as any).previewVideos.some(
          (v: HTMLVideoElement) =>
            v.getAttribute("src") && v.src.includes("previewChunk="),
        ),
      ),
    ).toBe(false);
    await page
      .getByRole("button", { name: "Automatic previews: paused", exact: true })
      .click();
    await expect
      .poll(
        () =>
          page.evaluate(() =>
            (window as any).previewVideos.some(
              (v: HTMLVideoElement) =>
                v.getAttribute("src") &&
                v.src.includes("previewChunk=30") &&
                v.readyState >= 2,
            ),
          ),
        { timeout: 20000 },
      )
      .toBe(true);
    await stop(page);
    expect(errors).toEqual([]);
  } finally {
    await page.goto("about:blank");
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("paused seek redraws when delayed media arrives and the long ruler follows scrolling", async ({
  page,
}) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "video-paused-seek-"));
  let unblock!: () => void;
  const gate = new Promise<void>((resolve) => {
    unblock = resolve;
  });
  try {
    await fs.mkdir(path.join(root, "media"));
    const p = createProject("Paused seek", 640, 360);
    for (const [color, start] of [
      ["red", 0],
      ["blue", 2999],
    ] as const) {
      const file = "media/" + color + ".png";
      execFileSync("ffmpeg", [
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=" + color + ":s=64x64",
        "-frames:v",
        "1",
        path.join(root, file),
      ]);
      const asset = {
        id: color,
        name: color,
        path: file,
        kind: "image" as const,
        duration: 0,
        audio: false,
        width: 64,
        height: 64,
      };
      p.assets.push(asset);
      p.tracks[0].push({ ...newClip(asset), start: start * TICKS });
    }
    await fs.writeFile(
      path.join(root, "project.simplevideo.json"),
      JSON.stringify(p),
    );
    await page.route("**/api/media?*", async (route) => {
      if (new URL(route.request().url()).searchParams.get("asset") === "blue")
        await gate;
      await route.continue();
    });
    await open(page, root);
    await expect.poll(async () => (await pixel(page))[0]).toBeGreaterThan(200);
    const requested = page.waitForRequest(
      (r) =>
        r.url().includes("/api/media?") &&
        new URL(r.url()).searchParams.get("asset") === "blue",
    );
    await seek(page, 3000);
    await requested;
    expect((await pixel(page))[0]).toBeGreaterThan(200);
    unblock();
    await expect.poll(async () => (await pixel(page))[2]).toBeGreaterThan(200);
    const labels = page.locator(".ruler span");
    await page.locator(".timeline-scroll").evaluate((el) => {
      el.scrollLeft = el.scrollWidth;
    });
    await expect
      .poll(async () => parseInt(await labels.first().innerText()))
      .toBeGreaterThan(2900);
    expect(await labels.count()).toBeLessThan(30);
    expect(
      await page.locator(".editor-preview canvas").evaluate(async (el) => {
        const ctx = (el as HTMLCanvasElement).getContext("2d")!;
        const fill = ctx.fillRect;
        let paints = 0;
        ctx.fillRect = function (...args) {
          paints++;
          fill.apply(this, args);
        };
        await new Promise((resolve) => setTimeout(resolve, 300));
        ctx.fillRect = fill;
        return paints;
      }),
    ).toBe(0);
  } finally {
    unblock();
    await page.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});
