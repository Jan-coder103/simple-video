# Simple Video: implementation and remaining work

Updated **1 December 2026**. This document replaces the earlier proposal with the current design, implemented decisions, and remaining validation work. [README.md](README.md) is the user guide and source for setup commands, supported formats, shortcuts, and historical benchmark results.

## Product scope and status

Simple Video is a lightweight, local browser editor for importing media, arranging a rough sequence, making precise cuts and framing adjustments, correcting basic color, adding music, and exporting a video. Typical intended output is 1080p and under five minutes; a source around 50 minutes can be cut down for reuse. This intended workload does not establish a general performance guarantee.

The UI uses TypeScript DOM code with Vite. Node.js handles filesystem access and native FFmpeg/ffprobe processes. Media processing uses local native jobs and browser media/canvas APIs.

| Area              | Implemented behavior                                                                                                                                |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Project lifecycle | Seven aspect ratios, two resolutions per ratio, fixed 30 fps, create/open, owned media, autosave, recovery, confirmed backup restoration, relinking |
| Images to video   | Up to 100 images, click-order grid, uniform duration presets, MP3 repeat/trim, optional beat-synced cuts and drop effects, saved workstation and normal-editor handoff                          |
| Arrangement       | Four equal-card tracks, insert/reorder, track reassignment, undo, permanent lock after timeline editing                                             |
| Timeline          | Time-scaled clips, zoom/scroll, playhead, selection/group moves, two-edge snapping, cuts, trims, copy/paste and duplicate ripple inserts, deletion and track-local gap removal                        |
| Framing           | Position, proportional scale, dedicated crop dialog, source-relative crop bounds                                                                    |
| Color             | Per-instance exposure, contrast, saturation, warm/cool white balance, live sliders, compare, reset, copy/paste                                      |
| Audio and fades   | Clip volume/mute, one music lane, conservative mix gain, peak meter, independent linear visual/audio fades                                          |
| Preview           | Persistent canvas/media/audio connections, bounded resource pool, nearby-clip preloading, gated buffering, automatic proxy sections                 |
| Export            | Six detected codec/container outputs, AV1/Opus WebM default, quality presets, immutable revision jobs, progress/cancel and overwrite protection     |
| Conversion        | Standalone common-video input, six detected output combinations, progress/cancel and temporary storage cleanup                                      |
| Validation        | Production build/TypeScript check, 62 unit/integration tests and 17 Firefox tests passed on 1 December 2026                                         |

Implementation of the feature workflows is complete. Release acceptance remains open for the real-world validation listed below.

## Established interaction decisions

### Local operation and projects

Media stays on the computer. Imports stream through the loopback API into owned copies; installation of dependencies and browsers can require internet access. No account, telemetry, or runtime CDN is needed.

New project chooses aspect ratio, resolution, name, and parent folder. The app creates a named subfolder, then offers Normal editor or Images to video edit. Open project selects that subfolder and returns to the saved workstation. Output dimensions and 30 fps are fixed for the project. Copying the project folder with `media/` preserves its source references; a manifest alone is not a portable backup.

The start screen also provides Only convert video filetype, which needs no project. The normal editor tabs are Import files, Cut and edit, Sound and music, and Export. Browser session state is separate from project semantics and resets when a project is activated.

### Arrangement and timeline

Import files shows equal-width cards; Cut and edit shows time-scaled clips. Assets can be instantiated repeatedly. Stills default to five seconds. Arrangement inserts/reorders clips and packs each track contiguously.

The first committed timeline edit sets `arrangementLocked`. Undo and reopen retain the lock; there is no manual unlock or repack action. Playback, selection, zoom, and canceled gestures do not lock arrangement. Importing remains available after locking; new timeline clips are added at the playhead.

Four visual tracks are stored in compositing order, with Track 4 above Track 1. Clips on different tracks may overlap; clips on the same track may not. Empty canvas is black. Project duration includes music, so music can extend an otherwise finished visual sequence.

