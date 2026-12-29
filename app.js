/* Silence Remover — UI, decode, waveform, preview, export */
(function (global) {
  "use strict";

  var SR = global.SR;
  var state = {
    file: null,
    filename: "",
    isVideo: false,
    objectUrl: null,
    analysis: null,
    result: null,
    overrides: [],
    peaks: null,
    peakCount: 0,
    audioCtx: null,
    media: null,
    playing: false,
    skipCut: true,
    dragging: false,
    dragMoved: false,
    dragStartX: 0,
    raf: 0
  };

  var els = {};

  function $(id) { return document.getElementById(id); }

  function cacheEls() {
    [
      "sampleBtn", "fileInput", "browseBtn", "dropZone", "workspace", "errorBanner",
      "errorText", "errorCmd", "copyErrorCmd", "fileName", "fileMeta", "resetFileBtn",
      "previewVideo", "previewAudio", "wave", "playBtn", "skipCutToggle", "timeReadout",
      "statOriginal", "statNew", "statSaved", "statCuts", "threshold", "minSilence",
      "prePad", "postPad", "minGap", "fps", "thresholdVal", "minSilenceVal", "prePadVal",
      "postPadVal", "minGapVal", "mediaFolder", "resetOverridesBtn", "exportXmlBtn",
      "exportFcpxmlBtn", "copyFfmpegBtn", "downloadFfmpegBtn", "exportJsonBtn",
      "exportCsvBtn", "statusLine"
    ].forEach(function (id) { els[id] = $(id); });
  }

  function setStatus(msg) {
    els.statusLine.textContent = msg || "";
  }

  function showError(message, filename) {
    els.errorBanner.hidden = false;
    els.errorText.textContent = message;
    if (filename) {
      els.errorCmd.hidden = false;
      els.copyErrorCmd.hidden = false;
      els.errorCmd.textContent = SR.ffmpegExtractCommand(filename);
    } else {
      els.errorCmd.hidden = true;
      els.copyErrorCmd.hidden = true;
      els.errorCmd.textContent = "";
    }
  }

  function hideError() {
    els.errorBanner.hidden = true;
  }

  function getAudioCtx() {
    if (!state.audioCtx) {
      var Ctx = global.AudioContext || global.webkitAudioContext;
      state.audioCtx = new Ctx();
    }
    if (state.audioCtx.state === "suspended") state.audioCtx.resume();
    return state.audioCtx;
  }

  function currentOptions() {
    return {
      thresholdDb: Number(els.threshold.value),
      minSilence: Number(els.minSilence.value),
      prePad: Number(els.prePad.value) / 1000,
      postPad: Number(els.postPad.value) / 1000,
      minGap: Number(els.minGap.value),
      fpsKey: els.fps.value,
      overrides: state.overrides
    };
  }

  function updateSliderLabels() {
    els.thresholdVal.textContent = els.threshold.value + " dB";
    els.minSilenceVal.textContent = Number(els.minSilence.value).toFixed(2) + " s";
    els.prePadVal.textContent = els.prePad.value + " ms";
    els.postPadVal.textContent = els.postPad.value + " ms";
    els.minGapVal.textContent = Number(els.minGap.value).toFixed(2) + " s";
  }

  function applyPreset(name) {
    var p = SR.PRESETS[name];
    if (!p) return;
    els.threshold.value = String(p.thresholdDb);
    els.minSilence.value = String(p.minSilence);
    els.prePad.value = String(Math.round(p.prePad * 1000));
    els.postPad.value = String(Math.round(p.postPad * 1000));
    els.minGap.value = String(p.minGap);
    updateSliderLabels();
    recompute();
  }

  function revokeUrl() {
    if (state.objectUrl) {
      URL.revokeObjectURL(state.objectUrl);
      state.objectUrl = null;
    }
  }

  function stopPlayback() {
    if (state.media) {
      state.media.pause();
    }
    state.playing = false;
    els.playBtn.textContent = "Play";
    if (state.raf) {
      cancelAnimationFrame(state.raf);
      state.raf = 0;
    }
  }

  function mediaDuration() {
    if (state.analysis) return state.analysis.duration;
    if (state.media && isFinite(state.media.duration)) return state.media.duration;
    return 0;
  }

  function currentTime() {
    return state.media ? state.media.currentTime || 0 : 0;
  }

  function seekTo(time) {
    var dur = mediaDuration();
    time = SR.clamp(time, 0, dur);
    if (state.media) state.media.currentTime = time;
    updateTimeReadout();
    drawWaveform();
  }

  function updateTimeReadout() {
    els.timeReadout.textContent = SR.formatTime(currentTime()) + " / " + SR.formatTime(mediaDuration());
  }

  function updateStats() {
    var stats = state.result ? state.result.stats : {
      original: 0, keptDuration: 0, cutPercent: 0, cutCount: 0
    };
    els.statOriginal.textContent = SR.formatTime(stats.original);
    els.statNew.textContent = SR.formatTime(stats.keptDuration);
    els.statSaved.textContent = (isFinite(stats.cutPercent) ? stats.cutPercent : 0).toFixed(1) + "%";
    els.statCuts.textContent = String(stats.cutCount || 0);
  }

  function canvasCssSize() {
    var canvas = els.wave;
    var rect = canvas.getBoundingClientRect();
    return {
      width: Math.max(1, Math.floor(rect.width)),
      height: Math.max(1, Math.floor(rect.height))
    };
  }

  function rebuildDisplayPeaks() {
    if (!state.analysis) return;
    var size = canvasCssSize();
    var dpr = global.devicePixelRatio || 1;
    var buckets = Math.max(1, Math.floor(size.width * dpr));
    var packed = SR.resamplePeaks(state.analysis, buckets);
    state.peaks = packed.peaks;
    state.peakCount = packed.peakCount;
  }

  function resizeCanvas() {
    var canvas = els.wave;
    var size = canvasCssSize();
    var dpr = global.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.floor(size.width * dpr));
    canvas.height = Math.max(1, Math.floor(size.height * dpr));
    var ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    rebuildDisplayPeaks();
    drawWaveform();
  }

  function timeToX(time, width) {
    var dur = mediaDuration() || 1;
    return (time / dur) * width;
  }

  function xToTime(x, width) {
    var dur = mediaDuration() || 0;
    return SR.clamp((x / width) * dur, 0, dur);
  }

  function drawWaveform() {
    var canvas = els.wave;
    var ctx = canvas.getContext("2d");
    var size = canvasCssSize();
    var w = size.width;
    var h = size.height;
    var mid = h / 2;
    var i, x, mn, mx, t, cut, kept;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#0b0d12";
    ctx.fillRect(0, 0, w, h);

    if (!state.analysis || !state.result) return;

    var cuts = state.result.cuts || [];
    var keptSegs = state.result.kept || [];

    for (i = 0; i < keptSegs.length; i++) {
      kept = keptSegs[i];
      ctx.fillStyle = "rgba(45, 212, 191, 0.10)";
      ctx.fillRect(timeToX(kept.start, w), 0, Math.max(1, timeToX(kept.end, w) - timeToX(kept.start, w)), h);
    }
    for (i = 0; i < cuts.length; i++) {
      cut = cuts[i];
      ctx.fillStyle = "rgba(240, 113, 120, 0.28)";
      ctx.fillRect(timeToX(cut.start, w), 0, Math.max(1, timeToX(cut.end, w) - timeToX(cut.start, w)), h);
    }

    if (state.peaks && state.peakCount) {
      for (i = 0; i < state.peakCount; i++) {
        x = (i + 0.5) / state.peakCount * w;
        t = xToTime(x, w);
        mn = state.peaks[i * 2];
        mx = state.peaks[i * 2 + 1];
        cut = SR.findRegionAt(cuts, t);
        ctx.strokeStyle = cut ? "rgba(240, 113, 120, 0.85)" : "rgba(45, 212, 191, 0.95)";
        ctx.beginPath();
        ctx.moveTo(x, mid + mn * (mid - 8));
        ctx.lineTo(x, mid - mx * (mid - 8));
        ctx.stroke();
      }
    }

    var px = timeToX(currentTime(), w);
    ctx.strokeStyle = "#f8fafc";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, h);
    ctx.stroke();
    ctx.lineWidth = 1;
  }

  function recompute() {
    if (!state.analysis) return;
    state.result = SR.detectSilence(state.analysis, currentOptions());
    updateStats();
    drawWaveform();
  }

  function exportMeta() {
    return {
      filename: state.filename || "media.wav",
      mediaFolder: els.mediaFolder.value.trim(),
      duration: mediaDuration(),
      fpsKey: els.fps.value,
      isVideo: state.isVideo,
      sequenceName: (state.filename || "media") + " jump cuts"
    };
  }

  function requireResult() {
    if (!state.result) {
      setStatus("Load a clip before exporting.");
      return false;
    }
    return true;
  }

  function baseName() {
    return (state.filename || "silence_remover").replace(/\.[^.]+$/, "");
  }

  function tick() {
    if (!state.media) return;
    if (state.skipCut && state.result && !state.media.paused) {
      var t = state.media.currentTime;
      var skipTo = SR.nextSkipTime(state.result.cuts, t, mediaDuration());
      if (skipTo > t + 0.001) {
        if (skipTo >= mediaDuration() - 0.01) {
          state.media.pause();
          state.media.currentTime = mediaDuration();
          state.playing = false;
          els.playBtn.textContent = "Play";
        } else {
          state.media.currentTime = skipTo;
        }
      }
    }
    updateTimeReadout();
    drawWaveform();
    if (!state.media.paused) {
      state.raf = requestAnimationFrame(tick);
    } else {
      state.playing = false;
      els.playBtn.textContent = "Play";
      state.raf = 0;
    }
  }

  function togglePlay() {
    if (!state.media) return;
    if (state.media.paused) {
      if (state.skipCut && state.result) {
        var skipTo = SR.nextSkipTime(state.result.cuts, state.media.currentTime, mediaDuration());
        if (skipTo !== state.media.currentTime) state.media.currentTime = skipTo;
      }
      var playPromise = state.media.play();
      if (playPromise && playPromise.catch) {
        playPromise.catch(function (err) {
          setStatus("Playback failed: " + (err && err.message ? err.message : "unknown error"));
        });
      }
      state.playing = true;
      els.playBtn.textContent = "Pause";
      if (!state.raf) state.raf = requestAnimationFrame(tick);
    } else {
      stopPlayback();
      drawWaveform();
    }
  }

  function bindMedia(el) {
    el.onended = function () {
      state.playing = false;
      els.playBtn.textContent = "Play";
      updateTimeReadout();
      drawWaveform();
    };
    el.onloadedmetadata = function () {
      updateTimeReadout();
    };
  }

  function showWorkspace() {
    els.dropZone.hidden = true;
    els.workspace.hidden = false;
    resizeCanvas();
  }

  function resetToDrop() {
    stopPlayback();
    revokeUrl();
    state.file = null;
    state.analysis = null;
    state.result = null;
    state.overrides = [];
    state.peaks = null;
    els.previewVideo.removeAttribute("src");
    els.previewAudio.removeAttribute("src");
    els.previewVideo.hidden = true;
    els.previewAudio.hidden = true;
    els.workspace.hidden = true;
    els.dropZone.hidden = false;
    els.fileInput.value = "";
    setStatus("");
  }

  async function loadBlob(blob, filename, isVideo) {
    hideError();
    stopPlayback();
    revokeUrl();
    setStatus("Decoding audio…");

    var ctx = getAudioCtx();
    var arrayBuffer;
    try {
      arrayBuffer = await blob.arrayBuffer();
    } catch (err) {
      showError("Could not read that file in the browser.", filename);
      setStatus("");
      return;
    }

    var audioBuffer;
    try {
      audioBuffer = await SR.decodeAudioData(ctx, arrayBuffer);
    } catch (err) {
      showError(
        "Could not decode audio from this file. Large videos can exceed browser memory. Extract a WAV with FFmpeg, then drop the WAV here.",
        filename
      );
      setStatus("");
      return;
    }

    if (!audioBuffer || !audioBuffer.duration) {
      showError("Decoded audio is empty or too short to analyze.", filename);
      setStatus("");
      return;
    }

    state.file = blob;
    state.filename = filename;
    state.isVideo = !!isVideo;
    state.overrides = [];
    state.analysis = SR.computeAnalysis(audioBuffer, SR.HOP_SEC);
    state.objectUrl = URL.createObjectURL(blob);

    if (state.isVideo) {
      els.previewAudio.pause();
      els.previewAudio.removeAttribute("src");
      els.previewAudio.hidden = true;
      els.previewVideo.hidden = false;
      els.previewVideo.src = state.objectUrl;
      state.media = els.previewVideo;
    } else {
      els.previewVideo.pause();
      els.previewVideo.removeAttribute("src");
      els.previewVideo.hidden = true;
      els.previewAudio.hidden = false;
      els.previewAudio.src = state.objectUrl;
      state.media = els.previewAudio;
    }
    bindMedia(state.media);

    els.fileName.textContent = filename;
    els.fileMeta.textContent = " · " + SR.formatTime(state.analysis.duration) + (state.isVideo ? " · video" : " · audio");
    showWorkspace();
    requestAnimationFrame(resizeCanvas);
    recompute();
    updateTimeReadout();
    setStatus("Ready. Adjust sliders, click red cuts to keep a pause, then export.");
  }

  async function handleFile(file) {
    if (!file) return;
    if (!SR.isAllowedFile(file)) {
      showError("Unsupported file type. Use .mp3, .wav, .m4a, .mp4, .webm, or .mov.");
      return;
    }
    await loadBlob(file, file.name, SR.isVideoFile(file));
  }

  async function loadSample() {
    try {
      var ctx = getAudioCtx();
      var blob = SR.createSampleWavBlob(ctx);
      await loadBlob(blob, "sample_talking_head.wav", false);
    } catch (err) {
      showError("Could not synthesize the sample clip: " + (err && err.message ? err.message : "unknown error"));
    }
  }

  function canvasPointer(ev) {
    var rect = els.wave.getBoundingClientRect();
    var x = (ev.clientX - rect.left);
    return { x: x, width: rect.width, time: xToTime(x, rect.width) };
  }

  function onWavePointerDown(ev) {
    if (!state.analysis) return;
    state.dragging = true;
    state.dragMoved = false;
    state.dragStartX = ev.clientX;
    els.wave.setPointerCapture(ev.pointerId);
    var p = canvasPointer(ev);
    seekTo(p.time);
  }

  function onWavePointerMove(ev) {
    if (!state.dragging) return;
    if (Math.abs(ev.clientX - state.dragStartX) > 4) state.dragMoved = true;
    var p = canvasPointer(ev);
    seekTo(p.time);
  }

  function onWavePointerUp(ev) {
    if (!state.dragging) return;
    state.dragging = false;
    try { els.wave.releasePointerCapture(ev.pointerId); } catch (e) {}
    if (state.dragMoved || !state.result) return;
    var p = canvasPointer(ev);
    var cut = SR.findRegionAt(state.result.cuts, p.time);
    if (cut) {
      state.overrides.push({ start: cut.start, end: cut.end });
      recompute();
      setStatus("Kept pause " + SR.formatTime(cut.start) + " – " + SR.formatTime(cut.end) + ". Click Reset manual keeps to undo.");
      return;
    }
    var before = state.overrides.length;
    state.overrides = state.overrides.filter(function (o) {
      return !(p.time >= o.start && p.time < o.end);
    });
    if (state.overrides.length !== before) {
      recompute();
      setStatus("Removed a manual keep. That pause can be cut again.");
    }
  }

  function onKey(ev) {
    var tag = (ev.target && ev.target.tagName) || "";
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (!state.analysis) return;
    if (ev.code === "Space") {
      ev.preventDefault();
      togglePlay();
    } else if (ev.key === "s" || ev.key === "S") {
      ev.preventDefault();
      state.skipCut = !state.skipCut;
      els.skipCutToggle.checked = state.skipCut;
      setStatus(state.skipCut ? "Skip-cut preview on." : "Skip-cut preview off.");
    } else if (ev.key === "ArrowLeft") {
      ev.preventDefault();
      seekTo(currentTime() - (ev.shiftKey ? 0.1 : 1));
    } else if (ev.key === "ArrowRight") {
      ev.preventDefault();
      seekTo(currentTime() + (ev.shiftKey ? 0.1 : 1));
    }
  }

  function wire() {
    cacheEls();
    updateSliderLabels();

    els.browseBtn.addEventListener("click", function (ev) {
      ev.stopPropagation();
      els.fileInput.click();
    });
    els.dropZone.addEventListener("click", function () { els.fileInput.click(); });
    els.dropZone.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        els.fileInput.click();
      }
    });
    els.fileInput.addEventListener("change", function () {
      handleFile(els.fileInput.files && els.fileInput.files[0]);
    });

    ["dragenter", "dragover"].forEach(function (name) {
      els.dropZone.addEventListener(name, function (ev) {
        ev.preventDefault();
        els.dropZone.classList.add("dragover");
      });
      document.body.addEventListener(name, function (ev) { ev.preventDefault(); });
    });
    ["dragleave", "drop"].forEach(function (name) {
      els.dropZone.addEventListener(name, function (ev) {
        ev.preventDefault();
        els.dropZone.classList.remove("dragover");
      });
    });
    els.dropZone.addEventListener("drop", function (ev) {
      var file = ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0];
      handleFile(file);
    });
    document.body.addEventListener("drop", function (ev) {
      ev.preventDefault();
      if (!els.workspace.hidden) {
        var file = ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0];
        handleFile(file);
      }
    });

    els.sampleBtn.addEventListener("click", loadSample);
    els.resetFileBtn.addEventListener("click", resetToDrop);
    els.playBtn.addEventListener("click", togglePlay);
    els.skipCutToggle.addEventListener("change", function () {
      state.skipCut = !!els.skipCutToggle.checked;
    });

    ["threshold", "minSilence", "prePad", "postPad", "minGap", "fps"].forEach(function (id) {
      els[id].addEventListener("input", function () {
        updateSliderLabels();
        recompute();
      });
    });

    document.querySelectorAll(".preset").forEach(function (btn) {
      btn.addEventListener("click", function () {
        applyPreset(btn.getAttribute("data-preset"));
      });
    });

    els.resetOverridesBtn.addEventListener("click", function () {
      state.overrides = [];
      recompute();
      setStatus("Manual keeps cleared.");
    });

    els.wave.addEventListener("pointerdown", onWavePointerDown);
    els.wave.addEventListener("pointermove", onWavePointerMove);
    els.wave.addEventListener("pointerup", onWavePointerUp);
    els.wave.addEventListener("pointercancel", onWavePointerUp);

    global.addEventListener("resize", function () {
      if (!els.workspace.hidden) resizeCanvas();
    });
    global.addEventListener("keydown", onKey);

    els.copyErrorCmd.addEventListener("click", function () {
      SR.copyText(els.errorCmd.textContent).then(function () {
        setStatus("Copied FFmpeg extract command.");
      });
    });

    els.exportXmlBtn.addEventListener("click", function () {
      if (!requireResult()) return;
      SR.downloadText(baseName() + "_premiere_resolve.xml", SR.buildXmeml(state.result, exportMeta()), "application/xml");
      setStatus("Downloaded Premiere Pro / DaVinci Resolve XML.");
    });
    els.exportFcpxmlBtn.addEventListener("click", function () {
      if (!requireResult()) return;
      SR.downloadText(baseName() + ".fcpxml", SR.buildFcpxml(state.result, exportMeta()), "application/xml");
      setStatus("Downloaded Final Cut Pro / DaVinci Resolve FCPXML.");
    });
    els.copyFfmpegBtn.addEventListener("click", function () {
      if (!requireResult()) return;
      var cmd = SR.buildFfmpegCommand(state.result, exportMeta());
      SR.copyText(cmd).then(function () {
        setStatus(cmd.length > 7000
          ? "Copied FFmpeg command. If the shell rejects it as too long, use Download FFmpeg Scripts."
          : "Copied FFmpeg cut+concat command.");
      }).catch(function () {
        setStatus("Could not copy. Use Download FFmpeg Scripts instead.");
      });
    });
    els.downloadFfmpegBtn.addEventListener("click", function () {
      if (!requireResult()) return;
      var meta = exportMeta();
      SR.downloadText("cuts_filter.txt", SR.buildFfmpegFilter(state.result, meta), "text/plain");
      setTimeout(function () {
        SR.downloadText("cut_silence.sh", SR.buildFfmpegSh(state.result, meta), "text/x-shellscript");
      }, 250);
      setTimeout(function () {
        SR.downloadText("cut_silence.bat", SR.buildFfmpegBat(state.result, meta), "text/plain");
      }, 500);
      setStatus("Downloaded cuts_filter.txt, cut_silence.sh, and cut_silence.bat.");
    });
    els.exportJsonBtn.addEventListener("click", function () {
      if (!requireResult()) return;
      SR.downloadText(baseName() + "_cuts.json", SR.buildJson(state.result, exportMeta()), "application/json");
      setStatus("Downloaded JSON cut list.");
    });
    els.exportCsvBtn.addEventListener("click", function () {
      if (!requireResult()) return;
      SR.downloadText(baseName() + "_cuts.csv", SR.buildCsv(state.result, exportMeta()), "text/csv");
      setStatus("Downloaded CSV segment dump.");
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", wire);
  } else {
    wire();
  }
})(window);
