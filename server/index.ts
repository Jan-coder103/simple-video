import {
  CAPTION_LANGUAGES,
  transcribeProject,
  type CaptionLanguage,
} from "./transcription";
import { targetById } from "./formats";
import { Previews } from "./previews";
import {
  PREVIEW_CHUNK_SECONDS,
  type PreviewRequest,
} from "../src/preview-plan";
import { waveform, proxy } from "./derived";
import { analyzeBeatFile } from "./beat-analysis";
import { Conversions } from "./conversion";
import { Registry } from "./registry";
import { Jobs } from "./jobs";
import http from "node:http";
import { promises as fs, createReadStream, createWriteStream } from "node:fs";
import path from "node:path";
import os from "node:os";
import { pipeline } from "node:stream/promises";
import { randomUUID } from "node:crypto";
import { createServer as createViteServer } from "vite";
import { Store } from "./storage.js";
import { probe, run } from "./media.js";
import { createProject, validate, type Project } from "../src/core.js";
const token = randomUUID(),
  port = Number(process.env.PORT || 4173),
  origin = `http://127.0.0.1:${port}`;
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw Error("PORT must be an integer between 1 and 65535");
const stores = new Map<string, Store>();
const registry = new Registry(
  path.resolve(
    process.env.SIMPLEVIDEO_STATE_DIR || ".local-state",
    "projects.json",
  ),
);
await registry.load();
let thumbnailQueue = Promise.resolve();
let captionRequest: AbortController | undefined;
const jobs = new Jobs();
const encoderList = await run("ffmpeg", ["-hide_banner", "-encoders"]).catch(
  () => "",
);
const canExport =
  encoderList.includes("libaom-av1") && encoderList.includes("libopus");
const conversions = new Conversions(encoderList, () => jobs.busy());
const previews = new Previews(() => jobs.busy() || conversions.busy());
if (!canExport)
  console.warn(
    "AV1/Opus export unavailable. Install FFmpeg with libaom-av1 and libopus.",
  );
const vite =
  process.env.NODE_ENV === "production"
    ? null
    : await createViteServer({
        server: { middlewareMode: true, host: "127.0.0.1", hmr: false },
        appType: "custom",
      });