| Operation       | Current rule                                                                                                       |
| --------------- | ------------------------------------------------------------------------------------------------------------------ |
| Cut             | Split selected intersecting clips; split all intersecting clips if nothing is selected; ignore existing boundaries |
| Move/group move | Preserve duration and relative offsets; reject invalid track positions and same-track collisions                   |
| Snap            | Default on; 8-pixel threshold converted through timeline zoom; target zero, playhead and other clip edges; moves dock by either selection edge, trims by the dragged edge |
| Copy/paste      | Ctrl/Command+C copies the selected clip(s) to a session clipboard; Ctrl/Command+V ripple-inserts at the playhead on the copied track(s), splitting a crossed clip and shifting following clips on those tracks only |
| Duplicate       | Context-menu action ripple-inserts a copy directly right of the clip, shifting following clips on that track        |
| Trim            | Stay within source bounds and keep a positive duration; following clips remain fixed                               |
| Delete          | Remove instances, retain assets, leave gaps                                                                        |
| Delete this gap | Close a bounded gap on the selected visual track only; include leading gaps, exclude the unbounded tail            |
| Crop/transform  | Crop in normalized source coordinates before scale/position; allow content partly outside the project canvas       |
| Speed           | 0.25×, 0.5×, 1×, 1.5×, 2×; retain source in/out and alter timeline duration; reject collisions                     |

Speed changes intentionally alter audio pitch. Preview disables pitch preservation; export uses rate-based resampling. Pitch-preserving time stretch is not implemented.

The crop dialog supports four anchored corner handles, a movable selection, thirds grid, numeric percentages, pixel dimensions, keyboard nudges and reset/apply/cancel. Apply commits one history step. Timeline gestures have keyboard/numeric alternatives where implemented; context menus support Shift+F10 and keyboard navigation.

### Color, fades, and sound

Color is optional per clip instance. Neutral values are exposure 0 stops, contrast 0, saturation 100%, and temperature 0. Allowed ranges are exposure −2…2, contrast −100…100, saturation 0…200%, and temperature −100…100. Temperature is a warm/cool RGB gain adjustment, not Kelvin-based white balance or tint correction.

Color sliders use transient drafts for live preview and commit on release. Original/corrected comparison affects only the selected editing preview. Copy/paste uses an in-memory browser-session clipboard. Reset restores neutral values. Splits inherit settings; history and manifest saves retain them. Older schema-version-1 projects without color values remain neutral.

Visual/audio fade-in/out lengths are stored separately as ticks, default to zero, and must be nonnegative with their sum fitting the clip. Preview and export share linear envelopes. Gold handles control visual fades; purple handles control audio and music fades.

Clip volume defaults to 100%, supports 0–200%, and mute preserves the setting. The optional music clip starts at zero by default and supports source in/out, timeline start, volume/mute and fades. Normal-editor music plays once by default; images-to-video soundtracks use the optional loop flag. Fit music to video only trims excess duration. An imported video with audio may also supply music.

The fixed conservative mix gain derives from the maximum sum of overlapping unmuted source volumes. Unrelated later clips do not lower that overlap calculation. This is not a loudness normalization, limiter, or ducking system. Preview uses Web Audio and an output peak meter; export uses the corresponding FFmpeg mix.

## Images to video workstation

The cut comparison previews the same bounded excerpt with a temporary slideshow snapshot. Three optional cut profiles use different beat scoring and hold tolerances; applying a style commits it once. The photo grid outro stores frame-quantized reveal times and tile rectangles on the generated project. Canvas preview and native export use the same fill crop and plan, including after normal-editor handoff.

Implemented 1 December 2026. Project creation offers Normal editor or Images to video edit after the project folder is created. Existing projects reopen their saved workstation directly.

