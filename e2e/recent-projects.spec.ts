import { test, expect } from "@playwright/test";
import { promises as fs } from "node:fs";
import { createProject } from "../src/core";

test("open project shows the last three projects, opens directly, and offers the highlighted folder picker", async ({
  page,
}) => {
  const root = await fs.mkdtemp("/tmp/video-recent-ui-");
  try {
    const folders = [];
    for (let i = 0; i < 4; i++) {
      const folder = `${root}/project${i}`;
      await fs.mkdir(folder);
      await fs.writeFile(
        `${folder}/project.simplevideo.json`,
        JSON.stringify(createProject(`Recent ${i}`, 1920, 1080)),
      );
      folders.push(folder);
    }
    await page.goto("/");
    const primaryColor = await page
      .getByRole("button", { name: "New project" })
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    for (const folder of folders)
      await page.evaluate(async (folder) => {
        const token = document.querySelector<HTMLMetaElement>(
          'meta[name="app-token"]',
        )!.content;
        const response = await fetch("/api/open", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-app-token": token },
          body: JSON.stringify({ folder }),
        });
        if (!response.ok) throw Error(await response.text());
      }, folder);
    await page
      .getByRole("button", { name: "Open project", exact: true })
      .click();
    const dialog = page.getByRole("dialog", {
      name: "Open project",
      exact: true,
    });
    await expect(dialog.locator(".recent-projects strong")).toHaveText([
      "Recent 3",
      "Recent 2",
      "Recent 1",
    ]);
    await expect(page.locator("#folder-path")).toHaveCount(0);
    await dialog
      .getByRole("button", { name: "Open Recent 1", exact: true })
      .click();
    await expect(page.locator("header .project-identity strong")).toHaveText(
      "Recent 1",
    );
    await page
      .getByRole("button", { name: "Close project", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Open project", exact: true })
      .click();
    await expect(dialog.locator(".recent-projects strong")).toHaveText([
      "Recent 1",
      "Recent 3",
      "Recent 2",
    ]);
    await page.screenshot({ path: "test-results/recent-projects.png" });
    await page.setViewportSize({ width: 390, height: 844 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await dialog
      .getByRole("button", { name: "Choose folder", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Choose a folder" }),
    ).toBeVisible();
    expect(
      await page
        .getByRole("button", { name: "Choose this folder", exact: true })
        .evaluate((el) => getComputedStyle(el).backgroundColor),
    ).toBe(primaryColor);
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await page
      .getByRole("button", { name: "Open project", exact: true })
      .click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.route("**/api/recent-projects", (route) =>
      route.fulfill({ status: 500, json: { error: "Unavailable" } }),
    );
    await page
      .getByRole("button", { name: "Open project", exact: true })
      .click();
    await expect(dialog.getByRole("status")).toContainText("Choose a folder");
    await dialog
      .getByRole("button", { name: "Choose folder", exact: true })
      .click();
    await expect(page.locator("#folder-path")).toBeVisible();
  } finally {
    await page.goto("about:blank");
    await fs.rm(root, { recursive: true, force: true });
  }
});
