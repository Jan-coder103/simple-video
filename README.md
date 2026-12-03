# Simple Video

A local video editor for Firefox. Edit clips, turn photos and music into beat-synced videos, or convert a video without creating a project. No account required; your media stays on your computer.

## Quick start

Install **Node.js 24+**, npm, and **FFmpeg** (including `ffprobe`) on your `PATH`. Firefox is the primary browser.

```sh
npm install
npm run dev
```

Open [http://127.0.0.1:4173](http://127.0.0.1:4173). For production, run `npm run build` and `npm start`. Simple Video is designed for local use, not public hosting.

## What you can do

- **Normal editor:** Cut, trim, crop, and layer clips on four video tracks. Adjust speed, color, fades, and sound, then export to WebM, MP4, MOV, or MKV depending on your FFmpeg encoders.
- **Images to video edit:** Add up to 100 AVIF, JPEG, or PNG images and one MP3. Use **Sync to beat** for cuts that follow the music. **Compare cuts** previews Calm, Dynamic, and Strong beats before you apply a style. Add **Drop flashes**, **Drop screen shake**, or a **Photo grid outro**. Export directly or choose **Open in normal editor** to keep editing.
- **Only convert video filetype:** Change a video's format without creating a project.

Projects autosave in a local folder. To move or back up a project, copy the whole folder, including `media/`.

## Automatic subtitles

In **Normal editor → Subtitles**, choose clip audio or the soundtrack. In **Images to video edit**, captions use the MP3. Choose **Generate subtitles**, then edit the text, font size, and position. Pick **Highlight current word** or **Typewriter**, or download an SRT. Speech works better than sung lyrics. Burning subtitles into a video requires FFmpeg with the `ass` filter (libass).

Install `whisper-cli` (whisper.cpp 1.8.6 or newer) once. It's optional for the rest of the app. At first use, Simple Video downloads the multilingual Tiny model (~75 MiB); transcription then runs locally.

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

For a production build, use `npm start` in place of `npm run dev`. Pass the same variable on subsequent launches, or put `whisper-cli` on your `PATH`.

## Tests and further reading

Run `npm test` and `npm run build`. For browser tests, run `npx playwright install firefox`, start the app in another terminal, and run `npm run test:e2e`.

See the [implementation notes](APP_PLAN.md) for architecture and validation, or the [previous detailed guide](https://github.com/Jan-coder103/simple-video/blob/a5341408d85bd834f12347b274a812ad4528216d/README.md) for shortcuts, codec requirements, and benchmarks.