The workstation imports up to 100 still images and one active MP3 using the existing streaming, validation, project-owned media, autosave and recovery path. It offers 0.5/1/2/3/5-second presets, a stable filename-sorted grid, explicit click-order badges, final-position badges for remaining images, removal, reset and undo/redo. Clicking selection N removes the selected prefix through N inclusive. Remaining selected images renumber; unselected images follow in natural filename order. Images fit with black bars.

Beat-sync analysis decodes mono PCM via the existing FFmpeg installation, then finds a beat grid using TypeScript spectral flux and onset tracking. The local cache is keyed to the source file; the project retains the analyzed grid. The planner snaps absolute cut points to 30 fps, using fixed timing where no suitable beat is available and repeating the grid using the decoded audio duration. Export and normal-editor handoff use the same ordinary timeline clips.

Drop effects use the same local MP3 analysis cache but detect sustained loudness/bass increases separately from the beat grid. Flashes and shakes are independent, opt-in and spaced at least three seconds apart. Frame-quantized hits are stored on the generated project so preview, export and normal-editor handoff preserve them.

`src/slideshow.ts` generates ordinary contiguous clips on Track 1 and a music lane exactly as long as the visuals. `src/slideshow-ui.ts` mounts the grid and reuses `mountExport`, including preview, output formats, quality, filenames, destination selection, job progress, cancellation and overwrite protection. Export captures the existing immutable revision. Imports disable ordering and export until complete. Optional `Project.slideshow` stores duration, selected asset IDs, active MP3 ID, and beat-sync settings; validation rejects invalid references, presets, duplicate selections and image counts above 100. Schema-version-1 projects without these settings remain supported.

Optional `Music.loop` permits the source-out endpoint to exceed the original audio duration. FFmpeg loops the input and trims the output; preview wraps source position modulo the browser-decoded source duration (which can omit MP3 encoder padding), uses native looping, and clamps readiness to each source boundary. Speculative next-frame readiness checks do not seek the looping audio before the playhead advances. Sound and music explains the extended endpoint after handoff. Existing nonlooped music retains source bounds. Open in normal editor removes the workstation settings, preserves generated tracks/music and saves; in-memory Undo can restore the workstation.

Validation includes sequence/prefix deselection, all duration presets, persistence and validation, native pixel-order/black-bar checks, audible repeated MP3 and long-MP3 trimming, and a complete 100-image native export at synthetic 16×16 dimensions. The Firefox workflow covers the new choice, imports, ordering, limits, save/reopen, playback across short music repeats, export and normal-editor handoff. The 100-image fixture verifies functionality, not full-resolution performance.

## Automatic subtitles

A shared optional project overlay stores timed words, source choice and style. Normal projects can generate captions from the edited clip audio or the soundtrack; the image workstation uses its generated soundtrack timeline. FFmpeg renders only the selected audio locally and whisper.cpp tiny returns token timestamps; the editor groups these into words and short caption lines. The preview draws each frame from the same timeline state that produces the native FFmpeg ASS overlay. Captions persist after saving or opening the sequence in the normal editor, and can be exported separately as SRT.

## Code and runtime architecture

