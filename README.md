# Silence Remover

Browser jump-cut tool for talking-head audio and video. Drop a clip, preview skip-cuts on a waveform, and export Premiere / DaVinci / Final Cut timelines plus FFmpeg scripts. Everything runs locally in the tab.

## Run locally

1. Open `index.html` by double-clicking it (`file://` works; scripts are classic, not ES modules).
2. Or serve the folder with any static server, for example:

```bash
python -m http.server 8080
```

Then visit `http://localhost:8080`.

No install, build step, account, or backend is required.

## Use

1. Drop `.mp3`, `.wav`, `.m4a`, `.mp4`, `.webm`, or `.mov`, or click **Try Sample Clip**.
2. Tune threshold, min silence, pre/post padding, and min gap. Presets cover Shorts, YouTube, and podcast pacing.
3. Press Play to hear skip-cut preview. Click a red region to keep a dramatic pause. **Reset manual keeps** clears those overrides.
4. Export XML, FCPXML, FFmpeg, JSON, or CSV.

Keyboard: `Space` play/pause, `S` toggle skip-cut preview, `←` / `→` seek.

## Privacy

Decoding, detection, preview, and export all happen in the browser. Files are not uploaded.

## Export notes

- **Premiere Pro / DaVinci Resolve** downloads FCP7 `xmeml`. 29.97 fps uses `<timebase>30</timebase>` + `<ntsc>TRUE</ntsc>` + DF. 23.976 uses timebase 24 + NTSC.
- **Final Cut Pro / DaVinci Resolve** downloads a single `.fcpxml` with rational times such as `1001/30000s`.
- Browsers cannot read a dropped file’s real disk path. Type an optional media folder if you want it written into the XML, then **Relink Media** in the NLE if the clip is offline.
- **Copy FFmpeg Command** pastes a frame-accurate `trim`/`atrim` + `concat` graph. Long timelines can exceed shell length limits; use **Download FFmpeg Scripts** (`cuts_filter.txt`, `.sh`, `.bat`) instead.
- JSON is `[{start, end, keep}]`. CSV lists the same segments with frame numbers.

If a large video fails to decode, extract audio first:

```bash
ffmpeg -i "input.mp4" -vn -acodec pcm_s16le "input.wav"
```

## GitHub Pages

1. Push this folder to a GitHub repository.
2. In the repo: **Settings → Pages → Deploy from a branch**.
3. Choose the default branch and `/ (root)`, then save.
4. Open the published URL. Relative script paths work on Pages the same way they do locally.

## Tests

Open `tests.html` in a browser. It runs open-page sanity checks for silence, padding, merging, frame math, and XML escaping.

## License

MIT. You may use, copy, modify, and distribute this project, including commercially, provided the copyright notice and this permission notice are included.
