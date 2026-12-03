import { test, expect } from "@playwright/test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
test("Firefox creates, imports independently, arranges, undoes, saves and reopens", async ({
  page,
}) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "video-e2e-"));
  const failures: string[] = [];
  page.on("pageerror", (e) => failures.push(e.message));
  try {
    const image = path.join(root, "still.png");
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=red:s=64x64",
      "-frames:v",
      "1",
      image,
    ]);
    await page.goto("/");
    await expect(
      page.getByRole("button", {
        name: "Only convert video filetype",
        exact: true,
      }),
    ).toBeVisible();
    await page.getByRole("button", { name: "New project" }).click();
    await page.getByRole("button", { name: "16:9", exact: true }).click();
    await page.locator("#name").fill("Firefox project");
    await page
      .getByRole("button", { name: "Choose folder and create" })
      .click();
    await page.locator("#folder-path").fill(root);
    await page.getByRole("button", { name: "Go to path" }).click();
    await expect(page.locator("#folder-path")).toHaveValue(root);
    await page.getByRole("button", { name: "Choose this folder" }).click();
    await page
      .getByRole("button", { name: "Normal editor", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Arrange clips" }),
    ).toBeVisible();
    await page.locator("#files").setInputFiles([
      {
        name: "bad.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("unsupported"),
      },
      {
        name: "still.png",
        mimeType: "image/png",
        buffer: await fs.readFile(image),
      },
    ]);
    await expect(page.locator(".asset")).toHaveCount(1);
    await expect(page.getByRole("alert")).toContainText("Unsupported media");
    await page
      .getByRole("button", { name: "Add to track", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Add to track", exact: true })
      .click();
    await expect(page.locator(".clip")).toHaveCount(2);
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(page.locator(".clip")).toHaveCount(1);
    await page.getByRole("button", { name: "Redo", exact: true }).click();
    await expect(page.locator(".clip")).toHaveCount(2);
    await page.locator(".clip").first().getByRole("combobox").selectOption("2");
    await expect(page.locator(".track").nth(2).locator(".clip")).toHaveCount(1);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("status")).toHaveText("Saved");
    await page
      .getByRole("button", { name: "Cut and edit", exact: true })
      .click();
    await expect
      .poll(async () =>
        page
          .locator("canvas")
          .evaluate(
            (c: HTMLCanvasElement) =>
              c
                .getContext("2d")!
                .getImageData(
                  Math.floor(c.width / 2),
                  Math.floor(c.height / 2),
                  1,
                  1,
                ).data[0],
          ),
      )
      .toBeGreaterThan(240);
    await page
      .getByRole("button", { name: "Import files", exact: true })
      .click();
    await page.screenshot({
      path: "test-results/firefox-arrangement.png",
      fullPage: true,
    });
    const disk = JSON.parse(
      await fs.readFile(
        path.join(root, "Firefox project/project.simplevideo.json"),
        "utf8",
      ),
    );
    expect(disk.tracks[0]).toHaveLength(1);
    expect(disk.tracks[2]).toHaveLength(1);
    await page.getByRole("button", { name: "Close project" }).click();
    await page
      .getByRole("button", { name: "Open project", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Choose folder", exact: true })
      .click();
    await page.locator("#folder-path").fill(path.join(root, "Firefox project"));
    await page.getByRole("button", { name: "Go to path" }).click();
    await expect(page.locator("#folder-path")).toHaveValue(
      path.join(root, "Firefox project"),
    );
    await page.getByRole("button", { name: "Choose this folder" }).click();
    await expect(page.locator(".clip")).toHaveCount(2);
    expect(failures).toEqual([]);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