| Module                                                                         | Responsibility                                                                                                          |
| ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `src/main.ts`                                                                  | Project shell, setup, import, arrangement, saving/recovery UI, relinking, shortcuts and Help                            |
| `src/core.ts`                                                                  | Schema/version checks, integer timing, constraints, clip operations and history                                         |
| `src/session.ts`                                                               | Playhead, selection, playback intention, tool, zoom, scrolling, snapping, selected gap and clip clipboard                               |
| `src/editor.ts`, `src/crop.ts`                                                 | Timeline, inspector, sound controls and crop gestures/dialogs                                                           |
| `src/composition.ts`                                                           | Active layers, source time mapping, crop/scale/position geometry                                                        |
| `src/color.ts`, `src/fades.ts`, `src/audio.ts`                                 | Shared color operations, fade envelopes and mix gain                                                                    |
| `src/preview.ts`, `src/playback.ts`                                            | Persistent canvas/media pool, audio graph, rendering, readiness and transport gate                                      |
| `src/preview-plan.ts`, `src/preview-cache.ts`                                  | Section planning, priority, client polling, cache catalog and automatic preparation controls                            |
| `src/export.ts`, `src/converter.ts`, `src/slideshow.ts`, `src/slideshow-ui.ts` | Export/conversion UI and image sequence workstation                                                                     |
| `server/index.ts`                                                              | Local HTTP API, launch authorization, folder/project lifecycle, streaming media/import and serving Vite or built assets |
| `server/storage.ts`, `server/registry.ts`                                      | Ordered manifest/recovery writes and recent-project recovery lookup                                                     |
| `server/media.ts`                                                              | Metadata validation, project filter graph, FFmpeg process execution and progress/cancel                                 |
| `server/derived.ts`, `server/previews.ts`                                      | Waveforms, full/section proxies, serial background queue and cancellation                                               |
| `server/jobs.ts`, `server/conversion.ts`, `server/formats.ts`                  | Immutable export jobs, video conversion lifecycle, shared output target definitions and encoder arguments               |
| `tests/`, `e2e/`, `scripts/benchmark.ts`                                       | Unit/integration checks, Firefox workflows and optional synthetic benchmark                                             |

Vite runs as middleware in the local Node server during development. Production serves `dist/` and the API from the same server. FFmpeg runs asynchronously with argument arrays, without a shell. The app has no separate desktop wrapper or extension requirement. The reusable brand asset is `public/logo.svg`.

### Project and time model

`Project` uses `schemaVersion: 1`, a unique ID, name, width/height, fixed `fps: 30`, revision, arrangement lock, assets, exactly four visual clip arrays, and optional music. Unknown schema versions are rejected.

Assets contain an opaque ID, display name, project-relative `media/` path, kind, duration, dimensions, and audio-presence flag. A clip references an asset and stores start, source in/out, speed, still duration, volume/mute, crop, transform, optional fade lengths, and optional color correction. Music stores one asset reference and its timing, volume/mute, and audio fades.

Timing uses **30,000 integer ticks per second**; one 30 fps output frame spans 1,000 ticks. Video duration is source duration divided by speed and rounded to ticks. Split/trim operations translate timeline offsets back into source time. Crop is normalized to the source; transform position is normalized to project dimensions. Geometry is shared between preview and export.

History stores project snapshots and monotonically advances revisions for commit, undo, and redo. Undo never clears an already-set arrangement lock. Clip selection and transient color/crop/drag drafts are not manifest edits.

### Persistent preview and buffering

One preview engine is reused for the active project. Mounting a different preview tab or rerendering after an edit updates its cloned project/options and reparents its canvas and controls. Unchanged media elements and Web Audio connections survive. Changed/removed source references are released; closing or changing projects disposes the engine.

Media loads lazily for active clips and the next nearby clip on each visual track, plus relevant music. The pool retains at most 16 image/media resources with least-recently-used eviction of unneeded resources. It retains a small recent seek history without opening one decoder per clip in the entire project. When the preview is detached, its frame loop parks and media pauses; remounting retains loaded resources.

Playback intention is separate from readiness. Initial Play and stalls gate the clock/media until the active and next nearby footage is ready for up to two seconds ahead, clamped to available source/project/section ends. Pause during buffering cancels resume. Manual seeking while paused never arms playback. The last complete frame remains visible while waiting. Native decode errors produce a visible error; proxy errors fall back to the original path.

Canvas rendering applies crop/scale, shared RGB corrections, visual alpha fades and layer order. Corrected frames use an intermediate canvas; paused frame results are cached. Preview may use reduced source resolution, while final export renders from originals.

### Automatic proxy sections

