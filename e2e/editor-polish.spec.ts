import { test, expect } from "@playwright/test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createProject } from "../src/core";

test("start fragments animate, respect reduced motion, and persist through setup", async ({
  page,
}) => {
  await page.goto("/");
  const background = page.locator(".start-background");
  await expect(background).toHaveCount(1);
  expect(await background.boundingBox()).toMatchObject({
    width: 1280,
    height: 720,
  });
  const snapshot = () =>
    background.evaluate((el: HTMLCanvasElement) => el.toDataURL());
  const first = await snapshot();
  await expect.poll(snapshot).not.toBe(first);
  await page.getByRole("button", { name: "New project" }).click();
  await expect(background).toHaveCount(1);
  await page.getByRole("button", { name: "16:9", exact: true }).click();
  await expect(page.locator("#name")).toBeVisible();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForTimeout(100);
  const still = await snapshot();
  await page.mouse.move(900, 400);
  await page.waitForTimeout(200);
  expect(await snapshot()).toBe(still);
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.screenshot({ path: "test-results/start-fragments.png" });
});

test("fullscreen survives editor renders; compact drag previews and timeline drop guides work", async ({
  page,
}) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "video-polish-"));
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
      "color=red:s=64x64",
      "-frames:v",
      "1",
      path.join(root, "media/still.png"),
    ]);
    const project = createProject("Polish test", 1280, 720);
    project.assets.push({
      id: "still",
      name: "still.png",
      path: "media/still.png",
      kind: "image",
      duration: 0,
      width: 64,
      height: 64,
      audio: false,
    });
    await fs.writeFile(
      path.join(root, "project.simplevideo.json"),
      JSON.stringify(project),
    );
    await page.goto("/");
    await page
      .getByRole("button", { name: "Open project", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Choose folder", exact: true })
      .click();
    await page.locator("#folder-path").fill(root);
    await page.getByRole("button", { name: "Go to path", exact: true }).click();
    await expect(page.locator("#folder-path")).toHaveValue(root);
    await page
      .getByRole("button", { name: "Choose this folder", exact: true })
      .click();
    await expect(page.locator(".start-background")).toHaveCount(0);
    await page
      .getByRole("button", { name: "Enter fullscreen", exact: true })
      .click();
    await expect
      .poll(() => page.evaluate(() => !!document.fullscreenElement))
      .toBe(true);
    await expect(
      page.getByRole("button", { name: "Exit fullscreen" }),
    ).toHaveAttribute("aria-pressed", "true");
    await page
      .getByRole("button", { name: "Cut and edit", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Exit fullscreen", exact: true })
      .click();
    await expect
      .poll(() => page.evaluate(() => !!document.fullscreenElement))
      .toBe(false);
    await expect(
      page.getByRole("button", { name: "Enter fullscreen" }),
    ).toHaveAttribute("aria-pressed", "false");
    await expect
      .poll(() =>
        page
          .locator(".asset img")
          .evaluate((el: HTMLImageElement) => el.naturalWidth),
      )
      .toBeGreaterThan(0);
    // Capture the exact raster given to the browser, including its loaded thumbnail.
    const raster = await page.locator(".asset").evaluate((el) => {
      const transfer = new DataTransfer();
      let width = 0,
        height = 0;
      transfer.setDragImage = (image) => {
        width = image.clientWidth;
        height = image.clientHeight;
      };
      el.dispatchEvent(
        new DragEvent("dragstart", { bubbles: true, dataTransfer: transfer }),
      );
      const canvas = document.querySelector<HTMLCanvasElement>(
        ".media-drag-preview",
      )!;
      const pixel = Array.from(
        canvas.getContext("2d")!.getImageData(224, 100, 1, 1).data,
      );
      el.dispatchEvent(new DragEvent("dragend", { bubbles: true }));
      return { width, height, pixel };
    });
    expect(raster.width).toBe(224);
    expect(raster.height).toBe(148);
    expect(raster.pixel[0]).toBeGreaterThan(240);
    expect(raster.pixel[1]).toBeLessThan(20);
    await expect(page.locator(".media-drag-preview")).toHaveCount(0);
    const row = page.locator(".time-track").first();
    await row.evaluate((el) => {
      const transfer = new DataTransfer();
      transfer.setData("application/simplevideo-asset", "still");
      const rect = el.getBoundingClientRect();
      el.dispatchEvent(
        new DragEvent("dragover", {
          bubbles: true,
          cancelable: true,
          dataTransfer: transfer,
          clientX: rect.left + 100,
        }),
      );
    });
    await expect(page.locator(".clip-drop-preview")).toContainText("Drop at");
    await page.screenshot({ path: "test-results/timeline-drop-guide.png" });
    await row.evaluate((el) => {
      const transfer = new DataTransfer();
      transfer.setData("application/simplevideo-asset", "still");
      const rect = el.getBoundingClientRect();
      el.dispatchEvent(
        new DragEvent("drop", {
          bubbles: true,
          cancelable: true,
          dataTransfer: transfer,
          clientX: rect.left + 100,
        }),
      );
    });
    await expect(page.locator(".time-clip")).toHaveCount(1);
    await expect(page.locator(".clip-drop-preview")).toHaveCount(0);
    await page.locator(".asset").dragTo(page.locator(".time-track").nth(1), {
      targetPosition: { x: 200, y: 40 },
    });
    await expect(page.locator(".time-clip")).toHaveCount(2);
    await expect(page.locator(".media-drag-preview")).toHaveCount(0);
    await page
      .getByRole("button", { name: "Close project", exact: true })
      .click();
    await expect(page.locator(".start-background")).toHaveCount(1);
    expect(errors).toEqual([]);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
