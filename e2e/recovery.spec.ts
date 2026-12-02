import { test, expect } from "@playwright/test";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import http from "node:http";
test("startup recovery restores edits; missing media can be relinked; interrupted imports are removed", async ({
  page,
  request,
}) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "video-recover-"));
  try {
    await page.goto("/");
    const token = (await page
        .locator("meta[name=app-token]")
        .getAttribute("content"))!,
      headers = { "x-app-token": token };
    const created = await (
      await request.post("/api/create", {
        headers,
        data: { folder: root, name: "Recovery project", width: 64, height: 64 },
      })
    ).json();
    const p = created.project;
    p.assets = [
      {
        id: "missing",
        name: "missing.png",
        path: "media/missing.png",
        kind: "image",
        duration: 0,
        width: 64,
        height: 64,
        audio: false,
      },
    ];
    await request.post("/api/save?project=" + p.id, { headers, data: p });
    await request.post("/api/recovery?project=" + p.id, {
      headers,
      data: {
        ...p,
        revision: 1,
        name: "Restored project",
        arrangementLocked: true,
      },
    });
    await page.reload();
    await page
      .getByRole("button", {
        name: "Restore unsaved work · Restored project",
        exact: true,
      })
      .click();
    await page
      .getByRole("dialog", { name: "Recover unsaved work" })
      .getByRole("button", { name: "Restore unsaved work", exact: true })
      .click();
    await expect(page.locator("header strong")).toHaveText("Restored project");
    await expect(page.locator(".missing")).toHaveText(
      "Source missing. Relink a replacement below.",
    );
    const image = path.join(root, "replacement.png");
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=blue:s=64x64",
      "-frames:v",
      "1",
      image,
    ]);
    await page
      .getByLabel("Relink missing.png", { exact: true })
      .setInputFiles(image);
    await expect(page.locator(".missing")).toHaveCount(0);
    await expect(page.locator("header [role=status]")).toHaveText("Saved");
    const disk = JSON.parse(
      await fs.readFile(
        path.join(root, "Recovery project/project.simplevideo.json"),
        "utf8",
      ),
    );
    expect(disk.assets[0].id).toBe("missing");
    expect(disk.assets[0].path).not.toBe("media/missing.png");
    const before = await fs.readdir(path.join(root, "Recovery project/media"));
    await new Promise<void>((resolve) => {
      const req = http.request(
        new URL("/api/import", page.url()).href +
          "?project=" +
          p.id +
          "&name=interrupted.mp4",
        {
          method: "POST",
          headers: { ...headers, "Content-Length": 100_000_000 },
        },
      );
      req.on("error", () => resolve());
      req.write(Buffer.alloc(65536));
      setTimeout(() => req.destroy(), 100);
    });
    await expect
      .poll(
        async () => await fs.readdir(path.join(root, "Recovery project/media")),
      )
      .toEqual(before);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