The browser posts a bounded plan to `/api/preview-plan`, generally polling once per second. It prioritizes active source positions, the next source section, upcoming cuts within ten timeline seconds, then the beginnings of other imported videos. Plans contain at most 12 distinct asset/section requests; the client retains at most 64 ready section descriptors. A small plan intentionally does not pre-encode every section of every imported source.

Each section spans up to **30 source seconds**, starting at an aligned multiple of 30. Files use `preview-v2-<start>.webm` under the asset cache. Encoding uses VP8/Opus, at most 640 pixels in width, a frequent forced keyframe cadence of approximately half a second, and two codec threads. Source frame timing is retained. Each section is published by rename only after successful encoding, so partial files are not advertised as ready. Cached section duration is checked with ffprobe before reuse by the encoder helper.

`server/previews.ts` runs one automatic encoder globally. Replacement plans cancel obsolete work and reprioritize pending sections. Export/conversion activity suspends background encoding by canceling the running section; unfinished work may resume afterward. Plans expire after roughly 15 seconds without refresh. Project close, explicit pause, cache clear and server shutdown cancel background work. This queue does not globally serialize thumbnail/waveform requests or explicit full-proxy jobs from other clients.

Proxy source time equals media-element time plus the section's source offset. Replacement elements are warmed before replacing a usable current element. Missing/unready/failed sections leave original playback available. Explicit Prepare smooth previews still generates full-source proxies and suspends the current client's automatic preparation during that action. Cache clear pauses automatic preparation; cached data can be regenerated.

### Storage, recovery, and import

The project folder contains `project.simplevideo.json`, owned `media/`, optional `recovery.json`, the previous `project.simplevideo.json.bak`, and rebuildable `.cache/` data. The recent-location registry defaults to `.local-state/projects.json`; it is not the project store.

Imports stream into a newly named media file, then probe and validate it. A clip is usable after import completes; the app does not edit from the external original while the owned copy is still uploading. Interrupted/failed imports remove partial owned files. Ordinary saves do not recopy or re-encode media.

Committed edits send complete lightweight project snapshots to the recovery endpoint. Autosave coalesces manifest snapshots after approximately one second idle, with a scheduled save during sustained edits after roughly five seconds. Ctrl/Command+S requests an immediate asynchronous save. Undo history is kept in memory for the active project session.

One ordered writer coalesces pending writes separately for manifest and recovery targets, checks revisions, syncs temporary file contents, retains a previous-manifest backup, and atomically renames the new file. Recovery acknowledgments do not mark the manifest Saved. Save completion for an older revision does not mark newer edits saved. Transient failures receive bounded retry; manual Save and Download manifest remain available.

Startup/open compares recovery and manifest revisions and offers explicit restore/discard/keep-saved choices. When the primary manifest is missing or invalid, opening a project can read a validated, contained `.bak` candidate without modifying disk and offers explicit Restore backup/Cancel. Confirmation enters the same ordered writer as saves. It rechecks the backup and primary, retains an already-repaired valid primary, archives an unreadable primary as `project.simplevideo.json.corrupt-<id>.json`, preserves the validated `.bak`, and atomically restores the primary. Failed writes leave the original and backup intact. A newer same-project recovery snapshot is offered afterward. Relinking copies a replacement of the same kind and at least the original duration, preserves the asset ID, and updates its source path/metadata.

### Export and conversion

Project export compiles an immutable revision into a timestamped FFmpeg filter graph. It includes timing, geometry, color, layers, fades, speed, clip sound and music. AV1/Opus WebM remains the default. The project export menu shares all six converter output combinations and installed-encoder detection. An unavailable default requires explicit selection of another format. Filename extensions must match the selected container; temporary files use that container too. Output is fixed 30 fps; quality presets currently map to AV1 CRF 43 (Smaller file), 35 (Balanced), and 25 (Higher quality), with `libaom-av1` and `-cpu-used 8`.