async function json(req: http.IncomingMessage) {
  let data = "";
  for await (const chunk of req) {
    data += chunk;
    if (data.length > 4e6) throw Error("Request too large");
  }
  return JSON.parse(data || "{}");
}
async function safe(folder: string, relative: string) {
  const resolved = await fs.realpath(path.resolve(folder, relative));
  if (resolved !== folder && !resolved.startsWith(folder + path.sep))
    throw Error("Path outside selected folder");
  return resolved;
}
function sendFile(
  res: http.ServerResponse,
  file: string,
  range?: { start: number; end: number },
) {
  const stream = createReadStream(file, range);
  res.once("close", () => stream.destroy());
  stream.once("error", (e) => res.destroy(e));
  stream.pipe(res);
}
function reply(res: http.ServerResponse, data: unknown, status = 200) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(data));
}
const server = http.createServer(async (req, res) => {
  try {
    if (
      req.headers.host !== `127.0.0.1:${port}` &&
      req.headers.host !== `localhost:${port}`
    ) {
      reply(res, { error: "Invalid host" }, 403);
      return;
    }
    const u = new URL(req.url!, origin);
    if (u.pathname.startsWith("/api/")) {
      res.setHeader("Cache-Control", "no-store");
      if (
        req.headers.origin &&
        req.headers.origin !== origin &&
        req.headers.origin !== `http://localhost:${port}`
      )
        throw Error("Origin rejected");
      if (
        req.headers["x-app-token"] !== token &&
        !(req.method === "GET" && u.searchParams.get("token") === token)
      ) {
        reply(res, { error: "Authorization required" }, 403);
        return;
      }
      if (u.pathname === "/api/capabilities") {
        reply(res, {
          ffmpeg: canExport,
          home: os.homedir(),
        });
        return;
      }
      if (u.pathname === "/api/recent-projects") {
        reply(res, await registry.recent());
        return;
      }
      if (u.pathname === "/api/recoveries") {
        reply(res, await registry.recoveries());
        return;
      }
      if (u.pathname === "/api/folders") {
        const folder = await fs.realpath(
          u.searchParams.get("path") || os.homedir(),
        );
        const entries = await fs.readdir(folder, { withFileTypes: true });
        reply(res, {
          path: folder,
          parent: path.dirname(folder),
          folders: entries
            .filter((e) => e.isDirectory() && !e.name.startsWith("."))
            .map((e) => e.name),
        });
        return;
      }
      if (u.pathname === "/api/create" || u.pathname === "/api/open") {
        const b = await json(req);
        const parent = await fs.realpath(b.folder);
        let folder = parent;
        if (u.pathname === "/api/create") {
          if (!/^[^/\\.][^/\\]*$/.test(b.name) || b.name.length > 120)
            throw Error("Choose a valid project name");
          folder = path.join(parent, b.name);
          await fs.mkdir(folder);
          await fs.mkdir(path.join(folder, "media"));
        }
        folder = await fs.realpath(folder);
        const store = new Store(folder);
        let p: Project,
          backupAvailable = false;
        if (u.pathname === "/api/create")
          p = createProject(b.name, b.width, b.height);
        else {
          try {
            p = await store.read();
          } catch (error) {
            const code = (error as NodeJS.ErrnoException).code;
            if (code && code !== "ENOENT") throw error;
            try {
              p = await store.readBackup();
              backupAvailable = true;
            } catch {
              throw error;
            }
          }
        }
        if (u.pathname === "/api/create") await store.save(p);
        stores.set(
          p.id,
          stores.get(p.id)?.folder === folder ? stores.get(p.id)! : store,
        );
        await registry.add(folder).catch(() => {});
        let recovery: Project | null = null;
        try {
          const r = await store.read(true);
          if (r.id === p.id && r.revision > p.revision) recovery = r;
        } catch {}
        const missing: string[] = [];
        for (const a of p.assets) {
          try {
            await safe(folder, a.path);
          } catch {
            missing.push(a.id);
          }
        }
        reply(res, { project: p, folder, recovery, missing, backupAvailable });
        return;
      }
      if (
        u.pathname === "/api/conversion-formats" ||
        u.pathname === "/api/export-formats"
      ) {
        reply(res, conversions.formats());
        return;
      }
      if (u.pathname === "/api/conversion-upload") {
        const info = await conversions.upload(
          req,
          path.basename(u.searchParams.get("name") || ""),
        );
        if (req.aborted || res.destroyed) {
          await conversions.release(info.id);
          return;
        }
        reply(res, info);
        return;
      }
      if (u.pathname === "/api/conversion-start") {
        const b = await json(req);
        if (jobs.busy())
          throw Error(
            "Wait for the editor export to finish before converting video",
          );
        reply(
          res,
          await conversions.start(
            b.input,
            b.format,
            b.folder,
            b.name,
            b.quality,
            !!b.overwrite,
          ),
        );
        return;
      }
      if (u.pathname === "/api/conversion-job") {
        reply(res, conversions.get(u.searchParams.get("job") || ""));
        return;
      }
      if (u.pathname === "/api/conversion-cancel") {
        const b = await json(req);
        reply(res, conversions.cancel(b.job));
        return;
      }
      if (u.pathname === "/api/conversion-release") {
        const b = await json(req);
        await conversions.release(b.input);
        reply(res, { ok: true });
        return;
      }
      if (u.pathname === "/api/conversion-thumbnail") {
        const file = await conversions.thumbnail(
          u.searchParams.get("input") || "",
        );
        res.setHeader("Content-Type", "image/jpeg");
        sendFile(res, file);
        return;
      }
      if (u.pathname === "/api/conversion-preview") {
        const source = conversions.source(u.searchParams.get("input") || "");
        const stat = await fs.stat(source.file);
        const types: Record<string, string> = {
          ".mp4": "video/mp4",
          ".m4v": "video/mp4",
          ".mov": "video/quicktime",
          ".webm": "video/webm",
          ".mkv": "video/x-matroska",
          ".avi": "video/x-msvideo",
        };
        const headers = {
          "Content-Type":
            types[path.extname(source.file)] || "application/octet-stream",
          "Accept-Ranges": "bytes",
          "Cache-Control": "no-store",
        };
        const range = req.headers.range;
        if (range) {
          const m = /^bytes=(\d+)-(\d*)$/.exec(range);
          if (!m) throw Error("Invalid byte range");
          const start = Number(m[1]),
            end = Math.min(m[2] ? Number(m[2]) : stat.size - 1, stat.size - 1);
          if (start > end) {
            res.writeHead(416, { "Content-Range": `bytes */${stat.size}` });
            res.end();
            return;
          }
          res.writeHead(206, {
            ...headers,
            "Content-Range": `bytes ${start}-${end}/${stat.size}`,
            "Content-Length": end - start + 1,
          });
          sendFile(res, source.file, { start, end });
        } else {
          res.writeHead(200, { ...headers, "Content-Length": stat.size });
          sendFile(res, source.file);
        }
        return;
      }
      const id = u.searchParams.get("project") || "";
      const store = stores.get(id);
      if (!store) throw Error("Open a project first");
      if (u.pathname === "/api/auto-subtitles" && req.method === "POST") {
        const body = await json(req);
        if (captionRequest)
          throw Error("Subtitle generation is already running.");
        const project = validate(body.project);
        if (project.id !== id) throw Error("Project mismatch");
        const source = body.source;
        if (
          (source !== "clips" && source !== "music") ||
          (project.slideshow && source !== "music")
        )
          throw Error("Invalid subtitle audio source");
        if (!CAPTION_LANGUAGES.includes(body.language))
          throw Error("Invalid subtitle language");
        const controller = new AbortController();
        captionRequest = controller;
        res.once("close", () => controller.abort());
        try {
          const words = await transcribeProject(
            project,
            source,
            body.language as CaptionLanguage,
            (name) => safe(store.folder, name),
            controller.signal,
          );
          if (!res.destroyed) reply(res, { words });
        } catch (e) {
          if (!res.destroyed) throw e;
        } finally {
          captionRequest = undefined;
        }
        return;
      }
      if (u.pathname === "/api/restore-backup") {
        const body = await json(req);
        if (!Number.isInteger(body.revision) || body.revision < 0)
          throw Error("Invalid backup revision");
        await previews.cancel(id);
        const p = await store.restoreBackup(id, body.revision);
        let recovery: Project | null = null;
        try {
          const r = await store.read(true);
          if (r.id === p.id && r.revision > p.revision) recovery = r;
        } catch {}
        const missing: string[] = [];
        for (const a of p.assets) {
          try {
            await safe(store.folder, a.path);
          } catch {
            missing.push(a.id);
          }
        }
        reply(res, { project: p, folder: store.folder, recovery, missing });
        return;
      }
      if (u.pathname === "/api/discard-recovery") {
        await fs.rm(path.join(store.folder, "recovery.json"), { force: true });
        reply(res, { ok: true });
        return;
      }
      if (u.pathname === "/api/preview-plan") {
        const body = await json(req);
        if (!Array.isArray(body.requests) || body.requests.length > 12)
          throw Error("Invalid preview plan");
        if (!body.requests.length) {
          await previews.cancel(id);
          reply(res, { items: [] });
          return;
        }
        const p = await store.read();
        const work = [];
        for (const r of body.requests as PreviewRequest[]) {
          if (
            !r ||
            typeof r.assetId !== "string" ||
            !Number.isInteger(r.start) ||
            r.start < 0 ||
            r.start % PREVIEW_CHUNK_SECONDS !== 0
          )
            throw Error("Invalid preview section");
          const a = p.assets.find(
            (a) => a.id === r.assetId && a.kind === "video",
          );
          // Newly imported assets may still be waiting for their first autosave.
          if (!a || r.start >= a.duration / 30000) continue;
          try {
            const file = await safe(store.folder, a.path);
            await fs.mkdir(path.join(store.folder, ".cache"), {
              recursive: true,
            });
            await safe(store.folder, ".cache");
            const cache = path.join(
              store.folder,
              ".cache",
              path.basename(a.path),
            );
            await fs.mkdir(cache, { recursive: true });
            await safe(store.folder, path.relative(store.folder, cache));
            work.push({ assetId: a.id, start: r.start, file, cache });
          } catch {
            /* Missing sources remain relinkable; background work is optional. */
          }
        }
        reply(res, { items: previews.plan(id, work) });
        return;
      }
      if (u.pathname === "/api/clear-cache") {
        await previews.cancel(id);
        const cache = path.join(store.folder, ".cache");
        try {
          await safe(store.folder, ".cache");
          await fs.rm(cache, { recursive: true, force: true });
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
        }
        reply(res, { ok: true });
        return;
      }
      if (
        ["/api/waveform", "/api/proxy", "/api/slideshow-beats"].includes(
          u.pathname,
        )
      ) {
        const p = await store.read(),
          a = p.assets.find((a) => a.id === u.searchParams.get("asset"));
        if (!a) throw Error("Save media before preparing previews");
        const file = await safe(store.folder, a.path);
        await fs.mkdir(path.join(store.folder, ".cache"), { recursive: true });
        await safe(store.folder, ".cache");
        const cache = path.join(store.folder, ".cache", path.basename(a.path));
        await fs.mkdir(cache, { recursive: true });
        await safe(store.folder, path.relative(store.folder, cache));
        if (u.pathname === "/api/slideshow-beats") {
          if (
            req.method !== "GET" ||
            a.kind !== "audio" ||
            !a.audio ||
            p.slideshow?.musicId !== a.id ||
            !/\.mp3$/i.test(a.name)
          )
            throw Error("Choose an MP3 in Images to video edit");
          reply(res, await analyzeBeatFile(file, cache));
        } else if (u.pathname === "/api/waveform") {
          if (!a.audio) {
            reply(res, []);
            return;
          }
          reply(res, await waveform(file, cache));
        } else {
          if (a.kind !== "video") throw Error("Choose a video source");
          const controller = new AbortController();
          res.on("close", () => controller.abort());
          await proxy(file, cache, controller.signal);
          reply(res, { ready: true });
        }
        return;
      }
      if (u.pathname === "/api/thumbnail") {
        const p = await store.read(),
          a = p.assets.find((a) => a.id === u.searchParams.get("asset"));
        if (!a || a.kind === "audio") throw Error("Thumbnail unavailable");
        const file = await safe(store.folder, a.path),
          cache = path.join(store.folder, ".cache");
        await fs.mkdir(cache, { recursive: true });
        await safe(store.folder, ".cache");
        const stamp =
          a.kind === "video"
            ? Math.floor(
                Math.max(
                  0,
                  Math.min(
                    a.duration / 30000 - 0.1,
                    Number(u.searchParams.get("time")) || 0,
                  ),
                ),
              )
            : 0;
        const previewImage =
          a.kind === "image" && u.searchParams.get("preview") === "1";
        const extension = previewImage ? ".png" : ".jpg";
        const target = path.join(
          cache,
          path.basename(a.path) +
            "-" +
            stamp +
            (previewImage ? "-preview-1280" : "") +
            extension,
        );
        const task = thumbnailQueue
          .catch(() => {})
          .then(async () => {
            try {
              await fs.access(target);
              return;
            } catch {}
            const temp = path.join(cache, randomUUID() + extension);
            try {
              await run("ffmpeg", [
                "-v",
                "error",
                "-y",
                ...(a.kind === "video" ? ["-ss", String(stamp)] : []),
                "-i",
                file,
                "-frames:v",
                "1",
                "-vf",
                previewImage
                  ? "scale=w='min(1280,iw)':h='min(1280,ih)':force_original_aspect_ratio=decrease"
                  : "scale=240:135:force_original_aspect_ratio=decrease",
                temp,
              ]);
              await fs.rename(temp, target);
            } finally {
              await fs.rm(temp, { force: true });
            }
          });
        thumbnailQueue = task;
        await task;
        res.setHeader(
          "Content-Type",
          previewImage ? "image/png" : "image/jpeg",
        );
        sendFile(
          res,
          await safe(store.folder, ".cache/" + path.basename(target)),
        );
        return;
      }
      if (u.pathname === "/api/save" || u.pathname === "/api/recovery") {
        const p = validate(await json(req));
        if (p.id !== id) throw Error("Project ID mismatch");
        await store.save(p, u.pathname === "/api/recovery");
        reply(res, { revision: p.revision });
        return;
      }
      if (u.pathname === "/api/import") {
        const name = path.basename(u.searchParams.get("name") || "");
        const ext = path.extname(name).toLowerCase();
        if (
          ![
            ".png",
            ".jpg",
            ".jpeg",
            ".avif",
            ".mp4",
            ".webm",
            ".mkv",
            ".wav",
            ".mp3",
            ".m4a",
            ".ogg",
          ].includes(ext)
        )
          throw Error(
            "Unsupported media. Choose AVIF, JPEG, PNG, MP4, WebM or audio.",
          );
        await safe(store.folder, "media");
        const assetId = randomUUID(),
          relative = `media/${assetId}${ext}`,
          target = path.join(store.folder, relative);
        try {
          await pipeline(req, createWriteStream(target, { flags: "wx" }));
          const metadata = await probe(target);
          if (req.aborted || res.destroyed) throw Error("Import canceled");
          let beatGrid;
          if (
            ext === ".mp3" &&
            metadata.kind === "audio" &&
            (u.searchParams.get("slideshowBeats") === "1" ||
              req.headers["x-slideshow-outro"] === "1")
          ) {
            try {
              await fs.mkdir(path.join(store.folder, ".cache"), {
                recursive: true,
              });
              await safe(store.folder, ".cache");
              const cacheRelative = path.join(
                ".cache",
                path.basename(relative),
              );
              const cache = path.join(store.folder, cacheRelative);
              await fs.mkdir(cache, { recursive: true });
              await safe(store.folder, cacheRelative);
              beatGrid = await analyzeBeatFile(target, cache);
            } catch {
              // An analysis error must not reject an otherwise valid audio import.
            }
          }
          if (req.aborted || res.destroyed) throw Error("Import canceled");
          reply(res, {
            ...metadata,
            id: assetId,
            name,
            path: relative,
            beatGrid,
          });
        } catch (e) {
          await fs.rm(target, { force: true });
          throw e;
        }
        return;
      }
      if (u.pathname === "/api/media") {
        const p = await store.read();
        const a = p.assets.find((a) => a.id === u.searchParams.get("asset"));
        if (!a) throw Error("Asset unavailable; save first");
        let file = await safe(store.folder, a.path);
        if (u.searchParams.has("previewChunk")) {
          const start = Number(u.searchParams.get("previewChunk"));
          if (
            a.kind !== "video" ||
            !Number.isInteger(start) ||
            start < 0 ||
            start % PREVIEW_CHUNK_SECONDS !== 0 ||
            start >= a.duration / 30000
          )
            throw Error("Invalid preview section");
          file = await safe(
            store.folder,
            `.cache/${path.basename(a.path)}/preview-v2-${start}.webm`,
          );
        } else if (u.searchParams.get("proxy") === "1" && a.kind === "video") {
          try {
            file = await safe(
              store.folder,
              ".cache/" + path.basename(a.path) + "/preview.webm",
            );
          } catch {}
        }
        const stat = await fs.stat(file);
        const range = req.headers.range;
        const types: Record<string, string> = {
          ".avif": "image/avif",
          ".png": "image/png",
          ".jpg": "image/jpeg",
          ".jpeg": "image/jpeg",
          ".webm": "video/webm",
          ".mp4": "video/mp4",
          ".mp3": "audio/mpeg",
          ".wav": "audio/wav",
          ".ogg": "audio/ogg",
          ".m4a": "audio/mp4",
        };
        const headers = {
          "Content-Type":
            types[path.extname(file)] || "application/octet-stream",
          "Accept-Ranges": "bytes",
        };
        if (range) {
          const m = /^bytes=(\d+)-(\d*)$/.exec(range);
          if (!m) throw Error("Invalid range");
          const start = Number(m[1]),
            end = Math.min(m[2] ? Number(m[2]) : stat.size - 1, stat.size - 1);
          if (start > end) {
            res.writeHead(416, { "Content-Range": `bytes */${stat.size}` });
            res.end();
            return;
          }
          res.writeHead(206, {
            ...headers,
            "Content-Range": `bytes ${start}-${end}/${stat.size}`,
            "Content-Length": end - start + 1,
          });
          sendFile(res, file, { start, end });
        } else {
          res.writeHead(200, { ...headers, "Content-Length": stat.size });
          sendFile(res, file);
        }
        return;
      }
      if (u.pathname === "/api/active-export") {
        reply(res, jobs.active(id));
        return;
      }
      if (u.pathname === "/api/job") {
        reply(res, jobs.get(u.searchParams.get("job") || "", id));
        return;
      }
      if (u.pathname === "/api/cancel-export") {
        const b = await json(req);
        reply(res, jobs.cancel(b.job, id));
        return;
      }
      if (u.pathname === "/api/export") {
        const b = await json(req);
        const output = targetById(b.format);
        if (!conversions.formats().some((t) => t.id === output.id))
          throw Error(
            "This output encoder is unavailable. Install the required FFmpeg encoders and restart the server.",
          );
        const p = validate(b.project);
        if (p.id !== id) throw Error("Project mismatch");
        const folder = await fs.realpath(b.folder);
        if (
          typeof b.name !== "string" ||
          !/^[a-zA-Z0-9 _-]+\.[a-z0-9]+$/i.test(b.name) ||
          path.extname(b.name).toLowerCase() !== "." + output.ext
        )
          throw Error("Use a simple filename ending in ." + output.ext);
        const target = path.join(folder, b.name);
        try {
          await fs.access(target);
          if (!b.overwrite) {
            reply(
              res,
              { error: "Output exists", overwriteRequired: true },
              409,
            );
            return;
          }
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
        }
        for (const a of p.assets) await safe(store.folder, a.path);
        await fs.access(folder, 2);
        if (conversions.busy())
          throw Error("Wait for video conversion to finish before exporting");
        reply(
          res,
          jobs.start(
            p,
            store.folder,
            folder,
            b.name,
            b.quality || "balanced",
            !!b.overwrite,
            output.id,
          ),
        );
        return;
      }
      reply(res, { error: "Unknown endpoint" }, 404);
      return;
    }
    if (u.pathname === "/") {
      res.setHeader("Cache-Control", "no-store");
      let html = await fs.readFile(
        path.resolve(vite ? "index.html" : "dist/index.html"),
        "utf8",
      );
      html = html.replace(
        "<head>",
        `<head><meta name="app-token" content="${token}">`,
      );
      if (!html.includes('name="app-token"'))
        html = html.replace(
          '<html lang="en">',
          `<html lang="en"><meta name="app-token" content="${token}">`,
        );
      res.setHeader("Content-Type", "text/html");
      res.end(vite ? await vite.transformIndexHtml("/", html) : html);
      return;
    }
    if (vite) {
      vite.middlewares(req, res, () => {
        res.writeHead(404);
        res.end();
      });
    } else {
      const file = await safe(path.resolve("dist"), u.pathname.slice(1));
      res.setHeader(
        "Content-Type",
        file.endsWith(".js")
          ? "text/javascript"
          : file.endsWith(".css")
            ? "text/css"
            : file.endsWith(".svg")
              ? "image/svg+xml"
              : "application/octet-stream",
      );
      sendFile(res, file);
    }
  } catch (e) {
    if (!res.headersSent) reply(res, { error: (e as Error).message }, 400);
    else res.destroy();
  }
});
server.on("error", async (error: NodeJS.ErrnoException) => {
  if (error.code === "EADDRINUSE")
    console.error(
      `Port ${port} is already in use. If Simple Video is running, open ${origin} or stop that instance with Ctrl+C. To use another port: PORT=${port === 65535 ? 4174 : port + 1} npm run dev`,
    );
  else console.error(`Could not start Simple Video: ${error.message}`);
  jobs.shutdown();
  await previews.shutdown();
  await vite?.close();
  process.exitCode = 1;
});
server.listen(port, "127.0.0.1", () => console.log(`Simple Video: ${origin}`));
for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.on(signal, () => {
    jobs.shutdown();
    void previews.shutdown();
    void conversions.shutdown();
    server.close();
    void vite?.close();
  });
