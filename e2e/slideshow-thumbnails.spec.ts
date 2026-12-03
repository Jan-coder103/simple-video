import { test, expect } from "@playwright/test";
import { promises as fs } from "node:fs";
import { execFileSync } from "node:child_process";
import { createProject } from "../src/core";
import { buildSlideshow } from "../src/slideshow";

test("JPEG thumbnails load and a failed thumbnail falls back without reloading on ordering", async ({
  page,
}) => {
  const root = await fs.mkdtemp("/tmp/slideshow-thumbnails-");
  try {
    await fs.mkdir(`${root}/media`);
    const p = createProject("JPEG thumbnails", 1920, 1080);
    p.slideshow = { seconds: 2, selected: [] };
    for (const [id, ext] of [
      ["jpeg", "jpg"],
      ["png", "png"],
      ["fallback", "jpeg"],
    ]) {
      execFileSync("ffmpeg", [
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=teal:s=320x480",
        "-frames:v",
        "1",
        `${root}/media/${id}.${ext}`,
      ]);
      p.assets.push({
        id,
        name: `${id}.${ext}`,
        path: `media/${id}.${ext}`,
        kind: "image",
        width: 320,
        height: 480,
        duration: 0,
        audio: false,
      });
    }
    await fs.writeFile(
      `${root}/project.simplevideo.json`,
      JSON.stringify(buildSlideshow(p)),
    );
    let failedRequests = 0;
    await page.route("**/api/thumbnail?**", async (route) => {
      const url = new URL(route.request().url());
      if (
        url.searchParams.get("asset") === "fallback" &&
        !url.searchParams.has("preview")
      ) {
        failedRequests++;
        await route.fulfill({ status: 500, body: "Thumbnail unavailable" });
      } else await route.continue();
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
    const images = page.locator(".slideshow-grid img");
    await expect(images).toHaveCount(3);
    await expect
      .poll(() =>
        images.evaluateAll((nodes) =>
          nodes.every(
            (node) =>
              (node as HTMLImageElement).complete &&
              (node as HTMLImageElement).naturalWidth > 0,
          ),
        ),
      )
      .toBe(true);
    for (const id of ["jpeg", "png"]) {
      const image = page.locator(`[data-asset-id="${id}"] img`);
      await expect(image).toHaveAttribute("src", /\/api\/thumbnail\?/);
      expect(
        await image.evaluate((img: HTMLImageElement) => img.naturalWidth),
      ).toBeLessThanOrEqual(240);
    }
    const fallback = page.locator('[data-asset-id="fallback"] img');
    await expect(fallback).toHaveAttribute("src", /\/api\/media\?/);
    await images.evaluateAll((nodes) => {
      (window as any).__loadedThumbs = nodes;
    });
    await page
      .getByRole("button", { name: "Order jpeg.jpg", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Order fallback.jpeg", exact: true })
      .click();
    expect(
      await images.evaluateAll((nodes) =>
        nodes.every(
          (node, i) =>
            node === (window as any).__loadedThumbs[i] &&
            (node as HTMLImageElement).naturalWidth > 0,
        ),
      ),
    ).toBe(true);
    expect(failedRequests).toBe(1);
    // The higher-resolution preview path must also handle JPEGs without seeking.
    const previewUrl = await page
      .locator('[data-asset-id="jpeg"] img')
      .getAttribute("src");
    const size = await page.evaluate(async (url) => {
      const response = await fetch(url + "&preview=1");
      if (!response.ok) throw Error(await response.text());
      const bitmap = await createImageBitmap(await response.blob());
      const size = [bitmap.width, bitmap.height];
      bitmap.close();
      return size;
    }, previewUrl!);
    expect(size).toEqual([320, 480]);
  } finally {
    await page.goto("about:blank");
    await fs.rm(root, { recursive: true, force: true });
  }
});