The standalone converter has its own source/job UI. Its allowed input extensions and the shared six output combinations and encoder requirements are listed in README.md. It uses variable-frame-rate output mode to retain source timing, pads odd dimensions, maps source audio tracks and strips copied metadata. It does not impose project duration, dimensions, or 30 fps. Browser preview capability does not determine native conversion capability.

Only one export/conversion runs at a time. Destination files are written through temporary outputs; overwrite requires confirmation and successful completion. Cancellation/failure cleans partial output and preserves existing destination files. Export jobs can be reattached within the same running server; jobs are not persisted across server restarts. Conversion inputs live in temporary local storage and are released when leaving or during normal server shutdown.

### Local API boundary

The server binds to loopback, validates Host/Origin and a per-launch token, and checks that project-scoped requests refer to opened projects. Project media/cache paths use registered project folders, opaque asset IDs and realpath containment. Native process arguments are arrays. Media endpoints support HTTP byte ranges.

Folder browsing and create/open are authorized before a project exists; conversion similarly has its own temporary-input lifecycle. Node uses the launching user's filesystem permissions. This architecture is for a local workstation, not public hosting.

## Validation and remaining work

The latest completed implementation checks on **1 December 2026** passed the production build/TypeScript check, **64 unit/integration tests**, and **22 Firefox end-to-end tests**. README.md documents how to run them and the earlier synthetic benchmark. Formatting checks also passed.

| Covered area              | Evidence                                                                                                                                                                                                    |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Editing and project state | Split/trim/speed time math, collisions, groups, snapping, undo/redo, validation and permanent lock                                                                                                          |
| Storage/recovery          | Coalesced ordered writes, stale revision rejection, failure preservation, backup creation, startup recovery, confirmed backup restoration with original-file preservation, interrupted import and relinking |
| Media/rendering           | Real AV1/Opus output, AVIF import, layers, geometry, fades, color RGB agreement, volume/mix and speed pitch/audio timing                                                                                    |
| Preview loading           | Stable canvas/video identity across edits/tabs, bounded pool across seeks, automatic section readiness, offsets/boundaries, buffering intention, cache clear and fallback                                   |
| Background jobs           | Serial encoding, seek reprioritization, relink invalidation, failures/retry, cancellation and export contention                                                                                             |
| Conversion/export UI      | All six project/converter targets, native codec/dimension/audio checks, source/format errors, immutable revisions, progress/cancel and output preservation                                                  |
| Firefox interaction       | Setup/import/arrange/edit/music/export, keyboard/context menus, crop gestures, laptop viewport layout and recovery paths                                                                                    |

### Release validation still open

- Select reference hardware, target operating systems, and an explicit browser/media support matrix.
- Run a representative 20-clip, four-track, five-minute composition through a complete encode; historical five-minute measurements covered manifest storage only.
- Measure actual selection/seek/start latency, buffer frequency, browser frame drops, long tasks and aggregate Firefox/Node/FFmpeg memory before claiming a preview speedup.
- Validate sustained playback with demanding sources, large libraries and overlapping layers, including color processing and background encoding contention.
- Systematically cover orientation, VFR, color handling, end-to-end audio sync, source codecs and target devices; current fixtures cover selected cases.
- Exercise actual disk-full, revoked permissions, power loss, large outputs and filesystem replacement behavior on each target OS. Simulated failures and Linux workflow tests do not certify those scenarios.
- Run usability sessions with new users, including arrangement lock, track stacking, crop/speed discoverability, buffering and recovery.
- Review dependency and FFmpeg redistribution requirements before packaging or publishing.

## Performance behavior

Paused previews redraw on changes or media readiness. Playback uses indexed clip and asset lookups; timeline rulers render visible labels and clip insertion is batched. Export settings retain their existing defaults after profiling. Repeatable profiles: `npm run benchmark:editor` and `npm run benchmark:export` (browser profile requires a running server).
