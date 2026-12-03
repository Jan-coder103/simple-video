import { test, expect } from "@playwright/test";
import { promises as fs } from "node:fs";
import { execFileSync } from "node:child_process";
import { createProject } from "../src/core";
import { buildSlideshow } from "../src/slideshow";

test("slideshow decodes a bounded lookahead, buffers without advancing, and reuses prepared images", async ({
  page,
}) => {
  const root = await fs.mkdtemp("/tmp/slideshow-buffering-");
  try {
    await fs.mkdir(`${root}/media`);
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=teal:s=1920x1080",
      "-frames:v",
      "1",
      `${root}/media/photo.png`,
    ]);
    const p = createProject("Buffering", 3840, 2160);
    p.slideshow = { seconds: 0.5, selected: [] };
    p.assets = Array.from({ length: 30 }, (_, i) => ({
      id: `photo${i}`,
      name: `${i}.png`,
      path: "media/photo.png",
      kind: "image" as const,
      width: 1920,
      height: 1080,
      duration: 0,
      audio: false,
    }));
    await fs.writeFile(
      `${root}/project.simplevideo.json`,
      JSON.stringify(buildSlideshow(p)),
    );
    await page.addInitScript(() => {
      const decode = HTMLImageElement.prototype.decode;
      let release!: () => void;
      const hold = new Promise<void>((resolve) => {
        release = resolve;
      });
      (window as any).__releasePreview = release;
      HTMLImageElement.prototype.decode = async function () {
        if (this.src.includes("preview=1")) await hold;
        await decode.call(this);
      };
    });
    const prepared = new Set<string>();
    page.on("request", (request) => {
      if (request.url().includes("preview=1")) prepared.add(request.url());
    });
    await page.goto("/");
    await page
      .getByRole("button", { name: "Open project", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Choose folder", exact: true })
      .click();
    await page.locator("#folder-path").fill(root);
    await page.getByRole("button", { name: "Go to path", exact: true }).click();
    await page
      .getByRole("button", { name: "Choose this folder", exact: true })
      .click();
    await page.getByRole("tab", { name: "Finishing" }).click();
    await expect.poll(() => prepared.size).toBeGreaterThan(2);
    expect(prepared.size).toBeLessThanOrEqual(12);
    const transport = page.locator("[data-playback]");
    await transport.click();
    await expect(transport).toHaveAttribute("data-transport", "buffering");
    await expect(page.locator(".preview-buffer-status")).toContainText(
      "Preparing preview",
    );
    await expect(
      page.getByRole("slider", { name: "Preview time" }),
    ).toHaveValue("0");
    await transport.click();
    await page.evaluate(() => (window as any).__releasePreview());
    await expect(transport).toHaveAttribute("data-transport", "paused");
    await expect(
      page.getByRole("slider", { name: "Preview time" }),
    ).toHaveValue("0");
    await transport.click();
    await expect
      .poll(async () =>
        Number(
          await page.getByRole("slider", { name: "Preview time" }).inputValue(),
        ),
      )
      .toBeGreaterThan(30000);
    await transport.click();
    expect(
      await page
        .locator(".export-preview canvas")
        .evaluate((el: HTMLCanvasElement) => el.width),
    ).toBe(1280);
    const url = [...prepared][0];
    const imageSize = await page.evaluate(async (url) => {
      const response = await fetch(url);
      const bitmap = await createImageBitmap(await response.blob());
      const size = [bitmap.width, bitmap.height];
      bitmap.close();
      return size;
    }, url);
    expect(imageSize).toEqual([1280, 720]);
    const disk = JSON.parse(
      await fs.readFile(`${root}/project.simplevideo.json`, "utf8"),
    );
    expect([disk.width, disk.height]).toEqual([3840, 2160]);
  } finally {
    await page.goto("about:blank");
    await fs.rm(root, { recursive: true, force: true });
  }
});
