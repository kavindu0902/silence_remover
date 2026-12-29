/* Silence Remover — timeline / FFmpeg / JSON / CSV exporters */
(function (global) {
  "use strict";

  var SR = global.SR || {};
  global.SR = SR;

  SR.escapeXml = function (value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;");
  };

  SR.encodePathUrl = function (rawPath) {
    var path = String(rawPath || "").replace(/\\/g, "/");
    path = path.replace(/^file:\/\//i, "");
    if (/^localhost\//i.test(path)) path = path.replace(/^localhost/i, "");
    if (/^[A-Za-z]:\//.test(path)) path = "/" + path;
    if (path.charAt(0) !== "/") path = "/" + path;
    var encoded = encodeURI(path)
      .replace(/&/g, "%26")
      .replace(/#/g, "%23")
      .replace(/\?/g, "%3F");
    return "file://localhost" + encoded;
  };

  SR.joinMediaPath = function (folder, filename) {
    var name = String(filename || "media").replace(/\\/g, "/");
    var dir = String(folder || "").trim().replace(/\\/g, "/");
    if (!dir) return name;
    if (/\/$/.test(dir)) return dir + name.replace(/^.*\//, "");
    return dir + "/" + name.replace(/^.*\//, "");
  };

  SR.quoteShell = function (value, flavor) {
    var s = String(value == null ? "" : value);
    if (flavor === "bat") {
      return '"' + s.replace(/"/g, '""') + '"';
    }
    if (flavor === "sh") {
      return "'" + s.replace(/'/g, "'\\''") + "'";
    }
    return '"' + s.replace(/"/g, '\\"') + '"';
  };

  SR.pad2 = function (n) {
    n = Math.floor(Math.abs(n));
    return (n < 10 ? "0" : "") + n;
  };

  SR.framesToTimecode = function (frames, info) {
    frames = Math.max(0, Math.round(frames || 0));
    var tb = info.timebase || 30;
    var sep = info.dropFrame ? ";" : ":";
    if (info.dropFrame && tb === 30) {
      var drop = 2;
      var framesPerMin = tb * 60 - drop;
      var framesPer10Min = tb * 60 * 10 - drop * 9;
      var d = Math.floor(frames / framesPer10Min);
      var m = frames % framesPer10Min;
      if (m > drop) {
        frames += drop * 9 * d + drop * Math.floor((m - drop) / framesPerMin);
      } else {
        frames += drop * 9 * d;
      }
    }
    var ff = frames % tb;
    var ss = Math.floor(frames / tb) % 60;
    var mm = Math.floor(frames / (tb * 60)) % 60;
    var hh = Math.floor(frames / (tb * 3600));
    return SR.pad2(hh) + ":" + SR.pad2(mm) + ":" + SR.pad2(ss) + sep + SR.pad2(ff);
  };

  SR.rationalTime = function (frames, info) {
    frames = Math.round(frames || 0);
    if (info.ntsc && info.timebase === 30) return (frames * 1001) + "/30000s";
    if (info.ntsc && info.timebase === 24) return (frames * 1001) + "/24000s";
    return frames + "/" + info.timebase + "s";
  };

  SR.exportableKept = function (kept) {
    var out = [];
    var i, k;
    for (i = 0; i < (kept || []).length; i++) {
      k = kept[i];
      if (k && k.endFrame > k.startFrame) out.push(k);
    }
    return out;
  };

  SR.sequenceDurationFrames = function (kept) {
    var clips = SR.exportableKept(kept);
    var sum = 0;
    var i;
    for (i = 0; i < clips.length; i++) sum += clips[i].endFrame - clips[i].startFrame;
    return sum;
  };

  SR.buildSegmentDump = function (result, duration) {
    var rows = [];
    var kept = result.kept || [];
    var cuts = result.cuts || [];
    var items = [];
    var i;
    for (i = 0; i < kept.length; i++) {
      items.push({
        start: kept[i].start,
        end: kept[i].end,
        keep: true,
        startFrame: kept[i].startFrame,
        endFrame: kept[i].endFrame
      });
    }
    for (i = 0; i < cuts.length; i++) {
      items.push({
        start: cuts[i].start,
        end: cuts[i].end,
        keep: false,
        startFrame: cuts[i].startFrame,
        endFrame: cuts[i].endFrame
      });
    }
    items.sort(function (a, b) { return a.start - b.start || a.end - b.end; });
    for (i = 0; i < items.length; i++) rows.push(items[i]);
    if (!rows.length && duration > 0) {
      rows.push({ start: 0, end: duration, keep: false });
    }
    return rows;
  };

  SR.buildJson = function (result, meta) {
    meta = meta || {};
    var dump = SR.buildSegmentDump(result, meta.duration || 0);
    var simple = dump.map(function (row) {
      return { start: row.start, end: row.end, keep: !!row.keep };
    });
    return JSON.stringify(simple, null, 2);
  };

  SR.buildCsv = function (result, meta) {
    meta = meta || {};
    var dump = SR.buildSegmentDump(result, meta.duration || 0);
    var lines = ["start,end,duration,keep,startFrame,endFrame"];
    var i, r, dur;
    for (i = 0; i < dump.length; i++) {
      r = dump[i];
      dur = Math.max(0, r.end - r.start);
      lines.push(
        [
          Number(r.start).toFixed(6),
          Number(r.end).toFixed(6),
          dur.toFixed(6),
          r.keep ? "1" : "0",
          r.startFrame == null ? "" : r.startFrame,
          r.endFrame == null ? "" : r.endFrame
        ].join(",")
      );
    }
    return lines.join("\n") + "\n";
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

  function rateXml(info, indent) {
    indent = indent || "      ";
    return (
      indent + "<rate>\n" +
      indent + "  <timebase>" + info.timebase + "</timebase>\n" +
      indent + "  <ntsc>" + (info.ntsc ? "TRUE" : "FALSE") + "</ntsc>\n" +
      indent + "</rate>\n"
    );
  }

  SR.buildXmeml = function (result, meta) {
    meta = meta || {};
    var info = SR.fpsInfo(meta.fpsKey || "30");
    var kept = SR.exportableKept(result.kept);
    var filename = meta.filename || "media.mp4";
    var mediaPath = SR.joinMediaPath(meta.mediaFolder, filename);
    var pathurl = SR.encodePathUrl(mediaPath);
    var isVideo = !!meta.isVideo;
    var fileFrames = meta.duration > 0 ? Math.max(1, Math.round(meta.duration * info.fps)) : 0;
    var seqFrames = SR.sequenceDurationFrames(kept);
    var display = info.dropFrame ? "DF" : "NDF";
    var xml = [];
    var i, clip, rec;

    xml.push('<?xml version="1.0" encoding="UTF-8"?>');
    xml.push("<!DOCTYPE xmeml>");
    xml.push('<xmeml version="5">');
    xml.push("  <sequence>");
    xml.push("    <name>" + SR.escapeXml(meta.sequenceName || filename + " — jump cuts") + "</name>");
    xml.push("    <duration>" + seqFrames + "</duration>");
    xml.push(rateXml(info, "    ").replace(/\n$/, ""));
    xml.push("    <timecode>");
    xml.push(rateXml(info, "      ").replace(/\n$/, ""));
    xml.push("      <string>" + SR.framesToTimecode(0, info) + "</string>");
    xml.push("      <frame>0</frame>");
    xml.push("      <displayformat>" + display + "</displayformat>");
    xml.push("    </timecode>");
    xml.push("    <media>");

    function fileXml(full) {
      if (!full) return '              <file id="file-1"/>';
      var lines = [];
      lines.push('              <file id="file-1">');
      lines.push("                <name>" + SR.escapeXml(filename) + "</name>");
      lines.push("                <pathurl>" + SR.escapeXml(pathurl) + "</pathurl>");
      lines.push(rateXml(info, "                ").replace(/\n$/, ""));
      lines.push("                <duration>" + fileFrames + "</duration>");
      lines.push("                <media>");
      if (isVideo) {
        lines.push("                  <video>");
        lines.push("                    <samplecharacteristics>");
        lines.push(rateXml(info, "                      ").replace(/\n$/, ""));
        lines.push("                      <width>1920</width>");
        lines.push("                      <height>1080</height>");
        lines.push("                    </samplecharacteristics>");
        lines.push("                  </video>");
      }
      lines.push("                  <audio>");
      lines.push("                    <samplecharacteristics>");
      lines.push("                      <depth>16</depth>");
      lines.push("                      <samplerate>48000</samplerate>");
      lines.push("                    </samplecharacteristics>");
      lines.push("                    <channelcount>2</channelcount>");
      lines.push("                  </audio>");
      lines.push("                </media>");
      lines.push("              </file>");
      return lines.join("\n");
    }

    function clipXml(kind, index, clip, recStart, includeFile) {
      var id = kind + "-" + (index + 1);
      var name = SR.escapeXml(filename + " [" + (index + 1) + "]");
      var durFrames = clip.endFrame - clip.startFrame;
      var lines = [];
      lines.push('            <clipitem id="' + id + '">');
      lines.push("              <name>" + name + "</name>");
      lines.push("              <duration>" + fileFrames + "</duration>");
      lines.push(rateXml(info, "              ").replace(/\n$/, ""));
      lines.push("              <start>" + recStart + "</start>");
      lines.push("              <end>" + (recStart + durFrames) + "</end>");
      lines.push("              <in>" + clip.startFrame + "</in>");
      lines.push("              <out>" + clip.endFrame + "</out>");
      lines.push(fileXml(includeFile));
      if (kind === "audio") {
        lines.push("              <sourcetrack>");
        lines.push("                <mediatype>audio</mediatype>");
        lines.push("                <trackindex>1</trackindex>");
        lines.push("              </sourcetrack>");
      }
      if (isVideo) {
        lines.push("              <link>");
        lines.push("                <linkclipref>video-" + (index + 1) + "</linkclipref>");
        lines.push("                <mediatype>video</mediatype>");
        lines.push("                <trackindex>1</trackindex>");
        lines.push("                <clipindex>" + (index + 1) + "</clipindex>");
        lines.push("              </link>");
        lines.push("              <link>");
        lines.push("                <linkclipref>audio-" + (index + 1) + "</linkclipref>");
        lines.push("                <mediatype>audio</mediatype>");
        lines.push("                <trackindex>1</trackindex>");
        lines.push("                <clipindex>" + (index + 1) + "</clipindex>");
        lines.push("              </link>");
      }
      lines.push("            </clipitem>");
      return lines.join("\n");
    }

    if (isVideo) {
      xml.push("      <video>");
      xml.push("        <format>");
      xml.push("          <samplecharacteristics>");
      xml.push(rateXml(info, "            ").replace(/\n$/, ""));
      xml.push("            <width>1920</width>");
      xml.push("            <height>1080</height>");
      xml.push("          </samplecharacteristics>");
      xml.push("        </format>");
      xml.push("        <track>");
      rec = 0;
      for (i = 0; i < kept.length; i++) {
        clip = kept[i];
        xml.push(clipXml("video", i, clip, rec, i === 0));
        rec += clip.endFrame - clip.startFrame;
      }
      xml.push("        </track>");
      xml.push("      </video>");
    }

    xml.push("      <audio>");
    xml.push("        <track>");
    rec = 0;
    for (i = 0; i < kept.length; i++) {
      clip = kept[i];
      xml.push(clipXml("audio", i, clip, rec, !isVideo && i === 0));
      rec += clip.endFrame - clip.startFrame;
    }
    xml.push("        </track>");
    xml.push("      </audio>");
    xml.push("    </media>");
    xml.push("  </sequence>");
    xml.push("</xmeml>");
    return xml.join("\n") + "\n";
  };

  SR.buildFcpxml = function (result, meta) {
    meta = meta || {};
    var info = SR.fpsInfo(meta.fpsKey || "30");
    var kept = SR.exportableKept(result.kept);
    var filename = meta.filename || "media.mp4";
    var mediaPath = SR.joinMediaPath(meta.mediaFolder, filename);
    var src = SR.encodePathUrl(mediaPath).replace("file://localhost", "file://");
    var isVideo = !!meta.isVideo;
    var fileFrames = meta.duration > 0 ? Math.max(1, Math.round(meta.duration * info.fps)) : 0;
    var seqFrames = SR.sequenceDurationFrames(kept);
    var formatName = "FFVideoFormat" + (isVideo ? "1080p" : "Rate") + String(info.key).replace(".", "");
    var xml = [];
    var i, clip, offset, dur;

    xml.push('<?xml version="1.0" encoding="UTF-8"?>');
    xml.push("<!DOCTYPE fcpxml>");
    xml.push('<fcpxml version="1.9">');
    xml.push("  <resources>");
    xml.push(
      '    <format id="r1" name="' + SR.escapeXml(formatName) +
      '" frameDuration="' + info.frameDuration +
      '" width="' + (isVideo ? "1920" : "0") +
      '" height="' + (isVideo ? "1080" : "0") + '"/>'
    );
    xml.push(
      '    <asset id="r2" name="' + SR.escapeXml(filename) +
      '" src="' + SR.escapeXml(src) +
      '" start="0s" duration="' + SR.rationalTime(fileFrames, info) +
      '" hasVideo="' + (isVideo ? "1" : "0") +
      '" hasAudio="1" format="r1"/>'
    );
    xml.push("  </resources>");
    xml.push("  <library>");
    xml.push('    <event name="Silence Remover">');
    xml.push('      <project name="' + SR.escapeXml(meta.sequenceName || filename + " jump cuts") + '">');
    xml.push(
      '        <sequence format="r1" duration="' + SR.rationalTime(seqFrames, info) +
      '" tcStart="0s" tcFormat="' + (info.dropFrame ? "DF" : "NDF") + '">'
    );
    xml.push("          <spine>");
    offset = 0;
    for (i = 0; i < kept.length; i++) {
      clip = kept[i];
      dur = clip.endFrame - clip.startFrame;
      xml.push(
        '            <asset-clip ref="r2" name="' + SR.escapeXml(filename + " [" + (i + 1) + "]") +
        '" offset="' + SR.rationalTime(offset, info) +
        '" start="' + SR.rationalTime(clip.startFrame, info) +
        '" duration="' + SR.rationalTime(dur, info) +
        '" tcFormat="' + (info.dropFrame ? "DF" : "NDF") + '"/>'
      );
      offset += dur;
    }
    xml.push("          </spine>");
    xml.push("        </sequence>");
    xml.push("      </project>");
    xml.push("    </event>");
    xml.push("  </library>");
    xml.push("</fcpxml>");
    return xml.join("\n") + "\n";
  };

  SR.buildFfmpegFilter = function (result, meta) {
    meta = meta || {};
    var kept = SR.exportableKept(result.kept);
    var isVideo = !!meta.isVideo;
    var parts = [];
    var concatIns = [];
    var i, k, vs, as;
    if (!kept.length) {
      return isVideo
        ? "[0:v]trim=start=0:end=0,setpts=PTS-STARTPTS[v];[0:a]atrim=start=0:end=0,asetpts=PTS-STARTPTS[a]"
        : "[0:a]atrim=start=0:end=0,asetpts=PTS-STARTPTS[a]";
    }
    for (i = 0; i < kept.length; i++) {
      k = kept[i];
      vs = k.start.toFixed(6);
      as = k.end.toFixed(6);
      if (isVideo) {
        parts.push("[0:v]trim=start=" + vs + ":end=" + as + ",setpts=PTS-STARTPTS[v" + i + "]");
        parts.push("[0:a]atrim=start=" + vs + ":end=" + as + ",asetpts=PTS-STARTPTS[a" + i + "]");
        concatIns.push("[v" + i + "][a" + i + "]");
      } else {
        parts.push("[0:a]atrim=start=" + vs + ":end=" + as + ",asetpts=PTS-STARTPTS[a" + i + "]");
        concatIns.push("[a" + i + "]");
      }
    }
    if (isVideo) {
      parts.push(concatIns.join("") + "concat=n=" + kept.length + ":v=1:a=1[v][a]");
    } else {
      parts.push(concatIns.join("") + "concat=n=" + kept.length + ":v=0:a=1[a]");
    }
    return parts.join(";\n");
  };

  SR.buildFfmpegCommand = function (result, meta) {
    meta = meta || {};
    var input = SR.joinMediaPath(meta.mediaFolder, meta.filename || "input.mp4");
    var output = meta.outputName || ((meta.filename || "output").replace(/\.[^.]+$/, "") + "_cut.mp4");
    if (!meta.isVideo) {
      output = meta.outputName || ((meta.filename || "output").replace(/\.[^.]+$/, "") + "_cut.wav");
    }
    var filter = SR.buildFfmpegFilter(result, meta).replace(/\n/g, "");
    var cmd = "ffmpeg -y -i " + SR.quoteShell(input) + " -filter_complex " + SR.quoteShell(filter);
    if (meta.isVideo) cmd += ' -map "[v]" -map "[a]"';
    else cmd += ' -map "[a]"';
    cmd += " " + SR.quoteShell(output);
    return cmd;
  };

  SR.buildFfmpegScriptCommand = function (result, meta, flavor) {
    meta = meta || {};
    var input = SR.joinMediaPath(meta.mediaFolder, meta.filename || "input.mp4");
    var output = meta.isVideo
      ? ((meta.filename || "output").replace(/\.[^.]+$/, "") + "_cut.mp4")
      : ((meta.filename || "output").replace(/\.[^.]+$/, "") + "_cut.wav");
    var q = function (v) { return SR.quoteShell(v, flavor); };
    var cmd = "ffmpeg -y -i " + q(input) + " -filter_complex_script " + q("cuts_filter.txt");
    if (meta.isVideo) cmd += ' -map "[v]" -map "[a]"';
    else cmd += ' -map "[a]"';
    cmd += " " + q(output);
    return cmd;
  };

  SR.buildFfmpegSh = function (result, meta) {
    return "#!/bin/sh\nset -e\n" + SR.buildFfmpegScriptCommand(result, meta, "sh") + "\n";
  };

  SR.buildFfmpegBat = function (result, meta) {
    return "@echo off\n" + SR.buildFfmpegScriptCommand(result, meta, "bat") + "\n";
  };

  SR.downloadText = function (filename, text, mime) {
    var blob = new Blob([text], { type: mime || "text/plain;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
  };

  SR.copyText = function (text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text);
    }
    return new Promise(function (resolve, reject) {
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand("copy");
        resolve();
      } catch (err) {
        reject(err);
      }
      document.body.removeChild(ta);
    });
  };
})(window);
