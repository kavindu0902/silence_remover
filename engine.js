/* Silence Remover — detection engine (classic script, window.SR) */
(function (global) {
  "use strict";

  var SR = global.SR || {};
  global.SR = SR;

  SR.HOP_SEC = 0.01;
  SR.DB_FLOOR = -120;
  SR.ALLOWED_EXT = ["mp3", "wav", "m4a", "mp4", "webm", "mov"];

  SR.DEFAULTS = {
    thresholdDb: -35,
    minSilence: 0.4,
    prePad: 0.1,
    postPad: 0.1,
    minGap: 0.12,
    fpsKey: "30"
  };

  SR.PRESETS = {
    shorts: { thresholdDb: -32, minSilence: 0.2, prePad: 0.06, postPad: 0.06, minGap: 0.08 },
    youtube: { thresholdDb: -35, minSilence: 0.4, prePad: 0.1, postPad: 0.1, minGap: 0.12 },
    podcast: { thresholdDb: -40, minSilence: 0.7, prePad: 0.15, postPad: 0.15, minGap: 0.25 }
  };

  SR.FPS = {
    "23.976": { key: "23.976", fps: 24000 / 1001, timebase: 24, ntsc: true, dropFrame: false, frameDuration: "1001/24000s" },
    "24": { key: "24", fps: 24, timebase: 24, ntsc: false, dropFrame: false, frameDuration: "1/24s" },
    "25": { key: "25", fps: 25, timebase: 25, ntsc: false, dropFrame: false, frameDuration: "1/25s" },
    "29.97": { key: "29.97", fps: 30000 / 1001, timebase: 30, ntsc: true, dropFrame: true, frameDuration: "1001/30000s" },
    "30": { key: "30", fps: 30, timebase: 30, ntsc: false, dropFrame: false, frameDuration: "1/30s" },
    "50": { key: "50", fps: 50, timebase: 50, ntsc: false, dropFrame: false, frameDuration: "1/50s" },
    "60": { key: "60", fps: 60, timebase: 60, ntsc: false, dropFrame: false, frameDuration: "1/60s" }
  };

  SR.clamp = function (v, lo, hi) {
    if (!isFinite(v)) return lo;
    if (v < lo) return lo;
    if (v > hi) return hi;
    return v;
  };

  SR.fpsInfo = function (key) {
    return SR.FPS[String(key)] || SR.FPS["30"];
  };

  SR.fileExt = function (name) {
    var m = String(name || "").toLowerCase().match(/\.([a-z0-9]+)$/);
    return m ? m[1] : "";
  };

  SR.isAllowedFile = function (file) {
    if (!file) return false;
    var ext = SR.fileExt(file.name);
    if (SR.ALLOWED_EXT.indexOf(ext) !== -1) return true;
    var t = String(file.type || "").toLowerCase();
    return (
      t === "audio/mpeg" ||
      t === "audio/wav" ||
      t === "audio/x-wav" ||
      t === "audio/mp4" ||
      t === "audio/x-m4a" ||
      t === "video/mp4" ||
      t === "video/webm" ||
      t === "video/quicktime"
    );
  };

  SR.isVideoFile = function (file) {
    if (!file) return false;
    var ext = SR.fileExt(file.name);
    if (ext === "mp4" || ext === "webm" || ext === "mov") return true;
    return String(file.type || "").toLowerCase().indexOf("video/") === 0;
  };

  SR.rangesOverlap = function (a, b) {
    return a.start < b.end && b.start < a.end;
  };

  SR.overlapAmount = function (a, b) {
    return Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));
  };

  SR.mixToMono = function (audioBuffer) {
    var len = audioBuffer.length;
    var ch = audioBuffer.numberOfChannels;
    var mono = new Float32Array(len);
    var c, i, data;
    if (ch === 1) {
      mono.set(audioBuffer.getChannelData(0));
      return mono;
    }
    for (c = 0; c < ch; c++) {
      data = audioBuffer.getChannelData(c);
      for (i = 0; i < len; i++) mono[i] += data[i];
    }
    var inv = 1 / ch;
    for (i = 0; i < len; i++) mono[i] *= inv;
    return mono;
  };

  SR.computeAnalysis = function (audioBuffer, hopSec) {
    hopSec = hopSec || SR.HOP_SEC;
    var sampleRate = audioBuffer.sampleRate;
    var duration = audioBuffer.duration;
    var mono = SR.mixToMono(audioBuffer);
    var hopSamples = Math.max(1, Math.round(sampleRate * hopSec));
    var hopCount = Math.max(1, Math.ceil(mono.length / hopSamples));
    var rmsDb = new Float32Array(hopCount);
    var peakCache = new Float32Array(hopCount * 2);
    var i, j, start, end, sum, v, mn, mx, rms, db;

    for (i = 0; i < hopCount; i++) {
      start = i * hopSamples;
      end = Math.min(mono.length, start + hopSamples);
      sum = 0;
      mn = 0;
      mx = 0;
      if (end <= start) {
        rmsDb[i] = SR.DB_FLOOR;
        peakCache[i * 2] = 0;
        peakCache[i * 2 + 1] = 0;
        continue;
      }
      for (j = start; j < end; j++) {
        v = mono[j];
        sum += v * v;
        if (v < mn) mn = v;
        if (v > mx) mx = v;
      }
      rms = Math.sqrt(sum / (end - start));
      db = rms > 1e-12 ? 20 * Math.log10(rms) : SR.DB_FLOOR;
      if (!isFinite(db)) db = SR.DB_FLOOR;
      rmsDb[i] = db;
      peakCache[i * 2] = mn;
      peakCache[i * 2 + 1] = mx;
    }

    return {
      duration: duration,
      sampleRate: sampleRate,
      hopSec: hopSamples / sampleRate,
      rmsDb: rmsDb,
      peakCache: peakCache,
      hopCount: hopCount
    };
  };

  SR.analysisFromRms = function (rmsDb, hopSec, duration) {
    var n = rmsDb.length;
    var peakCache = new Float32Array(n * 2);
    var i, amp;
    for (i = 0; i < n; i++) {
      amp = rmsDb[i] > -60 ? 0.4 : 0.02;
      peakCache[i * 2] = -amp;
      peakCache[i * 2 + 1] = amp;
    }
    return {
      duration: duration,
      sampleRate: 48000,
      hopSec: hopSec,
      rmsDb: rmsDb,
      peakCache: peakCache,
      hopCount: n
    };
  };

  SR.resamplePeaks = function (analysis, bucketCount) {
    bucketCount = Math.max(1, bucketCount | 0);
    var peaks = new Float32Array(bucketCount * 2);
    var duration = analysis.duration || 0;
    var hopSec = analysis.hopSec || SR.HOP_SEC;
    var cache = analysis.peakCache;
    var hops = analysis.hopCount || 0;
    var i, t0, t1, h0, h1, h, mn, mx;

    if (!cache || hops === 0 || duration <= 0) {
      return { peaks: peaks, peakCount: bucketCount };
    }

    for (i = 0; i < bucketCount; i++) {
      t0 = (i / bucketCount) * duration;
      t1 = ((i + 1) / bucketCount) * duration;
      h0 = SR.clamp(Math.floor(t0 / hopSec), 0, hops - 1);
      h1 = SR.clamp(Math.ceil(t1 / hopSec), h0 + 1, hops);
      mn = 0;
      mx = 0;
      for (h = h0; h < h1; h++) {
        if (cache[h * 2] < mn) mn = cache[h * 2];
        if (cache[h * 2 + 1] > mx) mx = cache[h * 2 + 1];
      }
      peaks[i * 2] = mn;
      peaks[i * 2 + 1] = mx;
    }
    return { peaks: peaks, peakCount: bucketCount };
  };

  SR.groupSilentHops = function (rmsDb, hopSec, duration, thresholdDb) {
    var n = rmsDb.length;
    var regions = [];
    var i = 0;
    var j, start, end;
    while (i < n) {
      if (!(rmsDb[i] < thresholdDb)) {
        i++;
        continue;
      }
      j = i + 1;
      while (j < n && rmsDb[j] < thresholdDb) j++;
      start = i * hopSec;
      end = j >= n ? duration : Math.min(duration, j * hopSec);
      start = SR.clamp(start, 0, duration);
      end = SR.clamp(end, 0, duration);
      if (end > start) {
        regions.push({ start: start, end: end, duration: end - start, keep: false });
      }
      i = j;
    }
    return regions;
  };

  SR.padSilenceToCuts = function (silences, duration, hopSec, prePad, postPad) {
    var cuts = [];
    var i, s, start, end, leading, trailing;
    prePad = Math.max(0, prePad || 0);
    postPad = Math.max(0, postPad || 0);
    for (i = 0; i < silences.length; i++) {
      s = silences[i];
      leading = s.start <= hopSec * 0.51;
      trailing = s.end >= duration - hopSec * 0.51;
      start = leading ? 0 : s.start + postPad;
      end = trailing ? duration : s.end - prePad;
      start = SR.clamp(start, 0, duration);
      end = SR.clamp(end, 0, duration);
      if (end - start > 1e-6) {
        cuts.push({ start: start, end: end, duration: end - start, keep: false });
      }
    }
    return cuts;
  };

  SR.applyKeepOverrides = function (cuts, overrides) {
    if (!overrides || !overrides.length) return cuts.slice();
    var out = [];
    var i, j, cut, hit;
    for (i = 0; i < cuts.length; i++) {
      cut = cuts[i];
      hit = false;
      for (j = 0; j < overrides.length; j++) {
        if (SR.overlapAmount(cut, overrides[j]) > 1e-4) {
          hit = true;
          break;
        }
      }
      if (!hit) out.push(cut);
    }
    return out;
  };

  SR.invertCuts = function (cuts, duration) {
    var kept = [];
    var t = 0;
    var i, c, start, end;
    var sorted = cuts.slice().sort(function (a, b) { return a.start - b.start; });
    for (i = 0; i < sorted.length; i++) {
      c = sorted[i];
      start = SR.clamp(c.start, 0, duration);
      end = SR.clamp(c.end, 0, duration);
      if (start > t + 1e-9) {
        kept.push({ start: t, end: start, keep: true });
      }
      if (end > t) t = end;
    }
    if (t < duration - 1e-9) {
      kept.push({ start: t, end: duration, keep: true });
    }
    return kept;
  };

  SR.mergeKeptByGap = function (kept, minGap) {
    if (!kept.length) return [];
    minGap = Math.max(0, minGap || 0);
    var out = [{ start: kept[0].start, end: kept[0].end, keep: true }];
    var i, prev, cur, gap;
    for (i = 1; i < kept.length; i++) {
      prev = out[out.length - 1];
      cur = kept[i];
      gap = cur.start - prev.end;
      if (gap <= minGap + 1e-9) {
        prev.end = Math.max(prev.end, cur.end);
      } else {
        out.push({ start: cur.start, end: cur.end, keep: true });
      }
    }
    return out;
  };

  SR.frameAlignKept = function (kept, duration, fpsKey) {
    var info = SR.fpsInfo(fpsKey);
    var fps = info.fps;
    var fileFrames = duration > 0 ? Math.max(1, Math.round(duration * fps)) : 0;
    var out = [];
    var prevEnd = 0;
    var i, k, sf, ef;
    if (fileFrames <= 0) return out;
    for (i = 0; i < kept.length; i++) {
      k = kept[i];
      sf = Math.round(SR.clamp(k.start, 0, duration) * fps);
      ef = Math.round(SR.clamp(k.end, 0, duration) * fps);
      sf = SR.clamp(sf, 0, fileFrames);
      ef = SR.clamp(ef, 0, fileFrames);
      if (sf < prevEnd) sf = prevEnd;
      if (ef <= sf) continue;
      out.push({
        start: sf === 0 ? 0 : SR.clamp(sf / fps, 0, duration),
        end: ef === fileFrames ? duration : SR.clamp(ef / fps, 0, duration),
        startFrame: sf,
        endFrame: ef,
        keep: true
      });
      prevEnd = ef;
    }
    return out;
  };

  SR.assignCutFrames = function (cuts, fpsKey) {
    var info = SR.fpsInfo(fpsKey);
    var i, c;
    for (i = 0; i < cuts.length; i++) {
      c = cuts[i];
      c.startFrame = Math.round(c.start * info.fps);
      c.endFrame = Math.round(c.end * info.fps);
    }
    return cuts;
  };

  SR.cutsFromKept = function (kept, duration) {
    var cuts = [];
    var t = 0;
    var i, k;
    for (i = 0; i < kept.length; i++) {
      k = kept[i];
      if (k.start > t + 1e-9) {
        cuts.push({ start: t, end: k.start, duration: k.start - t, keep: false });
      }
      t = Math.max(t, SR.clamp(k.end, 0, duration));
    }
    if (duration > t + 1e-9) {
      cuts.push({ start: t, end: duration, duration: duration - t, keep: false });
    }
    return cuts;
  };

  SR.keptDuration = function (kept) {
    var sum = 0;
    var i;
    for (i = 0; i < kept.length; i++) sum += Math.max(0, kept[i].end - kept[i].start);
    return sum;
  };

  SR.detectSilence = function (analysis, options) {
    options = options || {};
    var duration = analysis && isFinite(analysis.duration) ? analysis.duration : 0;
    var hopSec = (analysis && analysis.hopSec) || SR.HOP_SEC;
    var rmsDb = (analysis && analysis.rmsDb) || new Float32Array(0);
    var thresholdDb = options.thresholdDb != null ? options.thresholdDb : SR.DEFAULTS.thresholdDb;
    var minSilence = options.minSilence != null ? options.minSilence : SR.DEFAULTS.minSilence;
    var prePad = options.prePad != null ? options.prePad : SR.DEFAULTS.prePad;
    var postPad = options.postPad != null ? options.postPad : SR.DEFAULTS.postPad;
    var minGap = options.minGap != null ? options.minGap : SR.DEFAULTS.minGap;
    var fpsKey = options.fpsKey || SR.DEFAULTS.fpsKey;
    var overrides = options.overrides || [];

    var emptyStats = {
      original: duration > 0 ? duration : 0,
      keptDuration: 0,
      cutDuration: duration > 0 ? duration : 0,
      cutPercent: duration > 0 ? 100 : 0,
      cutCount: 0,
      keptCount: 0
    };

    if (!(duration > 0) || !rmsDb.length) {
      return {
        silences: [],
        cuts: [],
        kept: [],
        stats: emptyStats,
        fps: SR.fpsInfo(fpsKey)
      };
    }

    var silences = SR.groupSilentHops(rmsDb, hopSec, duration, thresholdDb).filter(function (s) {
      return s.duration + 1e-9 >= minSilence;
    });

    var cuts = SR.padSilenceToCuts(silences, duration, hopSec, prePad, postPad);
    cuts = SR.applyKeepOverrides(cuts, overrides);

    var kept = SR.invertCuts(cuts, duration);
    kept = SR.mergeKeptByGap(kept, minGap);
    kept = SR.frameAlignKept(kept, duration, fpsKey);
    cuts = SR.cutsFromKept(kept, duration);
    SR.assignCutFrames(cuts, fpsKey);

    var keptDur = Math.min(duration, SR.keptDuration(kept));
    var cutDur = Math.max(0, duration - keptDur);
    var pct = duration > 0 ? (cutDur / duration) * 100 : 0;
    if (!isFinite(pct)) pct = 0;

    return {
      silences: silences,
      cuts: cuts,
      kept: kept,
      stats: {
        original: duration,
        keptDuration: keptDur,
        cutDuration: cutDur,
        cutPercent: pct,
        cutCount: cuts.length,
        keptCount: kept.length
      },
      fps: SR.fpsInfo(fpsKey)
    };
  };

  SR.findRegionAt = function (regions, time) {
    var i, r;
    for (i = 0; i < regions.length; i++) {
      r = regions[i];
      if (time >= r.start && time < r.end) return r;
    }
    if (regions.length && time >= regions[regions.length - 1].end - 1e-6) {
      return regions[regions.length - 1];
    }
    return null;
  };

  SR.nextSkipTime = function (cuts, time, duration) {
    var i, c;
    for (i = 0; i < cuts.length; i++) {
      c = cuts[i];
      if (time >= c.start - 0.001 && time < c.end - 0.001) {
        return Math.min(duration, c.end);
      }
    }
    return time;
  };

  SR.decodeAudioData = function (audioCtx, arrayBuffer) {
    return new Promise(function (resolve, reject) {
      var copy = arrayBuffer.slice(0);
      var ret = audioCtx.decodeAudioData(
        copy,
        function (buf) { resolve(buf); },
        function (err) { reject(err || new Error("decodeAudioData failed")); }
      );
      if (ret && typeof ret.then === "function") {
        ret.then(resolve, reject);
      }
    });
  };

  SR.encodeWav = function (audioBuffer) {
    var numCh = 1;
    var sampleRate = audioBuffer.sampleRate;
    var samples = audioBuffer.numberOfChannels === 1
      ? audioBuffer.getChannelData(0)
      : SR.mixToMono(audioBuffer);
    var len = samples.length;
    var bytes = 44 + len * 2;
    var ab = new ArrayBuffer(bytes);
    var view = new DataView(ab);
    var i, s, o;

    function writeStr(offset, str) {
      var k;
      for (k = 0; k < str.length; k++) view.setUint8(offset + k, str.charCodeAt(k));
    }

    writeStr(0, "RIFF");
    view.setUint32(4, 36 + len * 2, true);
    writeStr(8, "WAVE");
    writeStr(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, numCh, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, "data");
    view.setUint32(40, len * 2, true);

    o = 44;
    for (i = 0; i < len; i++) {
      s = Math.max(-1, Math.min(1, samples[i]));
      view.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      o += 2;
    }
    return new Blob([ab], { type: "audio/wav" });
  };

  SR.createSampleBuffer = function (audioCtx) {
    var sampleRate = audioCtx.sampleRate || 44100;
    var duration = 8.0;
    var length = Math.floor(sampleRate * duration);
    var buffer = audioCtx.createBuffer(1, length, sampleRate);
    var data = buffer.getChannelData(0);
    var i, t, env, tone, noise;

    function speech(t0, t1, freq, amp) {
      var a = Math.floor(t0 * sampleRate);
      var b = Math.min(length, Math.floor(t1 * sampleRate));
      var n, tt, fade, f;
      for (n = a; n < b; n++) {
        tt = n / sampleRate;
        fade = 1;
        if (tt - t0 < 0.02) fade = (tt - t0) / 0.02;
        if (t1 - tt < 0.03) fade = Math.min(fade, (t1 - tt) / 0.03);
        f = freq + 18 * Math.sin(2 * Math.PI * 3.2 * tt);
        tone = Math.sin(2 * Math.PI * f * tt);
        tone += 0.35 * Math.sin(2 * Math.PI * f * 2 * tt);
        noise = (Math.random() * 2 - 1) * 0.08;
        data[n] += (tone * 0.55 + noise) * amp * fade;
      }
    }

    function softTail(t0, t1, freq) {
      var a = Math.floor(t0 * sampleRate);
      var b = Math.min(length, Math.floor(t1 * sampleRate));
      var n, tt, fade;
      for (n = a; n < b; n++) {
        tt = n / sampleRate;
        fade = 1 - (tt - t0) / (t1 - t0);
        data[n] += Math.sin(2 * Math.PI * freq * tt) * 0.08 * fade;
      }
    }

    speech(0.05, 1.15, 180, 0.55);
    speech(2.05, 3.15, 210, 0.5);
    speech(3.42, 4.45, 195, 0.52);
    speech(5.85, 6.85, 175, 0.5);
    softTail(6.85, 6.96, 175);

    for (i = 0; i < length; i++) {
      t = data[i];
      if (t > 1) data[i] = 1;
      if (t < -1) data[i] = -1;
    }
    return buffer;
  };

  SR.createSampleWavBlob = function (audioCtx) {
    return SR.encodeWav(SR.createSampleBuffer(audioCtx));
  };

  SR.formatTime = function (sec) {
    if (!isFinite(sec) || sec < 0) sec = 0;
    var m = Math.floor(sec / 60);
    var s = sec - m * 60;
    var whole = Math.floor(s);
    var ms = Math.round((s - whole) * 100);
    if (ms === 100) {
      whole += 1;
      ms = 0;
    }
    if (whole === 60) {
      m += 1;
      whole = 0;
    }
    return m + ":" + (whole < 10 ? "0" : "") + whole + "." + (ms < 10 ? "0" : "") + ms;
  };

  SR.ffmpegExtractCommand = function (filename) {
    var name = filename || "input.mp4";
    var base = name.replace(/\.[^.]+$/, "") || "audio";
    return 'ffmpeg -i "' + name.replace(/"/g, '\\"') + '" -vn -acodec pcm_s16le "' + base + '.wav"';
  };
})(window);
