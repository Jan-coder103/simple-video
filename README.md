# Simple Video

A fully local TypeScript video editor with four visual tracks, one background music lane, an images-to-video workstation, and a standalone video converter. Firefox is the primary browser. A Node.js server handles project files and native FFmpeg jobs; media processing stays on your computer, without accounts, cloud services, telemetry, or runtime CDN dependencies.

Documentation updated **1 December 2026**. For the implementation, data model, and remaining work, see [APP_PLAN.md](APP_PLAN.md).

## Install and run

Use Node.js 24 or newer, npm, and FFmpeg/ffprobe on your `PATH`. Default AV1/WebM export requires `libaom-av1` and `libopus`; lightweight previews require `libvpx` and `libopus`. AVIF import requires AVIF decoding. Other import and output formats depend on the decoders and encoders in your FFmpeg installation.

The recorded development environment is Linux with Node 26.13.0, FFmpeg 8.0.1, and Firefox 142.0.1. Cross-platform release validation is still open.

```sh
npm install
npm run dev
```

Open [http://127.0.0.1:4173](http://127.0.0.1:4173) in Firefox. Dependency and test-browser installation may need internet access; normal app operation does not.

To serve a production build:

```sh
npm run build
npm start
```

If the port is occupied, stop the other instance or choose a different port:

```sh
PORT=4174 npm run dev
```

The app prints its address when it starts. Restart the server after changing the installed FFmpeg encoders, because encoder detection runs at startup.

### Configuration

| Variable                | Purpose                                                   | Default                                |
| ----------------------- | --------------------------------------------------------- | -------------------------------------- |
| `PORT`                  | Local server port                                         | `4173`                                 |
| `SIMPLEVIDEO_STATE_DIR` | Directory containing the recent-project recovery registry | `.local-state` in the launch directory |
| `TEST_BASE_URL`         | Existing server used by Playwright tests                  | `http://127.0.0.1:4173`                |
| `FIREFOX_EXECUTABLE`    | Optional path to a Firefox test executable                | Playwright-managed Firefox             |

## Create, open, and move projects

The start and project setup screens have a subtle field of drifting mint fragments that gently moves aside around the pointer. The background stops animating when the page is hidden and stays still when reduced motion is enabled. It is released when an editor opens.

Choose **New project**, select an aspect ratio and resolution, enter a name, and choose a parent folder. The app creates a project-named subfolder, then offers **Normal editor** and **Images to video edit**. Normal editor opens the existing editor. Projects use a fixed 30 fps output rate and fixed dimensions.

| Aspect ratio | Available resolutions   | Default     |
| ------------ | ----------------------- | ----------- |
| 16:9         | 1280 × 720; 1920 × 1080 | 1920 × 1080 |
| 9:16         | 720 × 1280; 1080 × 1920 | 1080 × 1920 |
| 1:1          | 720 × 720; 1080 × 1080  | 1080 × 1080 |
| 4:3          | 960 × 720; 1440 × 1080  | 1440 × 1080 |
| 3:4          | 720 × 960; 1080 × 1440  | 1080 × 1440 |
| 3:2          | 1080 × 720; 1620 × 1080 | 1620 × 1080 |
| 2:3          | 720 × 1080; 1080 × 1620 | 1080 × 1620 |

Choose **Open project** and select that project subfolder to reopen it. The folder picker supports browsing folders or entering a path. Copy the entire project folder, including `media/`, to move or back up your work. A manifest downloaded after a save error contains edit decisions, not the source media.

## Turn images into a video

Use **Compare cuts** to preview Calm, Dynamic and Strong beats on the same excerpt (up to 10 seconds, starting at or near the current playhead). The comparison does not change the project until you apply a style. All three keep the same image order and runtime. If the soundtrack has no reliable beat grid, the preview uses fixed timing.

Enable **Photo grid outro** to reveal up to nine project photos in the final seconds, with a larger featured photo. The start follows a strong nearby beat when available; the grid does not extend the video. The same grid and reveal timing appear in preview and export, and are kept on handoff to the normal editor.

After creating a project folder, choose **Images to video edit**.

1. Choose or drop up to **100 still AVIF, JPEG, or PNG images**. Add images in multiple batches, and use Remove to take an image out. A batch that would exceed 100 images, contains unsupported extensions, or includes more than one MP3 is rejected before upload. Media decoding failures are reported per file; successfully decoded files remain imported.
2. Choose or drop one **MP3**. Choosing another MP3 replaces the soundtrack. Short music repeats automatically; long music is trimmed. Music ends exactly with the image sequence.
3. Choose **0.5, 1, 2, 3, or 5 seconds** per image (default: 2 seconds). By default the preset applies to every image. Turn on **Sync to beat** to analyze the MP3 locally and move eligible cuts to nearby beats, favoring stronger accents. The preset still sets the approximate pace, and total length and image order are unchanged. If no reliable rhythm is found, the fixed preset is used. All imported images appear in the video. Images keep their proportions and fit inside the project frame with black bars.
4. Click image thumbnails in the desired order. Numbered images play first in click order. Unnumbered images follow in filename order, with numeric sorting: `2.png` precedes `10.png`. Their **Next** badges show their final positions. The grid stays in filename order so thumbnails do not move while selecting.
5. Clicking a numbered image clears that selection **and all earlier numbered selections**. For example, clicking number 2 clears numbers 1 and 2; the former number 3 becomes number 1. **Reset order** clears all explicit selections. Undo/redo also works.
6. Review playback, select the output file type and quality, and enter a filename. **Go — choose output folder and export** chooses the destination and starts the existing export pipeline. Project dimensions and 30 fps apply. Progress, cancellation, overwrite confirmation, and completed output paths work as in the normal editor. Images and an MP3 must be ready before Go is enabled.

**Drop flashes** and **Drop screen shake** are separate opt-in effects in the slideshow. They respond to marked rises in loudness or bass, not every beat, and work independently of **Sync to beat**. The restrained flash and shake share the same frame timing in preview and export. If the soundtrack has no strong contrast, neither effect is applied.

The workstation, imported media, duration, and selected order autosave with the project and return when reopening its folder. **Open in normal editor** hands the generated sequence and repeating soundtrack to Cut and edit, retaining the current image timing, order, and any applied drop effects. The handoff is saved; Undo can restore the workstation before making further changes. Removed/replaced media copies remain in the project folder; ordinary saves do not delete source files.

## Automatic subtitles

In the normal editor, open **Subtitles** and choose audio from the edited clips or the soundtrack. In **Images to video edit**, the **Automatic subtitles** controls use its MP3 soundtrack, including trims and loops. For best results, use spoken audio rather than sung lyrics. **Generate subtitles** inserts an editable timeline overlay with timed words. Choose font size, top/center/bottom placement, and either **Highlight current word** or **Typewriter**. Wording can be corrected under **Review subtitle text**. The resulting overlay is saved with the project, follows the normal-editor handoff and is burned into exports. **Download SRT** saves the plain timed text separately. Regenerate after changing the timing of the spoken material.

Optional one-time setup:
- Install [whisper.cpp 1.8.6 or newer](https://github.com/ggml-org/whisper.cpp) and add its `whisper-cli` executable to your PATH, or set `SIMPLEVIDEO_WHISPER_BIN` to the executable path before starting Simple Video. The feature is optional; the rest of the app does not require the executable.
- The first transcription downloads the official multilingual `ggml-tiny.bin` (about 75 MiB) into the local state directory and verifies its SHA-256. To install fully offline, download the verified model separately and set `SIMPLEVIDEO_WHISPER_MODEL` to its path. No footage or audio is uploaded.
- Exporting a video with subtitles requires an FFmpeg build with the `ass` filter (libass). The preview and SRT download do not require libass. DejaVu Sans is preferred for both; your system can substitute a font if it is missing.
- The generator supports projects up to 30 minutes. Word timing is estimated, especially for fast speech and songs.

### Install `whisper-cli` on Linux

On Debian or Ubuntu, install Git, CMake, and the C/C++ build tools:

```sh
sudo apt update
sudo apt install git cmake build-essential
```

On other Linux distributions, install the equivalent tools with your package manager. Then build the tested [whisper.cpp v1.8.6 release](https://github.com/ggml-org/whisper.cpp/releases/tag/v1.8.6) and check that the CLI runs:

```sh
git clone --depth 1 --branch v1.8.6 https://github.com/ggml-org/whisper.cpp.git "$HOME/whisper.cpp"
cmake -S "$HOME/whisper.cpp" -B "$HOME/whisper.cpp/build" -DCMAKE_BUILD_TYPE=Release
cmake --build "$HOME/whisper.cpp/build" --target whisper-cli --parallel
"$HOME/whisper.cpp/build/bin/whisper-cli" --help
```

Keep that build directory in place. From the Simple Video project directory, start (or restart) the app with:

```sh
SIMPLEVIDEO_WHISPER_BIN="$HOME/whisper.cpp/build/bin/whisper-cli" npm run dev
```

For a production build, use `npm start` in place of `npm run dev`. Pass the same variable on subsequent launches, or make `whisper-cli` available on your `PATH`. No separate model installation is needed: the app downloads Tiny the first time you select **Generate subtitles**.

## Import and arrange

Import files with the file picker or drag and drop. Files stream into project-owned `media/` copies; each import shows progress and can be canceled. Unsupported files fail independently. A successfully imported asset can be reused as multiple independent clips.

| Media        | Editor inputs                                          |
| ------------ | ------------------------------------------------------ |
| Still images | Still AVIF, JPEG, PNG; animated images are rejected    |
| Video        | MP4, WebM, MKV containing H.264, AV1, VP8, or VP9      |
| Audio        | MP3, WAV, OGG, M4A, subject to FFmpeg decoding support |

Browser playback support depends on installed browser decoders. Native FFmpeg import validation and browser preview support are separate checks. Audio-only sources are used through the music lane, rather than placed on visual tracks.

In **Import files**, arrange equal-width clip cards on four tracks. Card width does not represent duration; each card shows its actual duration. Drag to insert/reorder, or use the arrow and track controls. Drags use a compact thumbnail and caption, with a media-type fallback while a thumbnail is unavailable. Drop targets highlight during rough arrangement; Cut and edit shows the insertion time while hovering over a track. New still-image clips last five seconds.

The first committed timeline edit permanently locks rough card arrangement, including after undo and reopen. Importing remains available. Add new clips from **Cut and edit** at the playhead, then move them on the time-scaled timeline.

Use **Remove from project** on an imported media card to remove the asset and all its timeline uses, including music. Used assets require confirmation. Undo restores the asset and clips; source copies stay on disk so saved work and Undo remain safe. **Delete clip** still removes only a timeline instance.

## Cut and edit

The selected workstation shape slides between tabs. The arrow in the upper-right corner of Your media slides the sidebar out of view to give the editor more room; a small tab on the left edge restores it. Both animations respect reduced-motion preferences.

The top-right expand/collapse button enters and exits fullscreen for the entire editor, including the images-to-video workstation. Escape also exits fullscreen; the button stays in sync across edits and workstation changes.

The compact 54-pixel header combines workstation tabs, a labeled project name, save status, and smaller controls. Curved-arrow Undo/Redo buttons keep their tooltips and accessible names. The footer is 27 pixels tall; at narrow widths the header wraps its tabs to keep controls usable.

The preview sits above a time-scaled timeline. Hover over the preview (or focus its controls with the keyboard) for translucent Play/Pause and ±10-second controls. While paused, −/+ step backward/forward by one output frame (1/30 second). Seeking stays inside the project, and paused stepping never starts playback. Two visual rows fit in the timeline viewport; scroll inside it to reach the other tracks and music lane. The media list and selected-clip inspector scroll independently.

- **Select and cut:** click a clip; Ctrl/Command-click selects multiple clips. Cut at playhead splits selected clips, or all intersecting clips when nothing is selected.
- **Move in time:** use Hand to drag clips along the timeline or between tracks. Group moves preserve relative offsets. Same-track overlaps are rejected. Snapping aligns nearby edges and the playhead using a consistent screen-distance threshold.
- **Trim:** drag a clip edge or enter exact start/end values. Other clips stay in place.
- **Delete:** Delete selected leaves gaps. Click or right-click a bounded gap and choose Delete this gap to move only later clips on that track left. Other tracks and music stay in place.
- **Frame:** use Move in the preview to position content or resize it proportionally with the corner handles. Move fits the full selected clip and the output frame into a surrounding workspace, revealing dimmed content beyond the dashed output boundary. Corner squares have 32-pixel mouse targets that stay the same size on screen; the view stays steady during a drag and fits again on release.
- **Crop:** use the inspector or clip context menu. The crop editor has a thirds grid, four corner handles, a movable selection, percentage fields, pixel dimensions, keyboard nudges, reset, Apply, and Cancel. Apply commits one undo step.
- **Speed:** choose 0.25×, 0.5×, 1×, 1.5×, or 2×. Audio stays audible and changes pitch with speed. Slower clips need enough free space on their track.

Right-click a clip, or press Shift+F10 while it is focused, for Crop, Edit speed, Cut at playhead, and Delete clip. Track 4 composites above Track 1. Uncovered canvas is black; gaps have silence unless another visual clip or music contributes sound.

Each timeline clip displays three cached thumbnails and, for sources with audio, a waveform. Waveform analysis covers up to the first hour of each source.

### Color correction

Select a clip to find Color correction at the top of the inspector.

| Control       | Range                  | Neutral |
| ------------- | ---------------------- | ------- |
| Exposure      | −2 to +2 stops         | 0       |
| Contrast      | −100 to +100           | 0       |
| Saturation    | 0–200%                 | 100%    |
| White balance | −100 cool to +100 warm | 0       |

Sliders preview changes while dragging and commit one undo step on release. Numeric fields provide exact values. **Show original** / **Show corrected** compares the selected clip without changing saved settings. **Reset color** restores neutral values; **Copy color** / **Paste color** transfers settings between clips in the current browser session.

Corrections work on stills and video, persist through cuts, undo/redo and save/reopen, and apply during export. White balance is a basic warm/cool RGB adjustment, rather than a Kelvin or tint control. Existing projects without color settings open with neutral corrections.

### Fades, sound, and music

Sound and music uses a compact heading, a smaller centered preview, and a grid of controls that fits ordinary laptop projects without page scrolling. Large clip lists scroll within the settings panel.

Gold timeline handles adjust visual fade-in/out; purple handles adjust audio fades, including music. Drag inward to extend a fade, or enter seconds in the clip inspector or Sound and music panel. Fade-in and fade-out lengths together must fit inside the clip. Each committed handle drag is undoable.

In **Sound and music**, adjust each audible clip instance from 0–200% volume or mute it without losing its volume setting. Choose or replace one background music source, set its timeline start and source in/out points, and adjust volume, mute, and fades. Any imported source with audio can supply the music lane. Music selected in the normal editor plays once. A repeating soundtrack handed off from Images to video continues looping; its source-out time can extend beyond the original MP3 length. **Fit music to video** trims excess music; it does not stretch or extend it.

Preview and export use linear fades and the same fixed conservative gain based on the loudest overlap. Non-overlapping sources do not add to that overlap. The Audio peak meter reflects preview output. Music can extend project duration past the last visual clip.

## Loading, playback, and smooth previews

The preview canvas, loaded media elements, and audio connections persist across clip selection, committed edits, and preview tabs. Active clips and the next nearby clip on each track are preloaded. A bounded pool of up to 16 media/image resources keeps recent positions available; closing a project releases them. The preview pauses its media while it is detached in Import files.

Lightweight previews prepare automatically in one background encoding queue. They are local VP8/Opus files up to 640 pixels wide, divided into independently usable 30-second source sections. Frequent keyframes support faster seeking. Sections around the playhead take priority, followed by upcoming footage and other imported videos. You can use a finished section before the rest of a long source is processed.

Original video remains available while sections are pending or preparation fails. Background encoding cancels obsolete queued/running work when the plan changes and yields to editor exports and standalone conversions. Finished previews are cached. Exports always use original media.

- **Automatic previews: on/paused** toggles background preparation in Cut and edit. Pausing preparation keeps already cached previews available.
- **Prepare smooth previews** explicitly generates complete proxies for the project's videos. It can take time for long sources; **Cancel previews** cancels that manual action. Automatic preparation is suspended during the manual action and resumes afterward if enabled.
- **Clear media cache** removes generated previews, thumbnails, and waveform data and pauses automatic preparation. Turn automatic previews on again to regenerate sections; visible thumbnails/waveforms may be requested again by the interface.

On initial Play or a media stall, the clock and media wait for up to two seconds of upcoming material, limited by clip, proxy-section, and project ends. Playback resumes when ready. Pause or Space during buffering cancels automatic resume. The last complete frame stays visible while waiting. Paused seeks do not start playback; unsupported sources show an error instead of waiting indefinitely.

## Export an edited project

**Export** defaults to **AV1 video / Opus audio in WebM**, at the project's dimensions and 30 fps. Its file-type menu also offers AV1/AAC MP4, H.264/AAC MP4/MOV/MKV, and VP9/Opus WebM when their encoders are installed. Choose a format and Smaller file, Balanced, or Higher quality, enter a filename with the matching extension, then choose an output folder and export. Changing the format updates the filename extension.

Export includes all tracks, gaps, framing, crop, speed, color correction, fades, clip audio, and music. It captures an immutable project revision, so editing and saving can continue without changing an active export. Progress shows elapsed time and an estimated remaining time when available.

Only one editor export or standalone conversion runs at a time. Cancel removes partial output. Replacing an existing output requires confirmation and happens only after successful encoding. The completed path is shown in the app. A running export can be reattached after switching tabs or reopening its project within the same server session; jobs are not restored after a server restart.

The editor and standalone converter share the output formats and encoder requirements listed below. If AV1/WebM is unavailable, choose an available alternative explicitly. Format-loading errors disable export and offer Retry loading formats; restart the server after installing encoders.

## Convert a video without a project

Choose **Only convert video filetype** on the start screen. Select or drop a video, choose a format and quality, choose the output folder, and enter a filename. The full destination path is shown before conversion. Browser preview is available only for sources Firefox can decode; FFmpeg may still convert a source that cannot be previewed.

Accepted extensions are MP4, MOV, MKV, WebM, AVI, M4V, MPEG, WMV, FLV, MTS, M2TS, TS, 3GP, and OGV, subject to installed decoders.

| Output | Video / audio | Required encoders       |
| ------ | ------------- | ----------------------- |
| WebM   | AV1 / Opus    | `libaom-av1`, `libopus` |
| MP4    | AV1 / AAC     | `libaom-av1`, `aac`     |
| MP4    | H.264 / AAC   | `libx264`, `aac`        |
| MOV    | H.264 / AAC   | `libx264`, `aac`        |
| MKV    | H.264 / AAC   | `libx264`, `aac`        |
| WebM   | VP9 / Opus    | `libvpx-vp9`, `libopus` |

Only installed encoder combinations appear in the export and converter menus. Format-loading errors include an explanation and Retry loading formats. Inputs stream into temporary local storage. Conversion preserves source timing and audio tracks and uses source dimensions, with at most one pixel of padding for odd dimensions. It re-encodes media; metadata is not copied through unchanged.

Conversion provides progress, elapsed/estimated remaining time, overwrite confirmation, cancellation, and partial-file cleanup. Back releases the temporary input; normal server shutdown also cleans temporary conversion storage.

## Save, recover, and relink

Ordinary saves write edit decisions without re-encoding or recopying unchanged media. Autosave runs after roughly one second of inactivity and schedules a save during sustained editing after roughly five seconds. Save or Ctrl/Command+S requests an immediate asynchronous save. Selection, playhead, zoom, and tools are browser-session state, separate from the saved project.

```text
My project/
  project.simplevideo.json       # Last completed manifest save
  project.simplevideo.json.bak   # Previous manifest, once a prior save exists
  recovery.json                 # Separately written committed-edit snapshot
  media/                        # Owned source copies; keep these
  .cache/                       # Rebuildable previews, thumbnails, waveforms
```

Saves use an ordered writer that coalesces pending snapshots, checks revisions, syncs temporary file contents, and replaces manifests atomically while retaining a backup. A recovery acknowledgment does not mark the manifest Saved. Transient save failures receive bounded retries; Save provides a manual retry, and Download manifest provides an escape route after a save error.

Recently opened locations are recorded in `.local-state/projects.json` by default so startup can find recoverable work. When a recovery snapshot is newer than the saved manifest, choose explicitly whether to restore it, discard it, or keep the saved project. If the main manifest is unreadable or missing and a valid backup exists, Open project offers **Restore backup**. Cancel leaves project files untouched. Confirmation restores the validated backup through the ordered writer, keeps the `.bak` file and media, and preserves an unreadable primary separately as `project.simplevideo.json.corrupt-<id>.json`. A newer recovery snapshot is then offered as usual. An already repaired valid primary is retained instead of being rolled back.

Missing owned media is reported in the asset panel. Relink a replacement of the same media kind with at least the original duration. Clip references are retained while the replacement is copied into the project. Moving only the manifest or deleting `media/` leaves sources unavailable.

## Keyboard and accessibility

| Shortcut             | Action                                                            |
| -------------------- | ----------------------------------------------------------------- |
| Space                | Play/pause, including canceling automatic resume during buffering |
| Delete               | Delete selected clips, leaving gaps                               |
| Ctrl/Command-click   | Toggle clip multi-selection                                       |
| Ctrl/Command+Z       | Undo                                                              |
| Ctrl/Command+Shift+Z | Redo                                                              |
| Ctrl/Command+S       | Save                                                              |
| Shift+F10 on a clip  | Open its context menu                                             |
| Escape               | Cancel a drag or close an unapplied dialog                        |

Editing shortcuts are suppressed while typing or while a dialog is open. Save remains available while typing, outside dialogs. Controls include focus indicators, labeled fields, accessible dialogs, and alternatives to common drag actions.

## Local access

The server binds to loopback and checks the host and request origin. Local filesystem/job API requests require a per-launch token; project operations also require an opened project. Folder browsing, project creation/opening, and conversion have their own launch-token checks before a project exists. Media is addressed by opaque asset IDs with realpath containment checks and HTTP range serving. FFmpeg runs as a child process with argument arrays.

Filesystem access uses the operating-system permissions of the account running Node. This is a local workstation app, not a server intended for public network hosting.

The header and favicon use the reusable SVG logo at [public/logo.svg](public/logo.svg).

## Verify

The full media/conversion test suite requires all encoder combinations listed in the conversion table, plus the image/video fixture decoding support.

Run unit/integration checks and the TypeScript/production build:

```sh
npm test
npm run build
```

Install the test browser once, then start the app in another terminal before running Firefox tests:

```sh
npx playwright install firefox
npm run test:e2e -- --workers=1
```

On the recorded Ubuntu 26.04 host, the browser installer used `PLAYWRIGHT_HOST_PLATFORM_OVERRIDE=ubuntu24.04-x64`. `FIREFOX_EXECUTABLE` selects an existing compatible test binary. To test a different running port:

```sh
TEST_BASE_URL=http://127.0.0.1:4174 npm run test:e2e -- --workers=1
```

Latest implementation validation, **1 December 2026**: production build/TypeScript, **64 unit/integration tests**, **22 Firefox end-to-end tests**, and formatting checks passed. Performance profiles: `npm run benchmark:editor` (requires a running server) and `npm run benchmark:export`.

Coverage includes editing/history and permanent lock; ordered saves, recovery and relinking; real media encode/decode and speed/audio behavior; fades and color preview/export agreement; conversion targets and cancellation; persistent video/canvas identity across edits and tabs; bounded resource reuse; automatic proxy sections, source offsets and boundary playback; buffering pause/resume; cache clearing, original-source fallback, background queue priority, export contention, all six project output formats, and confirmed backup restoration with failure preservation.

### Historical benchmark — 26 November 2026

```sh
npm run benchmark
```

This is an optional, substantial workload; allow roughly 8 GB of temporary free disk space. The script creates synthetic media, reports its environment and timings, and removes its temporary files afterward.

On an Intel i5-8265U with 8 logical threads and approximately 15 GiB RAM, the benchmark created a repeating **50-minute 1920 × 1080 / 30 fps source of 3,590,129,704 bytes**, copied it into owned storage, retained its last two seconds, saved/reopened, and exported AV1/Opus.

| Measurement                 | Single run | Run concurrent with Firefox tests |
| --------------------------- | ---------- | --------------------------------- |
| Copy source                 | 1.9 s      | 8.8 s                             |
| Save retained project       | 4 ms       | 8 ms                              |
| Reopen retained project     | 1 ms       | Not separately reported           |
| Encode retained two seconds | 20.8 s     | 32.6 s                            |

The exported duration was 2.008 s. A separate 20-clip, four-track, five-minute manifest saved in 2–3 ms and reopened in 0–2 ms; its complete render was not measured. GNU time reported 621,292 KiB maximum resident set size for a waited process during the concurrent run, not aggregate Firefox/Node/FFmpeg memory.

These synthetic measurements establish functionality and historical costs. They do not measure the new preview improvements or predict performance on other machines.

## Validation limits

Project setup offers the resolutions above and fixed 30 fps output. The documentation describes implemented workflows rather than a future feature roadmap.

Release validation still needs real-user usability sessions, an agreed reference machine and browser/media matrix, a full representative five-minute composition encode, systematic orientation/VFR/color/audio-sync coverage, browser frame-drop and long-task measurements, and actual disk-full, revoked-permission, power-loss, and large-output testing across target operating systems. Existing checks are not cross-platform release certification.
