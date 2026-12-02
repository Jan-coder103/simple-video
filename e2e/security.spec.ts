import { test, expect } from "@playwright/test";
test("filesystem endpoints require launch token and same origin", async ({
  request,
}) => {
  expect((await request.get("/api/folders")).status()).toBe(403);
  const html = await (await request.get("/")).text();
  const token = /name="app-token" content="([^"]+)"/.exec(html)![1];
  expect(
    (
      await request.get("/api/folders", {
        headers: { "x-app-token": token, Origin: "https://attacker.invalid" },
      })
    ).status(),
  ).toBe(400);
  expect(
    (
      await request.post("/api/save?project=unknown", {
        headers: { "x-app-token": token },
        data: {},
      })
    ).status(),
  ).toBe(400);
});
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
test("API preserves saved edits when recovery is newer and opening a denied folder fails", async ({
  request,
}) => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "video-api-"));
  try {
    const html = await (await request.get("/")).text();
    const token = /name="app-token" content="([^"]+)"/.exec(html)![1],
      headers = { "x-app-token": token };
    const create = await request.post("/api/create", {
      headers,
      data: { folder, name: "API project", width: 1280, height: 720 },
    });
    expect(create.ok()).toBeTruthy();
    const { project } = await create.json();
    const newer = { ...project, revision: 1, name: "Recovered project" };
    expect(
      (
        await request.post("/api/recovery?project=" + project.id, {
          headers,
          data: newer,
        })
      ).ok(),
    ).toBeTruthy();
    const reopen = await request.post("/api/open", {
      headers,
      data: { folder: path.join(folder, "API project") },
    });
    const result = await reopen.json();
    expect(result.project.revision).toBe(0);
    expect(result.recovery.revision).toBe(1);
    expect(
      (
        await request.post("/api/create", {
          headers,
          data: {
            folder: "/proc",
            name: "Denied project",
            width: 1280,
            height: 720,
          },
        })
      ).ok(),
    ).toBeFalsy();
    expect(
      JSON.parse(
        await fs.readFile(
          path.join(folder, "API project/project.simplevideo.json"),
          "utf8",
        ),
      ).revision,
    ).toBe(0);
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
});
