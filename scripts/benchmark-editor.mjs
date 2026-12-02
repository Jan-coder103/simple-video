import { firefox } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { createProject, newClip, TICKS } from "../src/core.ts";
const root = await fs.mkdtemp(path.join(os.tmpdir(), "editor-latency-"));
const browser = await firefox.launch({
  executablePath: process.env.FIREFOX_EXECUTABLE,
});
const steady = process.argv.includes("--steady");
// Firefox and its content processes are descendants of the benchmark driver.
async function cpuTicks(pid) {
  const stat = await fs.readFile("/proc/" + pid + "/stat", "utf8");
  const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  let ticks = Number(fields[11]) + Number(fields[12]);
  // Firefox can fork from worker threads, so collect every task's children.
  const tids = await fs.readdir("/proc/" + pid + "/task");
  const lists = await Promise.all(
    tids.map((tid) =>
      fs
        .readFile("/proc/" + pid + "/task/" + tid + "/children", "utf8")
        .catch(() => ""),
    ),
  );
  const children = new Set(lists.join(" ").trim().split(/\s+/).filter(Boolean));
  for (const child of children) ticks += await cpuTicks(child).catch(() => 0);
  return ticks;
}
try {
  for (const [count, seconds] of [
    [20, 300],
    [240, 300],
    [240, 3000],
  ]) {
    if (steady && (count !== 240 || seconds !== 300)) continue;
    if (process.argv.includes("--dense") && count === 20) continue;
    const folder = path.join(root, count + "-" + seconds);
    await fs.mkdir(path.join(folder, "media"), { recursive: true });
    const project = createProject("Latency", 1920, 1080);
    for (const color of ["red", "blue"]) {
      const file = "media/" + color + ".webm";
      execFileSync("ffmpeg", [
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=" + color + ":s=160x90:r=30:d=60",
        "-c:v",
        "libvpx",
        "-deadline",
        "realtime",
        path.join(folder, file),
      ]);
      project.assets.push({
        id: color,
        name: color,
        path: file,
        kind: "video",
        audio: false,
        duration: 60 * TICKS,
        width: 160,
        height: 90,
      });
    }
    const length = seconds / (count / 4);
    for (let i = 0; i < count; i++) {
      const group = Math.floor(i / 4);
      const clip = newClip(project.assets[group % 2]);
      clip.start = group * length * TICKS;
      clip.sourceOut = length * TICKS;
      project.tracks[i % 4].push(clip);
    }
    await fs.writeFile(
      path.join(folder, "project.simplevideo.json"),
      JSON.stringify(project),
    );
    for (const warm of [false, true]) {
      const page = await browser.newPage({
        viewport: { width: 1280, height: 720 },
      });
      if (!warm)
        await page.route("**/api/preview-plan?*", (route) =>
          route.fulfill({ json: { items: [] } }),
        );
      await page.goto(process.env.TEST_BASE_URL || "http://127.0.0.1:4173");
      await page
        .getByRole("button", { name: "Open project", exact: true })
        .click();
      await page.locator("#folder-path").fill(folder);
      await page
        .getByRole("button", { name: "Go to path", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Choose this folder", exact: true })
        .click();
      const panelStart = performance.now();
      await page
        .getByRole("button", { name: "Cut and edit", exact: true })
        .click();
      await page.locator(".timeline-scroll").waitFor();
      const panelMs = performance.now() - panelStart;
      if (warm)
        await page
          .getByText("Smooth previews ready", { exact: true })
          .waitFor();
      if (steady) {
        await page.waitForFunction(
          () =>
            document
              .querySelector(".editor-preview canvas")
              ?.getContext("2d")
              .getImageData(20, 20, 1, 1).data[0] > 180,
        );
        await page.waitForTimeout(1000);
        let idleCpuPercent = null;
        if (process.platform === "linux") {
          const hz = Number(
            execFileSync("getconf", ["CLK_TCK"], { encoding: "utf8" }),
          );
          const startTicks = await cpuTicks(process.pid),
            start = performance.now();
          await page.waitForTimeout(2500);
          idleCpuPercent =
            (100000 * ((await cpuTicks(process.pid)) - startTicks)) /
            hz /
            (performance.now() - start);
        }
        await page.getByRole("button", { name: "Play", exact: true }).click();
        await page.waitForFunction(
          () =>
            Number(
              document.querySelector('[aria-label="Preview time"]').value,
            ) > 0,
        );
        const frameP95Ms = await page.evaluate(async () => {
          const intervals = [];
          let last = await new Promise(requestAnimationFrame);
          for (let i = 0; i < 60; i++) {
            const next = await new Promise(requestAnimationFrame);
            intervals.push(next - last);
            last = next;
          }
          return intervals.sort((a, b) => a - b)[56];
        });
        console.log(
          JSON.stringify({ count, prepared: warm, idleCpuPercent, frameP95Ms }),
        );
        await page.close();
        continue;
      }
      const result = await page.evaluate(async (length) => {
        const samples = {};
        const frame = () =>
          new Promise((resolve) => requestAnimationFrame(() => resolve()));
        const until = async (check) => {
          const start = performance.now();
          while (!check()) {
            if (performance.now() - start > 10000)
              throw Error("Interaction timed out");
            await frame();
          }
        };
        const canvas = () => document.querySelector(".editor-preview canvas");
        const color = (blue) =>
          canvas().getContext("2d").getImageData(20, 20, 1, 1).data[
            blue ? 2 : 0
          ] > 180;
        await until(() => color(false));
        const elapsed = (name, start) =>
          (samples[name] ||= []).push(performance.now() - start);
        const scroll = document.querySelector(".timeline-scroll");
        for (let i = 0; i < 20; i++) {
          const start = performance.now();
          scroll.scrollLeft =
            ((scroll.scrollWidth - scroll.clientWidth) * i) / 19;
          await frame();
          elapsed("scrollFrame", start);
        }
        scroll.scrollLeft = 0;
        const context = canvas().getContext("2d");
        const original = context.fillRect;
        let fills = 0;
        context.fillRect = function (...args) {
          fills++;
          original.apply(this, args);
        };
        await new Promise((resolve) => setTimeout(resolve, 1000));
        context.fillRect = original;
        const labels = document.querySelectorAll(".ruler span").length;
        for (let i = 0; i < 20; i++) {
          const blue = i % 2 === 0;
          const slider = document.querySelector('[aria-label="Preview time"]');
          let start = performance.now();
          slider.value = String(((blue ? length : 0) + 0.5) * 30000);
          slider.dispatchEvent(new Event("input"));
          await until(() => color(blue));
          elapsed("seek", start);
          const initial = Number(slider.value);
          start = performance.now();
          document.querySelector("[data-playback]").click();
          await until(() => Number(slider.value) > initial);
          elapsed("play", start);
          document.querySelector("[data-playback]").click();
          const cut = Array.from(document.querySelectorAll("button")).find(
            (b) => b.textContent === "Cut at playhead",
          );
          start = performance.now();
          cut.click();
          await frame();
          await frame();
          elapsed("editPaint", start);
          document.querySelector('[aria-label="Undo"]').click();
          await frame();
        }
        return {
          idleCanvasFills: fills,
          rulerLabels: labels,
          timings: Object.fromEntries(
            Object.entries(samples).map(([k, v]) => {
              v.sort((a, b) => a - b);
              return [k, { medianMs: (v[9] + v[10]) / 2, p95Ms: v[18] }];
            }),
          ),
        };
      }, length);
      console.log(
        JSON.stringify({ count, seconds, panelMs, prepared: warm, result }),
      );
      await Promise.all([
        page.waitForResponse((r) => r.url().includes("/api/save?") && r.ok()),
        page.getByRole("button", { name: "Save", exact: true }).click(),
      ]);
      await page.close();
    }
  }
} finally {
  await browser.close();
  await fs.rm(root, { recursive: true, force: true });
}
