import { test, expect } from "@playwright/test";
import { promises as fs } from "node:fs";
import { createProject } from "../src/core";
import { buildSlideshow } from "../src/slideshow";
import { execFileSync } from "node:child_process";

test("slideshow tabs group tools, retain settings, and match compact editor chrome", async ({
  page,
}) => {
  const root = await fs.mkdtemp("/tmp/slideshow-tabs-");
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    const project = createProject("Slideshow tabs", 1080, 1920);
    await fs.mkdir(`${root}/media`);
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=teal:s=90x160",
      "-frames:v",
      "1",
      `${root}/media/photo.png`,
    ]);
    project.assets = [
      {
        id: "photo",
        name: "photo.png",
        path: "media/photo.png",
        kind: "image",
        duration: 0,
        width: 90,
        height: 160,
        audio: false,
      },
    ];
    project.slideshow = { seconds: 2, selected: [] };
    await fs.writeFile(
      `${root}/project.simplevideo.json`,
      JSON.stringify(buildSlideshow(project)),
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
    await page
      .getByRole("button", { name: "Choose this folder", exact: true })
      .click();
    const tabs = page.getByRole("tablist");
    await expect(tabs.getByRole("tab")).toHaveCount(3);
    await expect(page.locator(".slideshow-step > h1")).toHaveCount(0);
    await expect(
      page.getByLabel("Choose images", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Compare cuts" }),
    ).toBeHidden();
    await page.locator(".slideshow-grid img").evaluateAll((images) => {
      (window as any).__orderImages = images;
    });
    await page
      .getByRole("button", { name: "Order photo.png", exact: true })
      .click();
    await expect
      .poll(() =>
        page
          .locator(".slideshow-grid img")
          .evaluateAll((images) =>
            images.every(
              (image, i) =>
                image === (window as any).__orderImages[i] &&
                (image as HTMLImageElement).complete,
            ),
          ),
      )
      .toBe(true);
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await tabs.getByRole("tab", { name: "Finishing" }).click();
    await expect(
      page.getByLabel("Choose images", { exact: true }),
    ).toBeHidden();
    await expect(
      page.getByRole("button", { name: "Compare cuts" }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Automatic subtitles" }),
    ).toBeVisible();
    await page.getByLabel("Time per image").selectOption("5");
    await expect(tabs.getByRole("tab", { name: "Finishing" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(page.getByLabel("Time per image")).toHaveValue("2");
    await page.getByRole("button", { name: "Redo", exact: true }).click();
    await expect(page.getByLabel("Time per image")).toHaveValue("5");
    await tabs.getByRole("tab", { name: "Export", exact: true }).click();
    await expect(page.getByLabel("Export file type")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Compare cuts" }),
    ).toBeHidden();
    await tabs.getByRole("tab", { name: "Export", exact: true }).press("Home");
    await expect(
      tabs.getByRole("tab", { name: "Import and sort" }),
    ).toBeFocused();
    for (const width of [1904, 1280, 1024, 768, 390]) {
      await page.setViewportSize({ width, height: 950 });
      await expect
        .poll(() =>
          page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        )
        .toBe(true);
      if (width >= 1280)
        expect(
          await page
            .locator("header")
            .evaluate((el) => el.getBoundingClientRect().height),
        ).toBe(54);
      expect(
        await page
          .locator("header #history button")
          .evaluateAll((buttons) =>
            buttons.every((b) => b.getBoundingClientRect().height === 32),
          ),
      ).toBe(true);
      await page.screenshot({
        path: `test-results/slideshow-tabs-${width}.png`,
        fullPage: true,
      });
    }
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 950 });
      for (const name of ["Finishing", "Export"]) {
        await tabs.getByRole("tab", { name, exact: true }).click();
        const panel = page.getByRole("tabpanel");
        await expect(panel.locator("canvas")).toBeVisible();
        await expect
          .poll(() =>
            panel.locator(".preview-stage").evaluate((stage) => {
              const box = stage.getBoundingClientRect();
              const canvas = stage
                .querySelector("canvas")!
                .getBoundingClientRect();
              return Math.abs(
                (box.left + box.right) / 2 - (canvas.left + canvas.right) / 2,
              );
            }),
          )
          .toBeLessThan(1);
        if (name === "Finishing") {
          const top = await page
            .locator(".slideshow-pacing")
            .evaluate((el) => el.getBoundingClientRect().top);
          const headerBottom = await page
            .locator("header")
            .evaluate((el) => el.getBoundingClientRect().bottom);
          if (width === 1280)
            expect(top - headerBottom).toBeLessThanOrEqual(16);
        }
        await page.screenshot({
          path: `test-results/slideshow-${name.toLowerCase()}-${width}.png`,
          fullPage: true,
        });
      }
    }
    expect(errors).toEqual([]);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
