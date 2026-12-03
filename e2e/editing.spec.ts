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
async function seek(page: Page, seconds: number) {
  await page
    .getByRole("slider", { name: "Preview time" })
    .evaluate((el: HTMLInputElement, s) => {
      el.value = String(s * 30000);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }, seconds);
}
test("Firefox cuts, closes a gap, crops, changes speed, mixes music and exports", async ({
  page,
  request,
}) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "video-full-")),
    failures: string[] = [];
  page.on("pageerror", (e) => failures.push(e.message));
  try {
    const video = path.join(root, "source.webm"),
      music = path.join(root, "music.wav");
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=red:s=64x64:r=30:d=3",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=3",
      "-c:v",
      "libvpx-vp9",
      "-c:a",
      "libopus",
      video,
    ]);
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=220:duration=5",
      music,
    ]);
    await page.goto("/");
    const token = await page
      .locator("meta[name=app-token]")
      .getAttribute("content");
    await request.post("/api/create", {
      headers: { "x-app-token": token! },
      data: { folder: root, name: "Editing project", width: 64, height: 64 },
    });
    await page
      .getByRole("button", { name: "Open project", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Choose folder", exact: true })
      .click();
    await folder(page, path.join(root, "Editing project"));
    await page.locator("#files").setInputFiles(video);
    await expect(page.locator(".asset")).toHaveCount(1);
    await page
      .getByRole("button", { name: "Add to track", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Cut and edit", exact: true })
      .click();
    await expect(page.locator(".clip-thumbnails img")).toHaveCount(3);
    await expect(page.locator(".clip-waveform path")).toHaveCount(1);
    await page
      .getByRole("button", { name: "Prepare smooth previews", exact: true })
      .click();
    await expect(
      page.getByRole("button", {
        name: "Prepare smooth previews",
        exact: true,
      }),
    ).toBeEnabled({ timeout: 30000 });
    const original = await page.locator(".time-clip").boundingBox();
    await page.mouse.move(original!.x + 40, original!.y + 20);
    await page.mouse.down();
    await page.mouse.move(original!.x + 70, original!.y + 20);
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await page
      .getByRole("button", { name: "Import files", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Add to track", exact: true }),
    ).toBeEnabled();
    await page
      .getByRole("button", { name: "Cut and edit", exact: true })
      .click();
    await seek(page, 1);
    await page.getByRole("button", { name: "Cut at playhead" }).click();
    await expect(page.locator(".time-clip")).toHaveCount(2);
    await page.locator(".time-clip").first().click();
    await page.keyboard.press("Delete");
    await expect(page.locator(".time-clip")).toHaveCount(1);
    await page
      .locator(".time-track")
      .first()
      .click({ position: { x: 10, y: 10 } });
    await page
      .getByRole("button", { name: "Delete this gap", exact: true })
      .click();
    await page.locator(".time-clip").first().click();
    await page.getByRole("combobox", { name: "Edit speed" }).selectOption("2");
    const fade = page.locator(".fade-handle.video").first();
    const fadeBox = await fade.boundingBox();
    await page.mouse.move(
      fadeBox!.x + fadeBox!.width / 2,
      fadeBox!.y + fadeBox!.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(
      fadeBox!.x + fadeBox!.width / 2 + 14,
      fadeBox!.y + fadeBox!.height / 2,
    );
    await page.mouse.up();
    await expect(
      page.getByRole("spinbutton", {
        name: "Video fade in (seconds)",
        exact: true,
      }),
    ).toHaveValue("0.2");
    await page.getByRole("button", { name: "Crop", exact: true }).click();
    await page
      .getByRole("spinbutton", { name: "Width (%)", exact: true })
      .fill("50");
    await page
      .getByRole("spinbutton", { name: "Width (%)", exact: true })
      .press("Tab");
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    await page
      .getByRole("spinbutton", { name: "Position X", exact: true })
      .fill("0.1");
    await page
      .getByRole("spinbutton", { name: "Position X", exact: true })
      .press("Tab");
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await page.getByRole("button", { name: "Redo", exact: true }).click();
    await page
      .getByRole("button", { name: "Import files", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Add to track", exact: true }),
    ).toBeDisabled();
    await expect(
      page.getByText("Arrangement locked because", { exact: false }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Sound and music", exact: true })
      .click();
    await page.locator("#files").setInputFiles(music);
    await expect(page.locator(".asset")).toHaveCount(2);
    const musicId = await page
      .getByRole("combobox", { name: "Background music", exact: true })
      .locator("option")
      .last()
      .getAttribute("value");
    await page
      .getByRole("combobox", { name: "Background music", exact: true })
      .selectOption(musicId!);
    await page.getByRole("button", { name: "Fit music to video" }).click();
    await page
      .getByRole("spinbutton", { name: "Music volume %", exact: true })
      .fill("120");
    await page
      .getByRole("spinbutton", { name: "Music volume %", exact: true })
      .press("Tab");
    await page.getByRole("button", { name: "Mute music", exact: true }).click();
    await page
      .getByRole("button", { name: "Unmute music", exact: true })
      .click();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator("header [role=status]")).toHaveText("Saved");
    const disk = JSON.parse(
      await fs.readFile(
        path.join(root, "Editing project/project.simplevideo.json"),
        "utf8",
      ),
    );
    expect(disk.arrangementLocked).toBe(true);
    expect(disk.tracks[0][0].speed).toBe(2);
    expect(disk.tracks[0][0].crop.w).toBe(0.5);
    expect(disk.music.volume).toBe(1.2);
    await page.getByRole("button", { name: "Export", exact: true }).click();
    await page.locator("#output").fill("finished.webm");
    await page
      .getByRole("button", { name: "Choose output folder and export" })
      .click();
    await folder(page, root);
    await expect(page.locator("#export-status")).toContainText("Exported to", {
      timeout: 30000,
    });
    const result = JSON.parse(
      execFileSync(
        "ffprobe",
        [
          "-v",
          "error",
          "-show_streams",
          "-show_format",
          "-of",
          "json",
          path.join(root, "finished.webm"),
        ],
        { encoding: "utf8" },
      ),
    );
    expect(
      result.streams.find((s: any) => s.codec_type === "video").codec_name,
    ).toBe("av1");
    expect(
      result.streams.find((s: any) => s.codec_type === "audio").codec_name,
    ).toBe("opus");
    expect(Number(result.format.duration)).toBeLessThan(1.2);
    await seek(page, 0.5);
    await expect
      .poll(() =>
        page
          .locator("canvas")
          .evaluate(
            (el: HTMLCanvasElement) =>
              el.getContext("2d")!.getImageData(32, 32, 1, 1).data[0],
          ),
      )
      .toBeGreaterThan(200);
    const exported = execFileSync("ffmpeg", [
      "-v",
      "error",
      "-ss",
      "0.5",
      "-i",
      path.join(root, "finished.webm"),
      "-frames:v",
      "1",
      "-pix_fmt",
      "rgb24",
      "-f",
      "rawvideo",
      "-",
    ]);
    const preview = await page
      .locator("canvas")
      .evaluate((el: HTMLCanvasElement) =>
        Array.from(el.getContext("2d")!.getImageData(0, 0, 64, 64).data),
      );
    for (const x of [4, 16, 30, 40, 60])
      for (const channel of [0, 1, 2])
        expect(
          Math.abs(
            preview[(32 * 64 + x) * 4 + channel] -
              exported[(32 * 64 + x) * 3 + channel],
          ),
        ).toBeLessThan(30);
    await page.screenshot({
      path: "test-results/firefox-export.png",
      fullPage: true,
    });
    expect(failures).toEqual([]);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
test("standalone video converter handles MP4 to AV1 without creating a project", async ({
  page,
}) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "video-converter-ui-"));
  try {
    const input = path.join(root, "sample.mp4");
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=blue:s=64x32:r=25:d=0.4",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=0.4",
      "-c:v",
      "libx264",
      "-c:a",
      "aac",
      input,
    ]);
    await page.goto("/");
    await expect(
      page.getByRole("img", { name: "Simple Video logo", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Only convert video filetype", exact: true })
      .click();
    await page.locator("#video-source").setInputFiles(input);
    await expect(page.locator("#source-info")).toContainText("64 × 32");
    await expect(page.locator("#video-format")).toHaveValue("av1-webm");
    await page.locator("#video-output").fill("converted.webm");
    await page
      .getByRole("button", {
        name: "Choose output folder",
        exact: true,
      })
      .click();
    await folder(page, root);
    await expect(page.locator("#video-folder")).toHaveValue(root);
    await expect(page.locator("#output-path")).toContainText(
      root + "/converted.webm",
    );
    await page
      .getByRole("button", { name: "Convert video", exact: true })
      .click();
    await expect(page.locator("#conversion-message")).toContainText(
      "Converted to",
      { timeout: 30000 },
    );
    const result = JSON.parse(
      execFileSync(
        "ffprobe",
        [
          "-v",
          "error",
          "-show_streams",
          "-of",
          "json",
          path.join(root, "converted.webm"),
        ],
        { encoding: "utf8" },
      ),
    );
    expect(
      result.streams.find((s: any) => s.codec_type === "video").codec_name,
    ).toBe("av1");
    expect(
      result.streams.find((s: any) => s.codec_type === "audio").codec_name,
    ).toBe("opus");
    if (await page.locator("#video-preview img").count())
      await expect
        .poll(() =>
          page
            .locator("#video-preview img")
            .evaluate((el: HTMLImageElement) => el.naturalWidth),
        )
        .toBeGreaterThan(0);
    await page.screenshot({
      path: "test-results/firefox-video-converter.png",
      fullPage: true,
    });
    await page.locator("#video-format").selectOption("h264-mp4");
    await expect(page.locator("#video-output")).toHaveValue("converted.mp4");
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "New project" }),
    ).toBeVisible();
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("converter explains an outdated server, retries formats and exposes destination before selecting media", async ({
  page,
}) => {
  let attempts = 0;
  await page.route("**/api/conversion-formats", async (route) => {
    if (attempts++ === 0)
      await route.fulfill({
        status: 400,
        contentType: "application/json",
        body: JSON.stringify({ error: "Open a project first" }),
      });
    else await route.continue();
  });
  await page.goto("/");
  await page
    .getByRole("button", { name: "Only convert video filetype", exact: true })
    .click();
  await expect(page.locator("#video-format")).toBeDisabled();
  await expect(page.locator("#video-format option")).toHaveText(
    "Formats unavailable — restart server",
  );
  await expect(page.locator("#format-error")).toContainText(
    "Stop it with Ctrl+C, run npm run dev again",
  );
  await expect(
    page.getByRole("button", { name: "Choose output folder", exact: true }),
  ).toBeEnabled();
  await expect(
    page.getByRole("textbox", { name: "Output folder", exact: true }),
  ).toHaveAttribute("placeholder", "Choose where to save your video");
  await expect(
    page.getByRole("button", { name: "Convert video", exact: true }),
  ).toBeDisabled();
  await page
    .getByRole("button", { name: "Retry loading formats", exact: true })
    .click();
  await expect(page.locator("#video-format")).toBeEnabled();
  await expect(page.locator("#video-format option")).toHaveCount(6);
  await expect(page.locator("#video-format")).toHaveValue("av1-webm");
  await expect(page.locator("#format-error")).toBeHidden();
});
test("converter explains missing encoders instead of displaying an empty dropdown", async ({
  page,
}) => {
  await page.route("**/api/conversion-formats", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: "[]" }),
  );
  await page.goto("/");
  await page
    .getByRole("button", { name: "Only convert video filetype", exact: true })
    .click();
  await expect(page.locator("#video-format option")).toHaveText(
    "No video encoders available",
  );
  await expect(page.locator("#video-format")).toBeDisabled();
  await expect(page.locator("#format-error")).toContainText("Install FFmpeg");
  await expect(
    page.getByRole("button", { name: "Retry loading formats", exact: true }),
  ).toBeVisible();
});
