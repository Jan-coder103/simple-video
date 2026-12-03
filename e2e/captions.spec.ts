import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

const sample = process.env.TEST_WHISPER_SAMPLE;
async function chooseFolder(page: Page, folder: string) {
  await page.locator("#folder-path").fill(folder);
  await page.getByRole("button", { name: "Go to path", exact: true }).click();
  await page
    .getByRole("button", { name: "Choose this folder", exact: true })
    .click();
}
for (const workflow of ["Normal editor", "Images to video edit"] as const) {
  test(`automatic subtitles are generated, applied and saved in ${workflow}`, async ({
    page,
  }) => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "captions-e2e-"));
    const slideshow = workflow === "Images to video edit";
    try {
      const fixture = path.join(root, "speech." + (slideshow ? "mp3" : "mp4"));
      const audio = sample
        ? ["-i", sample]
        : ["-f", "lavfi", "-i", "sine=frequency=440:duration=2"];
      execFileSync("ffmpeg", [
        "-v",
        "error",
        ...(!slideshow
          ? ["-f", "lavfi", "-i", "color=black:s=128x72:r=30"]
          : []),
        ...audio,
        ...(slideshow
          ? ["-c:a", "libmp3lame"]
          : ["-c:v", "libx264", "-c:a", "aac", "-shortest"]),
        fixture,
      ]);
      if (!sample) {
        await page.route("**/api/auto-subtitles?*", async (route) => {
          expect(route.request().postDataJSON().source).toBe(
            slideshow ? "music" : "clips",
          );
          await route.fulfill({
            json: {
              words: [
                { text: "Hello", start: 200, end: 550 },
                { text: "world!", start: 600, end: 1000 },
              ],
            },
          });
        });
      }
      await page.goto("/");
      await page.getByRole("button", { name: "New project" }).click();
      await page.getByRole("button", { name: "16:9", exact: true }).click();
      await page
        .getByRole("combobox", { name: "Resolution" })
        .selectOption("0");
      await page.locator("#name").fill("Caption project");
      await page
        .getByRole("button", { name: "Choose folder and create" })
        .click();
      await chooseFolder(page, root);
      await page.getByRole("button", { name: workflow, exact: true }).click();
      if (slideshow) {
        const image = path.join(root, "black.png");
        execFileSync("ffmpeg", [
          "-v",
          "error",
          "-f",
          "lavfi",
          "-i",
          "color=black:s=128x72",
          "-frames:v",
          "1",
          image,
        ]);
        const buffer = await fs.readFile(image);
        await page.getByLabel("Choose images").setInputFiles(
          ["one.png", "two.png", "three.png"].map((name) => ({
            name,
            buffer,
            mimeType: "image/png",
          })),
        );
        await expect(page.locator(".slideshow-card")).toHaveCount(3);
        await page.getByLabel("Choose MP3").setInputFiles(fixture);
        await page.getByRole("tab", { name: "Finishing" }).click();
        await page.getByLabel("Time per image").selectOption("5");
      } else {
        await page.locator("#files").setInputFiles(fixture);
        await page
          .getByRole("button", { name: "Add to track", exact: true })
          .click();
        await page
          .getByRole("button", { name: "Subtitles", exact: true })
          .click();
      }
      const generate = page.getByRole("button", {
        name: "Generate subtitles",
        exact: true,
      });
      await page.getByLabel("Subtitle language").selectOption("en");
      await generate.click();
      await expect(page.locator("[data-caption-status]")).toContainText(
        "Subtitles added",
        { timeout: 55_000 },
      );
      const folder = path.join(root, "Caption project");
      const manifest = path.join(folder, "project.simplevideo.json");
      const read = async () => JSON.parse(await fs.readFile(manifest, "utf8"));
      const saved = page.locator("header [role=status]");
      await expect(saved).toHaveText("Saved");
      const project = await read();
      expect(project.captions.words.length).toBeGreaterThan(1);
      expect(
        project.captions.words
          .map((word: { text: string }) => word.text)
          .join(" "),
      ).toMatch(sample ? /fellow Americans/i : /Hello world!/);

      const slider = page.getByRole("slider", { name: "Preview time" });
      const word = project.captions.words.find(
        (w: { start: number; end: number }) => w.end - w.start > 100,
      );
      const frame = Math.ceil((word.start * 30) / 1000) + 1;
      await slider.evaluate((node, at) => {
        const input = node as HTMLInputElement;
        input.value = String(at);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }, frame * 1000);
      const canvas = page.locator(
        slideshow ? ".export-preview canvas" : ".caption-preview canvas",
      );
      const yellow = () =>
        canvas.evaluate((node) => {
          const c = node as HTMLCanvasElement;
          const data = c
            .getContext("2d")!
            .getImageData(
              0,
              c.height * 0.6,
              c.width,
              Math.floor(c.height * 0.4),
            ).data;
          let count = 0;
          for (let i = 0; i < data.length; i += 4)
            if (data[i] > 170 && data[i] - data[i + 2] > 45) count++;
          return count;
        });
      await expect.poll(yellow).toBeGreaterThan(10);
      await page.getByLabel("Subtitle position").selectOption("top");
      await page.getByLabel("Subtitle animation").selectOption("typewriter");
      const size = page.getByLabel("Subtitle size");
      await size.fill("7");
      await size.press("Tab");
      await expect(saved).toHaveText("Saved");
      expect((await read()).captions.style).toEqual({
        size: 7,
        position: "top",
        animation: "typewriter",
      });
      const download = page.waitForEvent("download");
      await page.getByRole("button", { name: "Download SRT" }).click();
      expect((await download).suggestedFilename()).toBe("Caption project.srt");

      if (slideshow) {
        await page
          .getByRole("button", { name: "Open in normal editor" })
          .click();
        await page
          .getByRole("button", { name: "Subtitles", exact: true })
          .click();
        await expect(page.getByLabel("Subtitle animation")).toHaveValue(
          "typewriter",
        );
      }
      await page
        .getByRole("button", { name: "Close project", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Open project", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Choose folder", exact: true })
        .click();
      await chooseFolder(page, folder);
      await page
        .getByRole("button", { name: "Subtitles", exact: true })
        .click();
      await expect(page.getByLabel("Subtitle size")).toHaveValue("7");
    } finally {
      await page.goto("about:blank");
      await fs.rm(root, { recursive: true, force: true });
    }
  });
}
