import { test, expect } from "@playwright/test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createProject, newClip } from "../src/core";
test("preview and two-track viewport fit the window; clip context menu works with mouse and keyboard", async ({
  page,
}) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "video-layout-"));
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await fs.mkdir(path.join(root, "media"));
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=blue:s=64x64:r=25:d=2",
      "-c:v",
      "libvpx-vp9",
      path.join(root, "media/source.webm"),
    ]);
    const p = createProject("Layout test", 1920, 1080);
    p.assets = [
      {
        id: "source",
        name: "source.webm",
        path: "media/source.webm",
        kind: "video",
        duration: 60000,
        width: 64,
        height: 64,
        audio: false,
      },
    ];
    for (let i = 0; i < 4; i++) p.tracks[i].push(newClip(p.assets[0]));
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
    await expect(page.locator(".time-clip")).toHaveCount(4);
    for (const size of [
      { width: 1280, height: 720 },
      { width: 1366, height: 768 },
      { width: 1024, height: 768 },
    ]) {
      await page.setViewportSize(size);
      await expect(
        page.getByRole("navigation", { name: "Editor workstations" }),
      ).toBeVisible();
      const chrome = await page.evaluate(() => {
        const header = document.querySelector("header.editor-header")!;
        return {
          height: header.getBoundingClientRect().height,
          footer: document.querySelector("footer")!.getBoundingClientRect()
            .height,
          integrated: header.contains(document.querySelector("nav")),
          overflow: document.documentElement.scrollWidth > innerWidth,
        };
      });
      expect(chrome.height).toBe(54);
      expect(chrome.footer).toBeLessThanOrEqual(28);
      expect(chrome.integrated).toBe(true);
      expect(chrome.overflow).toBe(false);
      await expect(
        page.getByRole("button", { name: "Undo", exact: true }),
      ).toHaveText("↶");
      await expect(
        page.getByRole("button", { name: "Redo", exact: true }),
      ).toHaveText("↷");

      await expect
        .poll(() =>
          page.evaluate(() => {
            const canvas = document
                .querySelector("canvas")!
                .getBoundingClientRect(),
              timeline = document
                .querySelector(".timeline-scroll")!
                .getBoundingClientRect();
            return (
              canvas.height > 30 &&
              canvas.top >= 0 &&
              canvas.bottom <= innerHeight &&
              timeline.top >= canvas.bottom &&
              timeline.bottom <= innerHeight &&
              document.documentElement.scrollHeight <= innerHeight
            );
          }),
        )
        .toBe(true);
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    await expect
      .poll(() =>
        page.locator(".timeline-scroll").evaluate((el) => {
          const top = el.getBoundingClientRect().top + el.clientTop + 32,
            bottom =
              el.getBoundingClientRect().top + el.clientTop + el.clientHeight;
          return Array.from(el.querySelectorAll(".time-track")).filter(
            (row) => {
              const r = row.getBoundingClientRect();
              return r.bottom > top + 1 && r.top < bottom - 1;
            },
          ).length;
        }),
      )
      .toBe(2);
    await page.screenshot({
      path: "test-results/compact-editor.png",
      fullPage: true,
    });
    const toggleMedia = page.getByRole("button", {
      name: "Toggle media sidebar",
    });
    const expandedWidth = await page
      .locator("#work")
      .evaluate((el) => el.getBoundingClientRect().width);
    await toggleMedia.click();
    await expect(toggleMedia).toHaveAttribute("aria-expanded", "false");
    await expect
      .poll(() =>
        page
          .locator("#work")
          .evaluate((el) => el.getBoundingClientRect().width),
      )
      .toBeGreaterThan(expandedWidth + 200);
    await expect(page.locator("#media-sidebar")).toHaveAttribute("inert", "");
    await toggleMedia.click();
    await expect(toggleMedia).toHaveAttribute("aria-expanded", "true");
    await expect
      .poll(() =>
        page
          .locator("#work")
          .evaluate((el) => el.getBoundingClientRect().width),
      )
      .toBeCloseTo(expandedWidth, 0);
    await expect(
      page.getByRole("heading", { name: "Cut and edit", exact: true }),
    ).toHaveCount(0);
    await page.locator(".preview-stage").hover();
    const previewTime = page.getByRole("slider", { name: "Preview time" });
    await page.getByRole("button", { name: "Next frame", exact: true }).click();
    await expect(previewTime).toHaveValue("1000");
    await page
      .getByRole("button", { name: "Previous frame", exact: true })
      .click();
    await expect(previewTime).toHaveValue("0");
    await page
      .getByRole("button", { name: "Forward 10 seconds", exact: true })
      .click();
    await expect(previewTime).toHaveValue("59000");
    await page
      .getByRole("button", { name: "Back 10 seconds", exact: true })
      .click();
    await expect(previewTime).toHaveValue("0");
    const before = await page.locator("canvas").boundingBox();
    await page
      .locator(".timeline-scroll")
      .evaluate((el) => (el.scrollTop = el.scrollHeight));
    await expect
      .poll(() =>
        page.locator(".timeline-scroll").evaluate((el) => el.scrollTop),
      )
      .toBeGreaterThan(0);
    expect((await page.locator("canvas").boundingBox())!.y).toBe(before!.y);
    expect(await page.evaluate(() => scrollY)).toBe(0);
    await page.locator(".time-clip").last().click({ button: "right" });
    const menu = page.getByRole("menu", { name: "Timeline actions" });
    await expect(menu).toBeVisible();
    await menu.getByRole("menuitem", { name: "Crop", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Crop clip" })).toBeVisible();
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.locator(".time-clip").last().focus();
    await page.keyboard.press("Shift+F10");
    await expect(menu).toBeVisible();
    await menu
      .getByRole("menuitem", { name: "Edit speed", exact: true })
      .click();
    await page
      .getByRole("combobox", { name: "Clip speed", exact: true })
      .selectOption("2");
    await page
      .getByRole("dialog", { name: "Edit speed", exact: true })
      .getByRole("button", { name: "Apply", exact: true })
      .click();
    await expect(page.locator(".inspector select")).toHaveValue("2");
    await page.locator(".time-clip").last().click({ button: "right" });
    await expect(menu).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).not.toBeVisible();
    await page.locator(".time-clip").last().click({ button: "right" });
    await menu
      .getByRole("menuitem", { name: "Delete clip", exact: true })
      .click();
    await expect(page.locator(".time-clip")).toHaveCount(3);
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(page.locator(".time-clip")).toHaveCount(4);
    await page.locator(".time-clip").last().click({ button: "right" });
    await menu
      .getByRole("menuitem", { name: "Duplicate", exact: true })
      .click();
    await expect(page.locator(".time-clip")).toHaveCount(5);
    await expect(page.locator(".time-clip.selected")).toHaveCount(1);
    await page.keyboard.press("Control+c");
    await page.keyboard.press("Control+v");
    await expect(page.locator(".time-clip")).toHaveCount(6);
    await expect(page.locator(".time-clip.selected")).toHaveCount(1);
    await page.screenshot({
      path: "test-results/firefox-editor-layout.png",
      fullPage: true,
    });
    expect(errors).toEqual([]);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("crop corners resize independently and buffering honors the latest Play/Pause intent", async ({
  page,
}) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "video-buffer-crop-"));
  try {
    await fs.mkdir(path.join(root, "media"));
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=s=128x96:r=25:d=5",
      "-c:v",
      "libvpx-vp9",
      path.join(root, "media/source.webm"),
    ]);
    const p = createProject("Buffer crop", 1280, 720);
    p.assets = [
      {
        id: "source",
        name: "source.webm",
        path: "media/source.webm",
        kind: "video",
        duration: 150000,
        width: 128,
        height: 96,
        audio: false,
      },
    ];
    p.tracks[0].push(newClip(p.assets[0]));
    await fs.writeFile(
      path.join(root, "project.simplevideo.json"),
      JSON.stringify(p),
    );
    await page.addInitScript(() => {
      const getter = Object.getOwnPropertyDescriptor(
        HTMLMediaElement.prototype,
        "buffered",
      )!.get!;
      (window as any).__holdBuffer = true;
      Object.defineProperty(HTMLMediaElement.prototype, "buffered", {
        get() {
          return (window as any).__holdBuffer
            ? { length: 0, start: () => 0, end: () => 0 }
            : getter.call(this);
        },
      });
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
    await expect(page.locator("#folder-path")).toHaveValue(root);
    await page
      .getByRole("button", { name: "Choose this folder", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Cut and edit", exact: true })
      .click();
    const transport = page.locator("[data-playback]"),
      seek = page.getByRole("slider", { name: "Preview time" });
    await transport.click();
    await expect(transport).toHaveAttribute("data-transport", "buffering");
    const initial = await seek.inputValue();
    await page.waitForTimeout(250);
    expect(await seek.inputValue()).toBe(initial);
    await page.keyboard.press("Space");
    await expect(transport).toHaveAttribute("aria-label", "Play");
    await page.evaluate(() => ((window as any).__holdBuffer = false));
    await page.waitForTimeout(300);
    expect(await seek.inputValue()).toBe(initial);
    await expect(transport).toHaveAttribute("data-transport", "paused");
    await transport.click();
    await expect
      .poll(async () => Number(await seek.inputValue()))
      .toBeGreaterThan(3000);
    await page.evaluate(() => ((window as any).__holdBuffer = true));
    await expect(transport).toHaveAttribute("data-transport", "buffering");
    const stopped = await seek.inputValue();
    await page.waitForTimeout(250);
    expect(await seek.inputValue()).toBe(stopped);
    await page.evaluate(() => ((window as any).__holdBuffer = false));
    await expect(transport).toHaveAttribute("data-transport", "playing");
    await transport.click();
    await page.locator(".time-clip").first().click({ button: "right" });
    await page.getByRole("menuitem", { name: "Crop", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Crop clip" });
    for (const [name, dx, dy] of [
      ["top-left", 22, 18],
      ["top-right", -22, 18],
      ["bottom-left", 22, -18],
      ["bottom-right", -22, -18],
    ] as const) {
      await dialog.getByRole("button", { name: "Reset to full frame" }).click();
      const handle = dialog.getByRole("button", {
          name: "Resize " + name + " corner",
        }),
        box = await handle.boundingBox();
      await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
      await page.mouse.down();
      await page.mouse.move(
        box!.x + box!.width / 2 + dx,
        box!.y + box!.height / 2 + dy,
      );
      await page.mouse.up();
      expect(
        Number(
          await dialog
            .getByRole("spinbutton", { name: "Width (%)", exact: true })
            .inputValue(),
        ),
      ).toBeLessThan(100);
      expect(
        Number(
          await dialog
            .getByRole("spinbutton", { name: "Height (%)", exact: true })
            .inputValue(),
        ),
      ).toBeLessThan(100);
    }
    await page.screenshot({
      path: "test-results/firefox-crop-editor.png",
      fullPage: true,
    });
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator("header [role=status]")).toHaveText("Saved");
    const disk = JSON.parse(
      await fs.readFile(path.join(root, "project.simplevideo.json"), "utf8"),
    );
    expect(disk.tracks[0][0].crop).toEqual({ x: 0, y: 0, w: 1, h: 1 });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
