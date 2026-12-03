import { test, expect } from "@playwright/test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createProject, newClip, TICKS } from "../src/core";
test("media removal is undoable, right-click survives release, audio controls fit laptop", async ({
  page,
}) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "media-sound-ui-"));
  try {
    await fs.mkdir(path.join(root, "media"));
    const source = path.join(root, "media/source.webm");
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
      source,
    ]);
    const p = createProject("Media and sound", 720, 1280);
    p.assets = [
      {
        id: "source",
        name: "source.webm",
        path: "media/source.webm",
        kind: "video",
        duration: 2 * TICKS,
        width: 64,
        height: 64,
        audio: true,
      },
    ];
    p.tracks[0].push(newClip(p.assets[0]));
    p.music = {
      assetId: "source",
      start: 0,
      sourceIn: 0,
      sourceOut: 2 * TICKS,
      volume: 1,
      muted: false,
    };
    await fs.writeFile(
      path.join(root, "project.simplevideo.json"),
      JSON.stringify(p),
    );
    await page.setViewportSize({ width: 1280, height: 720 });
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
    await page
      .getByRole("button", { name: "Cut and edit", exact: true })
      .click();
    const clip = page.locator(".time-clip").first();
    for (let i = 0; i < 4; i++) {
      await clip.click({ button: "right" });
      await expect(
        page.getByRole("menu", { name: "Timeline actions" }),
      ).toBeVisible();
      await page.waitForTimeout(150);
      await expect(
        page.getByRole("menu", { name: "Timeline actions" }),
      ).toBeVisible();
      await page.keyboard.press("Escape");
    }
    await page
      .getByRole("button", { name: "Sound and music", exact: true })
      .click();
    for (const width of [1280, 1024]) {
      await page.setViewportSize({ width, height: 720 });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollHeight <= innerHeight,
        ),
      ).toBe(true);
      expect(
        await page
          .locator(".sound-settings")
          .evaluate((el) => el.scrollHeight <= el.clientHeight),
      ).toBe(true);
      await expect(
        page.getByRole("button", { name: "Fit music to video", exact: true }),
      ).toBeVisible();
    }
    await page.screenshot({
      path: "test-results/compact-sound.png",
      fullPage: true,
    });
    page.once("dialog", (dialog) => dialog.accept());
    await page
      .getByRole("button", { name: "Remove from project", exact: true })
      .click();
    await expect(page.locator(".asset")).toHaveCount(0);
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(page.locator(".asset")).toHaveCount(1);
    await page
      .getByRole("button", { name: "Cut and edit", exact: true })
      .click();
    await expect(page.locator(".time-clip")).toHaveCount(1);
    expect((await fs.stat(source)).size).toBeGreaterThan(0);
  } finally {
    await page.goto("about:blank");
    await fs.rm(root, { recursive: true, force: true });
  }
});
