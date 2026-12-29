# PLAN — Silence & Jump-Cut Remover

Source: `silence_jump_cut_remover_grok_build_spec.md` (`silence_remover_grok_brief.md` was not found).  
Stack: HTML5, CSS3, vanilla ES6+. No bundler, no framework, no server.

## 1. File structure

```
silence_remover/
  index.html          # single-page UI: drop zone, canvas, controls, export bar
  styles.css          # dark studio theme, waveform colors, layout
  app.js              # UI wiring, decode, playback, skip-cut, stats, keyboard
  engine.js           # decode helpers, RMS windows, detectSilence(), merge/pad
  exporters.js        # xmeml, fcpxml, FFmpeg command, JSON cut-list
  tests.html          # open-in-browser sanity checks (no test runner)
  README.md           # run locally, privacy, export notes (MIT)
```

Open `index.html` directly, or serve the folder with any static host. Sample clip is synthesized in `app.js` (no media assets).

## 2. Data structures

All times are **seconds** (`number`, float) until export, then converted to frames.

**Audio peaks** (waveform + detection input):

```js
{
  duration: Number,          // seconds
  sampleRate: Number,
  hopSec: Number,            // analysis hop, e.g. 0.01–0.02
  rmsDb: Float32Array,       // one dB value per hop window (mono mixdown)
  peaks: Float32Array,       // min/max pairs for canvas: [min0, max0, min1, max1, ...]
  peakCount: Number          // peaks.length / 2; sized to canvas width × DPR
}
```

**Silence regions** (candidate cuts, before padding):

```js
{
  start: Number,             // seconds, first silent hop
  end: Number,               // seconds, exclusive end of last silent hop
  duration: Number,          // end - start
  keep: Boolean              // false = cut; true after user click-toggle
}
```

**Kept segments** (speech + padding, after merge):

```js
{
  start: Number,             // seconds, clamped to [0, duration]
  end: Number,               // seconds, clamped, end > start
  startFrame: Number,        // integer, round(start * fps)
  endFrame: Number,          // integer, round(end * fps)
  keep: true
}
```

Pipeline: `rmsDb` → silent hops → silence regions → drop short silences → pad kept edges → merge overlaps / micro-gaps → frame-round → drop zero-frame clips → exporters.

Detection defaults: threshold `-35 dB`, min silence `0.40s`, pre/post pad `80–120ms`, fps `24 | 25 | 29.97 | 30 | 50 | 60`.

## 3. Edge cases

- **Word-padding overlaps.** Pre/post pad shrinks each silence. If two kept clips then overlap or touch, merge into one clip. Clamp pad to `[0, duration]`; never emit negative times or ends past file length.
- **Micro-pause merging.** After padding, if the remaining gap between kept clips is `< Min Gap to Cut`, merge so playback does not stutter on tiny jumps.
- **Frame-accurate timecodes.** Convert with the selected fps (use `30000/1001` for 29.97). Round to integer frames. Drop clips where `startFrame === endFrame`. XML/FFmpeg must have no overlapping or negative durations. FCPXML uses rational times (`1001/30000s`, `1/30s`).
- **Silent file.** Zero kept segments; stats and exporters must not divide by zero or write `NaN`.
- **No silence.** One kept segment `0 → duration`.
- **Manual keep.** Click a cut region to preserve a pause; recompute kept segments from remaining cuts.
- **Soft consonants.** Default pad must leave room so quiet `s` / `t` / `k` endings are not chopped.
- **Filenames.** Escape `& < > " '` in XML; quote paths in FFmpeg commands.
- **Large video decode fail.** Show a graceful error plus a one-line FFmpeg audio-extract command.

## 4. Build checklist

1. Scaffold the files above; wire drop/decode (`.mp3 .wav .m4a .mp4 .webm .mov`) and a synthesized sample clip.
2. Implement `detectSilence()` + pad/merge; add `tests.html` for the edge cases in §3.
3. Draw the canvas waveform (teal keep / red cut), scrubber, click-to-toggle, stats bar.
4. Add skip-cut preview playback (`Space`, `S`, `←/→`).
5. Implement exporters: Premiere/Resolve xmeml, FCPXML, FFmpeg command, JSON.
6. Stress-test real files, mobile layout, console-clean; write README.
