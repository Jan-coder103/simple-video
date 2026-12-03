import { test, expect } from "@playwright/test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createProject, newClip, TICKS } from "../src/core";
import { Store } from "../server/storage";

test("color controls preview live, compare, copy/paste, undo, reset and persist", async ({
  page,
}) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "video-color-ui-"));
  const failures: string[] = [];
  page.on("pageerror", (e) => failures.push(e.message));
  try {
    await fs.mkdir(path.join(root, "media"));
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=0x804020:s=64x64",
      "-frames:v",
      "1",
      path.join(root, "media/still.png"),
    ]);
    const p = createProject("Color UI", 640, 360);
    p.assets.push({
      id: "still",
      name: "still.png",
      path: "media/still.png",
      kind: "image",
      duration: 0,
      width: 64,
      height: 64,
      audio: false,
    });
    p.tracks[0].push(newClip(p.assets[0]), newClip(p.assets[0]));
    p.tracks[0][1].start = 5 * TICKS;
    await new Store(root).save(p);
    async function open() {
      await page.goto("/");
      await page
        .getByRole("button", { name: "Open project", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Choose folder", exact: true })
        .click();
      await page.locator("#folder-path").fill(root);
      await page
        .getByRole("button", { name: "Go to path", exact: true })
        .click();
      await expect(page.locator("#folder-path")).toHaveValue(root);
      await page
        .getByRole("button", { name: "Choose this folder", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Cut and edit", exact: true })
        .click();
      await page.locator(".time-clip").first().click();
    }
    async function pixel() {
      return page
        .locator(".editor-preview canvas")
        .evaluate((el: HTMLCanvasElement) => [
          ...el.getContext("2d")!.getImageData(320, 180, 1, 1).data,
        ]);
    }
    await open();
    await expect.poll(async () => (await pixel())[0]).toBeGreaterThan(100);
    const original = await pixel();
    const slider = page.getByRole("slider", {
      name: "Saturation (%) slider",
      exact: true,
    });
    await slider.evaluate((el: HTMLInputElement) => {
      el.value = "0";
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await expect
      .poll(async () => {
        const [r, g, b] = await pixel();
        return Math.max(r, g, b) - Math.min(r, g, b);
      })
      .toBeLessThan(3);
    await slider.evaluate((el) =>
      el.dispatchEvent(new Event("change", { bubbles: true })),
    );
    await page
      .getByRole("button", { name: "Show original", exact: true })
      .click();
    await expect.poll(pixel).toEqual(original);
    await page
      .getByRole("button", { name: "Show corrected", exact: true })
      .click();
    await page.getByRole("button", { name: "Copy color", exact: true }).click();
    await page.locator(".time-clip").nth(1).click();
    await page
      .getByRole("button", { name: "Paste color", exact: true })
      .click();
    await expect(
      page.getByRole("spinbutton", { name: "Saturation (%)", exact: true }),
    ).toHaveValue("0");
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(
      page.getByRole("spinbutton", { name: "Saturation (%)", exact: true }),
    ).toHaveValue("100");
    await page.getByRole("button", { name: "Redo", exact: true }).click();
    await page
      .getByRole("button", { name: "Reset color", exact: true })
      .click();
    await expect(
      page.getByRole("spinbutton", { name: "Saturation (%)", exact: true }),
    ).toHaveValue("100");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator("header [role=status]")).toHaveText("Saved");
    await open();
    await expect(
      page.getByRole("spinbutton", { name: "Saturation (%)", exact: true }),
    ).toHaveValue("0");
    await page.screenshot({
      path: "/tmp/video-color-controls.png",
      fullPage: true,
    });
    expect(failures).toEqual([]);
  } finally {
    await page.goto("about:blank");
    await fs.rm(root, { recursive: true, force: true });
  }
});
