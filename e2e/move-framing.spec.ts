import { test, expect } from "@playwright/test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createProject, newClip } from "../src/core";

test("Move fits offscreen content and offers large corner targets with undo and cancellation", async ({
  page,
}) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "video-move-"));
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    await fs.mkdir(path.join(root, "media"));
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=red:s=320x180",
      "-frames:v",
      "1",
      path.join(root, "media/still.png"),
    ]);
    const project = createProject("Offscreen framing", 1280, 720);
    project.assets.push({
      id: "still",
      name: "still.png",
      path: "media/still.png",
      kind: "image",
      duration: 0,
      width: 320,
      height: 180,
      audio: false,
    });
    const clip = newClip(project.assets[0]);
    clip.transform = { x: 0.65, y: -0.25, scale: 1.7 };
    project.tracks[0].push(clip);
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
    await page
      .getByRole("button", { name: "Cut and edit", exact: true })
      .click();
    await page.locator(".time-clip").click();
    await page.getByRole("button", { name: "Move tool", exact: true }).click();
    const handles = page.locator(".preview-resize-handle");
    await expect(handles).toHaveCount(4);
    const stage = (await page.locator(".preview-stage").boundingBox())!;
    for (const handle of await handles.all()) {
      const box = (await handle.boundingBox())!;
      expect(box.width).toBe(32);
      expect(box.height).toBe(32);
      expect(box.x).toBeGreaterThan(stage.x);
      expect(box.y).toBeGreaterThan(stage.y);
      expect(box.x + box.width).toBeLessThan(stage.x + stage.width);
      expect(box.y + box.height).toBeLessThan(stage.y + stage.height);
    }
    // This source's top-left corner is above the output boundary.
    const pixel = await page
      .locator(".preview-transform-box")
      .evaluate((box) => {
        const canvas = document.querySelector<HTMLCanvasElement>(
          ".editor-preview canvas",
        )!;
        const rect = canvas.getBoundingClientRect();
        const b = box.getBoundingClientRect();
        return Array.from(
          canvas
            .getContext("2d")!
            .getImageData(
              Math.round(
                ((b.left + 20 - rect.left) / rect.width) * canvas.width,
              ),
              Math.round(
                ((b.top + 20 - rect.top) / rect.height) * canvas.height,
              ),
              1,
              1,
            ).data,
        );
      });
    expect(pixel[0]).toBeGreaterThan(120);
    expect(pixel[1]).toBeLessThan(40);
    await page.mouse.move(20, 100);
    await page.screenshot({ path: "test-results/move-offscreen-frame.png" });
    const scale = page.getByRole("spinbutton", { name: "Scale", exact: true });
    const corner = page.getByRole("button", {
      name: "Resize top-left corner",
      exact: true,
    });
    let handle = (await corner.boundingBox())!;
    // Grab outside the visible square but inside the larger mouse target.
    await page.mouse.move(handle.x + 3, handle.y + 3);
    await page.mouse.down();
    await page.mouse.move(handle.x + 23, handle.y + 18, { steps: 5 });
    await page.mouse.up();
    await expect
      .poll(async () => Number(await scale.inputValue()))
      .toBeLessThan(1.7);
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(scale).toHaveValue("1.7");
    handle = (await corner.boundingBox())!;
    await page.mouse.move(handle.x + 16, handle.y + 16);
    await page.mouse.down();
    await page.mouse.move(handle.x + 36, handle.y + 36, { steps: 5 });
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await expect(scale).toHaveValue("1.7");
    const box = (await page.locator(".preview-transform-box").boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(
      box.x + box.width / 2 + 20,
      box.y + box.height / 2 + 10,
      { steps: 5 },
    );
    await page.mouse.up();
    const position = page.getByRole("spinbutton", {
      name: "Position X",
      exact: true,
    });
    await expect
      .poll(async () => Number(await position.inputValue()))
      .toBeGreaterThan(0.65);
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(position).toHaveValue("0.65");
    await page.getByRole("button", { name: "Hand tool", exact: true }).click();
    await expect(handles).toHaveCount(0);
    await expect(page.locator(".preview-stage")).not.toHaveClass(/move-tool/);
    await page.getByRole("button", { name: "Move tool", exact: true }).click();
    await expect(handles).toHaveCount(4);
    await page
      .getByRole("button", { name: "Sound and music", exact: true })
      .click();
    await expect(handles).toHaveCount(0);
    await expect(page.locator(".preview-stage")).not.toHaveClass(/move-tool/);
    expect(errors).toEqual([]);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
