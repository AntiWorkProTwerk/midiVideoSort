// midiVideoSort.js - v8 Jitter processor for the midiVideoSort Max for Live device.
// Receives video matrices from jit.movie, captured MIDI notes from the companion
// MIDI Effect, and live audio level from plugin~. Outputs a pixel-sorted matrix.

autowatch = 1;
inlets = 1;
outlets = 2; // 0 = processed jit_matrix, 1 = status text

var outmatrix = null;
var matrixData = null;
var scratchData = null;
var lumaMap = null;
var edgeMap = null;
var motionMap = null;
var saliencyMap = null;
var prevLumaMap = null;
var matrixWidth = 0;
var matrixHeight = 0;
var sortBuffer = [];
var coordBuffer = [];
var anchorBuffer = [];
var prevLumaValid = false;
var lastAnchorCount = 0;
var lastSceneSalience = 0;

var LUMA_MAX = 65280;
var SORT_PACK_FACTOR = 4294967296;
var ANCHOR_PACK_FACTOR = 1048576;

var amount = 0.72;
var threshold = 0.48;
var lengthReach = 0.58;
var hueMix = 0.28;
var midiDecay = 0.35;
var effectMode = 0; // 0 sort, 1 edge, 2 depth, 3 blocks, 4 echo, 5 melt
var axisMode = 0; // 0 edge tangent, 1 edge side, 2 pitch blend
var keyMode = 5;  // 0 luma, 1 red, 2 green, 3 blue, 4 hue, 5 follow MIDI
var enabled = 1;

var activeNotes = {};
var releasedNotes = [];
var lastPitch = 60;
var lastVelocity = 96;
var lastDurationMs = 350;
var lastNoteAt = 0;
var audioLevel = 0;
var audioSmooth = 0;
var frameCount = 0;

function clamp(v, lo, hi) {
  v = Number(v);
  if (!isFinite(v)) v = lo;
  return Math.max(lo, Math.min(hi, v));
}

function nowMs() {
  try { return Date.now(); } catch (e) { return 0; }
}

function amount_pct(v) {
  amount = clamp(v, 0, 100) / 100;
}

function threshold_pct(v) {
  threshold = clamp(v, 0, 100) / 100;
}

function length_pct(v) {
  lengthReach = clamp(v, 0, 100) / 100;
}

function hue_pct(v) {
  hueMix = clamp(v, 0, 100) / 100;
}

function decay_pct(v) {
  midiDecay = clamp(v, 0, 100) / 100;
  if (midiDecay <= 0.001) clear_midi();
}

function effect_mode(v) {
  effectMode = Math.round(clamp(v, 0, 5));
}

function axis(v) {
  axisMode = Math.round(clamp(v, 0, 2));
}

function sort_key(v) {
  keyMode = Math.round(clamp(v, 0, 5));
}

function sort_enable(v) {
  enabled = v ? 1 : 0;
}

function audio_level(v) {
  audioLevel = clamp(Math.abs(Number(v)), 0, 1);
}

function clear_midi() {
  activeNotes = {};
  releasedNotes = [];
  audioSmooth = 0;
}

function midi_note(pitch, velocity) {
  pitch = Math.round(Number(pitch));
  if (!isFinite(pitch) || pitch < 0 || pitch > 127) {
    clear_midi();
    return;
  }
  velocity = Math.round(clamp(velocity, 0, 127));
  var now = nowMs();

  if (velocity > 0) {
    activeNotes[pitch] = { pitch: pitch, velocity: velocity, startedAt: now };
    removeReleasedPitch(pitch);
    lastPitch = pitch;
    lastVelocity = velocity;
    lastNoteAt = now;
    return;
  }

  if (activeNotes[pitch]) {
    lastDurationMs = Math.max(40, now - activeNotes[pitch].startedAt);
    if (noteDecayMs(lastDurationMs) > 1) {
      releasedNotes.push({
        pitch: pitch,
        velocity: activeNotes[pitch].velocity,
        durationMs: lastDurationMs,
        releasedAt: now
      });
      if (releasedNotes.length > 32) releasedNotes.shift();
    }
    delete activeNotes[pitch];
    lastNoteAt = now;
  }
}

function activeNoteList() {
  var out = [];
  for (var k in activeNotes) {
    if (activeNotes.hasOwnProperty(k)) out.push(activeNotes[k]);
  }
  return out;
}

function removeReleasedPitch(pitch) {
  for (var i = releasedNotes.length - 1; i >= 0; i--) {
    if (releasedNotes[i].pitch === pitch) releasedNotes.splice(i, 1);
  }
}

function noteDecayMs(durationMs) {
  if (midiDecay <= 0.001) return 0;
  return Math.min(4200, midiDecay * (80 + durationMs * 1.35));
}

function releaseEnv(note, now) {
  var tail = noteDecayMs(note.durationMs);
  if (tail <= 1) return 0;
  var t = clamp((now - note.releasedAt) / tail, 0, 1);
  var inv = 1 - t;
  return inv * inv;
}

function pruneReleasedNotes(now) {
  for (var i = releasedNotes.length - 1; i >= 0; i--) {
    if (releaseEnv(releasedNotes[i], now) <= 0.001) releasedNotes.splice(i, 1);
  }
}

function deriveMidi() {
  var notes = activeNoteList();
  var now = nowMs();
  var pitch = lastPitch;
  var velocity = lastVelocity;
  var heldMs = Math.max(lastDurationMs, now - lastNoteAt);
  var gate = 0;
  var releaseCount = 0;

  if (notes.length) {
    var wsum = 0;
    var psum = 0;
    var vsum = 0;
    var longest = 0;
    for (var i = 0; i < notes.length; i++) {
      var n = notes[i];
      var held = Math.max(0, now - n.startedAt);
      var w = Math.max(1, n.velocity) * Math.max(0.15, held / 500);
      wsum += w;
      psum += n.pitch * w;
      vsum += n.velocity;
      if (held > longest) longest = held;
    }
    pitch = psum / Math.max(1, wsum);
    velocity = vsum / notes.length;
    heldMs = longest;
    gate = 1;
  } else {
    pruneReleasedNotes(now);
    releaseCount = releasedNotes.length;

    if (releaseCount) {
      var rsum = 0;
      var rpsum = 0;
      var rvsum = 0;
      var rhsum = 0;
      var maxEnv = 0;
      for (var r = 0; r < releasedNotes.length; r++) {
        var rn = releasedNotes[r];
        var env = releaseEnv(rn, now);
        var rw = Math.max(1, rn.velocity) * env;
        rsum += rw;
        rpsum += rn.pitch * rw;
        rvsum += rn.velocity * env;
        rhsum += rn.durationMs * rw;
        if (env > maxEnv) maxEnv = env;
      }
      pitch = rpsum / Math.max(1, rsum);
      velocity = rvsum / Math.max(1, releaseCount);
      heldMs = rhsum / Math.max(1, rsum);
      gate = maxEnv;
    }
  }

  return {
    pitch: pitch,
    pitchNorm: clamp((pitch - 24) / 72, 0, 1),
    pitchHue: ((pitch % 12) / 12 + 1) % 1,
    velocity: clamp(velocity / 127, 0, 1),
    lengthNorm: clamp(heldMs / 1800, 0, 1),
    density: clamp((notes.length || releaseCount) / 6, 0, 1) * Math.max(gate, notes.length ? 1 : 0),
    activeCount: notes.length,
    releaseCount: releaseCount,
    gate: clamp(Math.max(gate, notes.length ? 1 : 0), 0, 1)
  };
}

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  var max = Math.max(r, g, b);
  var min = Math.min(r, g, b);
  var h = 0;
  var s = 0;
  var l = (max + min) / 2;
  if (max !== min) {
    var d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h /= 6;
  }
  return [h, s, l];
}

function hueToRgb(p, q, t) {
  if (t < 0) t += 1;
  if (t > 1) t -= 1;
  if (t < 1 / 6) return p + (q - p) * 6 * t;
  if (t < 1 / 2) return q;
  if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
  return p;
}

function hslToRgb(h, s, l) {
  var r, g, b;
  if (s === 0) {
    r = g = b = l;
  } else {
    var q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    var p = 2 * l - q;
    r = hueToRgb(p, q, h + 1 / 3);
    g = hueToRgb(p, q, h);
    b = hueToRgb(p, q, h - 1 / 3);
  }
  return [
    Math.round(clamp(r * 255, 0, 255)),
    Math.round(clamp(g * 255, 0, 255)),
    Math.round(clamp(b * 255, 0, 255))
  ];
}

function lerpHue(a, b, t) {
  var d = b - a;
  if (d > 0.5) d -= 1;
  if (d < -0.5) d += 1;
  return (a + d * t + 1) % 1;
}

function midiSortKey(midi) {
  var keys = [0, 1, 2, 3, 4];
  return keys[Math.abs(Math.round(midi.pitch)) % keys.length];
}

function ensureBuffers(width, height) {
  var size = width * height * 4;
  var pixels = width * height;
  if (!matrixData || matrixData.length !== size) {
    matrixData = new Uint8Array(size);
  }
  if (!scratchData || scratchData.length !== size) {
    scratchData = new Uint8Array(size);
  }
  if (!lumaMap || lumaMap.length !== pixels) {
    lumaMap = new Uint8Array(pixels);
    edgeMap = new Uint8Array(pixels);
    motionMap = new Uint8Array(pixels);
    saliencyMap = new Uint8Array(pixels);
    prevLumaMap = new Uint8Array(pixels);
    prevLumaValid = false;
  }
  if (!outmatrix || matrixWidth !== width || matrixHeight !== height) {
    outmatrix = new JitterMatrix(4, "char", width, height);
    matrixWidth = width;
    matrixHeight = height;
  }
}

function cellIndex(width, horizontal, line, pos) {
  return horizontal ? ((line * width + pos) << 2) : ((pos * width + line) << 2);
}

function lumaKeyAt(data, idx) {
  return data[idx + 1] * 54 + data[idx + 2] * 183 + data[idx + 3] * 19;
}

function percentileFromHist(hist, total, pct) {
  var target = Math.max(1, Math.round(total * pct));
  var acc = 0;
  for (var i = 0; i < hist.length; i++) {
    acc += hist[i];
    if (acc >= target) return i;
  }
  return hist.length - 1;
}

function computeFrameStats(data, width, height) {
  var hist = [];
  for (var i = 0; i < 64; i++) hist[i] = 0;

  var pixels = width * height;
  var sampleStep = pixels > 90000 ? 3 : pixels > 42000 ? 2 : 1;
  var total = 0;
  var sum = 0;

  for (var idx = 0; idx < data.length; idx += sampleStep * 4) {
    var lum = lumaKeyAt(data, idx);
    hist[Math.min(63, lum >> 10)]++;
    sum += lum;
    total++;
  }

  var loBin = percentileFromHist(hist, total, 0.06);
  var midBin = percentileFromHist(hist, total, 0.5);
  var hiBin = percentileFromHist(hist, total, 0.94);
  var low = Math.max(0, loBin * 1024);
  var high = Math.min(LUMA_MAX, (hiBin + 1) * 1024);
  var mean = total ? sum / total : LUMA_MAX * 0.5;

  if (high - low < 4096) {
    low = Math.max(0, mean - 8192);
    high = Math.min(LUMA_MAX, mean + 8192);
  }

  return {
    low: low,
    high: high,
    range: Math.max(2048, high - low),
    mid: Math.min(LUMA_MAX, (midBin + 0.5) * 1024),
    mean: mean
  };
}

function lumaNormAt(data, idx, stats) {
  return clamp((lumaKeyAt(data, idx) - stats.low) / stats.range, 0, 1);
}

function lumaNormByteAt(data, idx, stats) {
  return Math.round(lumaNormAt(data, idx, stats) * 255);
}

function xyIndex(width, x, y) {
  return ((y * width + x) << 2);
}

function edgeStrengthAt(data, width, height, x, y, stats) {
  if (x <= 0 || y <= 0 || x >= width - 1 || y >= height - 1) return 0;

  var tl = lumaNormByteAt(data, xyIndex(width, x - 1, y - 1), stats);
  var tc = lumaNormByteAt(data, xyIndex(width, x, y - 1), stats);
  var tr = lumaNormByteAt(data, xyIndex(width, x + 1, y - 1), stats);
  var ml = lumaNormByteAt(data, xyIndex(width, x - 1, y), stats);
  var mr = lumaNormByteAt(data, xyIndex(width, x + 1, y), stats);
  var bl = lumaNormByteAt(data, xyIndex(width, x - 1, y + 1), stats);
  var bc = lumaNormByteAt(data, xyIndex(width, x, y + 1), stats);
  var br = lumaNormByteAt(data, xyIndex(width, x + 1, y + 1), stats);

  var gx = -tl - 2 * ml - bl + tr + 2 * mr + br;
  var gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
  return clamp((Math.abs(gx) + Math.abs(gy)) / 1020, 0, 1);
}

function objectScoreAt(data, width, height, x, y, stats) {
  var idx = xyIndex(width, x, y);
  var l = lumaNormAt(data, idx, stats);
  var e = edgeStrengthAt(data, width, height, x, y, stats);
  var body = clamp((l - 0.14) / 0.72, 0, 1);
  var midtone = 1 - Math.abs(l - 0.5) * 1.45;
  return clamp(e * 1.45 + body * 0.38 + Math.max(0, midtone) * 0.18, 0, 1);
}

function pixIndex(width, x, y) {
  return y * width + x;
}

function lumaAtPix(width, height, x, y) {
  x = Math.max(0, Math.min(width - 1, x | 0));
  y = Math.max(0, Math.min(height - 1, y | 0));
  return lumaMap[pixIndex(width, x, y)];
}

function edgeMapAt(width, height, x, y) {
  x = Math.max(0, Math.min(width - 1, x | 0));
  y = Math.max(0, Math.min(height - 1, y | 0));
  return edgeMap[pixIndex(width, x, y)];
}

function sobelAt(width, height, x, y) {
  x = Math.max(1, Math.min(width - 2, x | 0));
  y = Math.max(1, Math.min(height - 2, y | 0));
  var row = y * width;
  var rowUp = row - width;
  var rowDown = row + width;
  var gx =
    -lumaMap[rowUp + x - 1] - 2 * lumaMap[row + x - 1] - lumaMap[rowDown + x - 1] +
     lumaMap[rowUp + x + 1] + 2 * lumaMap[row + x + 1] + lumaMap[rowDown + x + 1];
  var gy =
    -lumaMap[rowUp + x - 1] - 2 * lumaMap[rowUp + x] - lumaMap[rowUp + x + 1] +
     lumaMap[rowDown + x - 1] + 2 * lumaMap[rowDown + x] + lumaMap[rowDown + x + 1];
  return { gx: gx, gy: gy, mag: Math.min(255, (Math.abs(gx) + Math.abs(gy)) * 0.25) };
}

function computeSceneMaps(data, width, height, stats) {
  var pixels = width * height;
  var centerX = 0;
  var centerY = 0;
  var mass = 0;
  var salSum = 0;
  var maxSal = 1;
  var sampleCount = 0;

  for (var i = 0, idx = 0; i < pixels; i++, idx += 4) {
    lumaMap[i] = Math.round(lumaNormAt(data, idx, stats) * 255);
  }

  edgeMap.fill(0);
  motionMap.fill(0);
  saliencyMap.fill(0);

  for (var y = 1; y < height - 1; y += 2) {
    var row = y * width;
    var rowUp = row - width;
    var rowDown = row + width;
    var rowNearUp = Math.max(0, y - 2) * width;
    var rowNearDown = Math.min(height - 1, y + 2) * width;
    var rowFarUp = Math.max(0, y - 4) * width;
    var rowFarDown = Math.min(height - 1, y + 4) * width;

    for (var x = 1; x < width - 1; x += 2) {
      var pi = pixIndex(width, x, y);
      var l = lumaMap[pi];
      var left = pi - 1;
      var right = pi + 1;
      var gx =
        -lumaMap[rowUp + x - 1] - 2 * lumaMap[left] - lumaMap[rowDown + x - 1] +
         lumaMap[rowUp + x + 1] + 2 * lumaMap[right] + lumaMap[rowDown + x + 1];
      var gy =
        -lumaMap[rowUp + x - 1] - 2 * lumaMap[rowUp + x] - lumaMap[rowUp + x + 1] +
         lumaMap[rowDown + x - 1] + 2 * lumaMap[rowDown + x] + lumaMap[rowDown + x + 1];

      var edge = Math.min(255, Math.round((Math.abs(gx) + Math.abs(gy)) * 0.25));
      var motion = prevLumaValid ? Math.min(255, Math.abs(l - prevLumaMap[pi]) * 2) : 0;
      var xNearLeft = Math.max(0, x - 2);
      var xNearRight = Math.min(width - 1, x + 2);
      var xFarLeft = Math.max(0, x - 6);
      var xFarRight = Math.min(width - 1, x + 6);
      var near = (
        lumaMap[row + xNearLeft] +
        lumaMap[row + xNearRight] +
        lumaMap[rowNearUp + x] +
        lumaMap[rowNearDown + x]
      ) * 0.25;
      var far = (
        lumaMap[rowFarUp + xFarLeft] +
        lumaMap[rowFarUp + xFarRight] +
        lumaMap[rowFarDown + xFarLeft] +
        lumaMap[rowFarDown + xFarRight]
      ) * 0.25;
      var surround = Math.abs(near - far);
      var dataIdx = pi << 2;
      var mx = Math.max(data[dataIdx + 1], data[dataIdx + 2], data[dataIdx + 3]);
      var mn = Math.min(data[dataIdx + 1], data[dataIdx + 2], data[dataIdx + 3]);
      var saturation = mx - mn;
      var sal = Math.min(255, Math.round(edge * 0.48 + motion * 0.26 + surround * 0.2 + saturation * 0.06));

      edgeMap[pi] = edge;
      motionMap[pi] = motion;
      saliencyMap[pi] = sal;
      salSum += sal;
      sampleCount++;
      if (sal > maxSal) maxSal = sal;
      var w = sal * sal;
      mass += w;
      centerX += x * w;
      centerY += y * w;
    }
  }

  prevLumaMap.set(lumaMap);
  prevLumaValid = true;
  lastSceneSalience = salSum / Math.max(1, sampleCount);

  if (mass <= 1) {
    return { cx: width * 0.5, cy: height * 0.5, mean: lastSceneSalience, max: maxSal };
  }

  return {
    cx: centerX / mass,
    cy: centerY / mass,
    mean: lastSceneSalience,
    max: maxSal
  };
}

function sortOrientedSegment(data, width, height, cx, cy, dx, dy, halfLen, key, dir, stats) {
  coordBuffer.length = 0;
  sortBuffer.length = 0;

  var len = Math.max(2, halfLen | 0);
  var lastIdx = -1;
  for (var t = -len; t <= len; t++) {
    var x = Math.round(cx + dx * t);
    var y = Math.round(cy + dy * t);
    if (x < 0 || y < 0 || x >= width || y >= height) continue;

    var idx = xyIndex(width, x, y);
    if (idx === lastIdx) continue;
    lastIdx = idx;
    coordBuffer.push(idx);
    sortBuffer.push(pixelKeyAt(data, idx, key, stats) * SORT_PACK_FACTOR + packArgb(data, idx));
  }

  if (sortBuffer.length < 3) return 0;
  sortBuffer.sort(dir > 0 ? sortAsc : sortDesc);

  for (var i = 0; i < sortBuffer.length; i++) {
    writePacked(data, coordBuffer[i], sortBuffer[i] % SORT_PACK_FACTOR);
  }
  return 1;
}

function sortRaySegment(data, width, height, sx, sy, dx, dy, len, key, dir, stats) {
  coordBuffer.length = 0;
  sortBuffer.length = 0;

  var count = Math.max(3, len | 0);
  var lastIdx = -1;
  for (var t = 0; t <= count; t++) {
    var x = Math.round(sx + dx * t);
    var y = Math.round(sy + dy * t);
    if (x < 0 || y < 0 || x >= width || y >= height) break;

    var idx = xyIndex(width, x, y);
    if (idx === lastIdx) continue;
    lastIdx = idx;
    coordBuffer.push(idx);
    sortBuffer.push(pixelKeyAt(data, idx, key, stats) * SORT_PACK_FACTOR + packArgb(data, idx));
  }

  if (sortBuffer.length < 3) return 0;
  sortBuffer.sort(dir > 0 ? sortAsc : sortDesc);

  for (var i = 0; i < sortBuffer.length; i++) {
    writePacked(data, coordBuffer[i], sortBuffer[i] % SORT_PACK_FACTOR);
  }
  return 1;
}

function edgeSideScore(width, height, x, y, nx, ny, side) {
  var flatness = 0;
  var luma = 0;
  for (var d = 2; d <= 8; d += 2) {
    var sx = Math.round(x + nx * side * d);
    var sy = Math.round(y + ny * side * d);
    flatness += edgeMapAt(width, height, sx, sy);
    luma += lumaAtPix(width, height, sx, sy);
  }
  return flatness * 0.72 + Math.abs(luma / 4 - 128) * 0.08;
}

function edgeSideSort(data, width, height, midi, stats, energy) {
  anchorBuffer.length = 0;
  var gate = clamp(midi.gate, 0, 1);
  var key = keyMode === 5 ? midiSortKey(midi) : keyMode;
  var dir = Math.round(midi.pitch) % 2 ? -1 : 1;
  var pitchAngle = midi.pitchHue * Math.PI * 2;
  var pitchX = Math.cos(pitchAngle);
  var pitchY = Math.sin(pitchAngle);
  var thresholdScore = clamp(58 + threshold * 122 - midi.velocity * 30 - energy * 18, 28, 180);
  var maxAnchors = Math.max(4, Math.round((5 + amount * 24 + midi.velocity * 9 + midi.density * 8) * gate));
  var minDist = Math.max(5, Math.round(16 - amount * 6));
  var minDist2 = minDist * minDist;

  for (var y = 3; y < height - 3; y += 2) {
    for (var x = 3; x < width - 3; x += 2) {
      var pi = pixIndex(width, x, y);
      var edge = edgeMap[pi];
      if (edge < thresholdScore) continue;

      var g = sobelAt(width, height, x, y);
      if (g.mag < thresholdScore) continue;
      var gm = Math.max(0.001, Math.sqrt(g.gx * g.gx + g.gy * g.gy));
      var nx = g.gx / gm;
      var ny = g.gy / gm;
      var a = sobelAt(width, height, x + nx * 2, y + ny * 2).mag;
      var b = sobelAt(width, height, x - nx * 2, y - ny * 2).mag;
      if (g.mag < a || g.mag < b) continue;

      var localMotion = motionMap[pi] || 0;
      var localSal = saliencyMap[pi] || edge;
      var score = edge * 0.78 + localMotion * 0.12 + localSal * 0.1;
      anchorBuffer.push(Math.min(255, Math.round(score)) * ANCHOR_PACK_FACTOR + pi);
    }
  }

  anchorBuffer.sort(sortDesc);
  var accepted = [];
  var strokes = 0;
  var limit = Math.min(anchorBuffer.length, maxAnchors * 5);
  var baseLen = 5 + lengthReach * (18 + midi.lengthNorm * 34 + energy * 20);

  for (var i = 0; i < limit && accepted.length < maxAnchors; i++) {
    var packed = anchorBuffer[i];
    var pi = packed % ANCHOR_PACK_FACTOR;
    var x = pi % width;
    var y = (pi / width) | 0;
    var tooClose = false;
    for (var a = 0; a < accepted.length; a++) {
      var dxA = x - accepted[a].x;
      var dyA = y - accepted[a].y;
      if (dxA * dxA + dyA * dyA < minDist2) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;

    var g = sobelAt(width, height, x, y);
    var gm = Math.max(0.001, Math.sqrt(g.gx * g.gx + g.gy * g.gy));
    var nx = g.gx / gm;
    var ny = g.gy / gm;
    var tx = -ny;
    var ty = nx;
    var side = edgeSideScore(width, height, x, y, nx, ny, 1) <= edgeSideScore(width, height, x, y, nx, ny, -1) ? 1 : -1;
    if (((Math.round(midi.pitch) + i) % 7) === 0) side *= -1;

    if (axisMode === 1) {
      tx = nx * side;
      ty = ny * side;
    } else if (axisMode === 2) {
      tx = tx * 0.72 + pitchX * 0.28;
      ty = ty * 0.72 + pitchY * 0.28;
      var tm = Math.sqrt(tx * tx + ty * ty) || 1;
      tx /= tm;
      ty /= tm;
    }

    var strength = Math.floor(packed / ANCHOR_PACK_FACTOR) / 255;
    var len = Math.round(baseLen * (0.6 + strength * 0.75));
    var edgeOffset = 2 + Math.round(strength * 3);
    var band = Math.max(0, Math.round(amount * strength * 1.1));
    var sx = x + nx * side * edgeOffset;
    var sy = y + ny * side * edgeOffset;

    accepted.push({ x: x, y: y });

    if (axisMode === 1) {
      var bx = -ty;
      var by = tx;
      for (var off = -band; off <= band; off++) {
        strokes += sortRaySegment(data, width, height, sx + bx * off, sy + by * off, tx, ty, len, key, dir, stats);
      }
    } else {
      var bx2 = nx * side;
      var by2 = ny * side;
      for (var b = 0; b <= band; b++) {
        strokes += sortOrientedSegment(data, width, height, sx + bx2 * b, sy + by2 * b, tx, ty, len, key, dir, stats);
      }
    }
  }

  lastAnchorCount = accepted.length;
  return strokes;
}

function clampInt(v, lo, hi) {
  return Math.max(lo, Math.min(hi, Math.round(v)));
}

function classicEdgeIntervalSort(data, width, height, midi, stats, energy) {
  anchorBuffer.length = 0;
  var gate = clamp(midi.gate, 0, 1);
  var key = keyMode === 5 ? midiSortKey(midi) : keyMode;
  var dir = Math.round(midi.pitch) % 2 ? -1 : 1;
  var pitchAngle = midi.pitchHue * Math.PI * 2;
  var pitchX = Math.cos(pitchAngle);
  var pitchY = Math.sin(pitchAngle);
  var thresholdScore = clamp(46 + threshold * 122 - midi.velocity * 32 - energy * 18, 22, 170);
  var maxAnchors = Math.max(4, Math.round((4 + amount * 13 + midi.velocity * 6 + midi.density * 5) * gate));
  var minDist = Math.max(8, Math.round(22 - amount * 8));
  var minDist2 = minDist * minDist;
  var scale = Math.max(0.7, Math.min(width, height) / 135);
  var baseLen = (10 + lengthReach * (42 + midi.lengthNorm * 58 + energy * 28)) * scale;
  var scanStep = width * height > 24000 ? 4 : 2;

  for (var y = 3; y < height - 3; y += scanStep) {
    for (var x = 3; x < width - 3; x += scanStep) {
      var pi = pixIndex(width, x, y);
      var edge = edgeMap[pi];
      if (edge < thresholdScore) continue;

      var g = sobelAt(width, height, x, y);
      if (g.mag < thresholdScore) continue;
      var gm = Math.max(0.001, Math.sqrt(g.gx * g.gx + g.gy * g.gy));
      var nx = g.gx / gm;
      var ny = g.gy / gm;
      var ahead = sobelAt(width, height, x + nx * 2, y + ny * 2).mag;
      var behind = sobelAt(width, height, x - nx * 2, y - ny * 2).mag;
      if (g.mag < ahead || g.mag < behind) continue;

      var score = edge * 0.86 + (motionMap[pi] || 0) * 0.08 + (saliencyMap[pi] || edge) * 0.06;
      anchorBuffer.push(Math.min(255, Math.round(score)) * ANCHOR_PACK_FACTOR + pi);
    }
  }

  anchorBuffer.sort(sortDesc);
  var accepted = [];
  var limit = Math.min(anchorBuffer.length, maxAnchors * 6);
  var segments = 0;

  for (var i = 0; i < limit && accepted.length < maxAnchors; i++) {
    var packed = anchorBuffer[i];
    var pi = packed % ANCHOR_PACK_FACTOR;
    var x = pi % width;
    var y = (pi / width) | 0;
    var tooClose = false;
    for (var a = 0; a < accepted.length; a++) {
      var dxA = x - accepted[a].x;
      var dyA = y - accepted[a].y;
      if (dxA * dxA + dyA * dyA < minDist2) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;

    var g2 = sobelAt(width, height, x, y);
    var gm2 = Math.max(0.001, Math.sqrt(g2.gx * g2.gx + g2.gy * g2.gy));
    var nx2 = g2.gx / gm2;
    var ny2 = g2.gy / gm2;
    var side = edgeSideScore(width, height, x, y, nx2, ny2, 1) <= edgeSideScore(width, height, x, y, nx2, ny2, -1) ? 1 : -1;
    var tx = -ny2;
    var ty = nx2;

    if (axisMode === 1) {
      tx = nx2 * side;
      ty = ny2 * side;
    } else if (axisMode === 2) {
      tx = tx * 0.58 + pitchX * 0.42;
      ty = ty * 0.58 + pitchY * 0.42;
    }

    var horizontal = Math.abs(tx) >= Math.abs(ty);
    var sign = horizontal ? (tx >= 0 ? 1 : -1) : (ty >= 0 ? 1 : -1);
    var strength = Math.floor(packed / ANCHOR_PACK_FACTOR) / 255;
    var offset = 2 + Math.round(strength * 4);
    var cx = x + nx2 * side * offset;
    var cy = y + ny2 * side * offset;
    var line = horizontal ? clampInt(cy, 0, height - 1) : clampInt(cx, 0, width - 1);
    var pos = horizontal ? clampInt(cx, 0, width - 1) : clampInt(cy, 0, height - 1);
    var span = horizontal ? width : height;
    var len = Math.max(6, Math.round(baseLen * (0.62 + strength * 0.82)));
    var start;
    var end;

    if (axisMode === 1) {
      start = pos;
      end = pos + sign * len;
    } else {
      start = pos - Math.round(len * 0.42);
      end = pos + Math.round(len * 0.58);
    }

    if (start > end) {
      var tmp = start;
      start = end;
      end = tmp;
    }
    start = clampInt(start, 0, span - 1);
    end = clampInt(end, 0, span - 1);
    if (end - start < 4) continue;

    accepted.push({ x: x, y: y });

    var band = amount > 0.86 && strength > 0.6 ? 1 : 0;
    for (var off = -band; off <= band; off++) {
      var outLine = horizontal ? clampInt(line + off, 0, height - 1) : clampInt(line + off, 0, width - 1);
      sortSegment(data, width, horizontal, outLine, start, end, key, dir, stats);
      segments++;
    }
  }

  lastAnchorCount = accepted.length;
  return segments;
}

function sceneAwareSort(data, width, height, midi, stats, scene, energy) {
  anchorBuffer.length = 0;
  var gate = clamp(midi.gate, 0, 1);
  var cell = Math.max(5, Math.round(15 - amount * 7 - energy * 3));
  var key = keyMode === 5 ? midiSortKey(midi) : keyMode;
  var dir = Math.round(midi.pitch) % 2 ? -1 : 1;
  var pitchAngle = midi.pitchHue * Math.PI * 2;
  var focusX = scene.cx + Math.cos(pitchAngle) * width * (0.1 + midi.velocity * 0.18);
  var focusY = scene.cy + Math.sin(pitchAngle) * height * (0.1 + midi.velocity * 0.18);
  var focusRadius = Math.max(16, Math.sqrt(width * width + height * height) * (0.18 + lengthReach * 0.42));
  var thresholdScore = clamp(30 + threshold * 115 - midi.velocity * 34 - energy * 22, 14, 150);
  var maxAnchors = Math.max(3, Math.round((4 + amount * 32 + midi.density * 10 + midi.velocity * 10) * gate));

  for (var by = 1; by < height - 1; by += cell) {
    for (var bx = 1; bx < width - 1; bx += cell) {
      var bestIdx = -1;
      var bestScore = 0;
      var yEnd = Math.min(height - 1, by + cell);
      var xEnd = Math.min(width - 1, bx + cell);
      var yStart = (by & 1) ? by : by + 1;
      var xStart = (bx & 1) ? bx : bx + 1;
      for (var y = yStart; y < yEnd; y += 2) {
        for (var x = xStart; x < xEnd; x += 2) {
          var pi = pixIndex(width, x, y);
          var sal = saliencyMap[pi];
          if (sal < thresholdScore) continue;

          var dxFocus = x - focusX;
          var dyFocus = y - focusY;
          var focus = 1 - clamp(Math.sqrt(dxFocus * dxFocus + dyFocus * dyFocus) / focusRadius, 0, 1);
          var score = sal * (0.74 + focus * 0.62) + edgeMap[pi] * 0.26 + motionMap[pi] * 0.18;
          if (score > bestScore) {
            bestScore = score;
            bestIdx = pi;
          }
        }
      }
      if (bestIdx >= 0) {
        anchorBuffer.push(Math.min(255, Math.round(bestScore)) * ANCHOR_PACK_FACTOR + bestIdx);
      }
    }
  }

  anchorBuffer.sort(sortDesc);
  var anchors = Math.min(anchorBuffer.length, maxAnchors);
  var strokes = 0;
  var baseLen = 3 + lengthReach * (10 + midi.lengthNorm * 34 + energy * 18);

  for (var a = 0; a < anchors; a++) {
    var packed = anchorBuffer[a];
    var pi = packed % ANCHOR_PACK_FACTOR;
    var x = pi % width;
    var y = (pi / width) | 0;
    var left = lumaAtPix(width, height, x - 1, y);
    var right = lumaAtPix(width, height, x + 1, y);
    var up = lumaAtPix(width, height, x, y - 1);
    var down = lumaAtPix(width, height, x, y + 1);
    var gx = right - left;
    var gy = down - up;
    var mag = Math.sqrt(gx * gx + gy * gy);
    var tx;
    var ty;

    if (axisMode === 1) {
      var rx = x - scene.cx;
      var ry = y - scene.cy;
      var rm = Math.sqrt(rx * rx + ry * ry);
      tx = rm > 0.001 ? -ry / rm : Math.cos(pitchAngle);
      ty = rm > 0.001 ? rx / rm : Math.sin(pitchAngle);
    } else if (mag > 0.001) {
      tx = -gy / mag;
      ty = gx / mag;
      if (axisMode === 2) {
        tx = tx * 0.62 + Math.cos(pitchAngle) * 0.38;
        ty = ty * 0.62 + Math.sin(pitchAngle) * 0.38;
        var tm = Math.sqrt(tx * tx + ty * ty);
        tx /= tm || 1;
        ty /= tm || 1;
      }
    } else {
      tx = Math.cos(pitchAngle);
      ty = Math.sin(pitchAngle);
    }

    var nx = -ty;
    var ny = tx;
    var strength = Math.floor(packed / ANCHOR_PACK_FACTOR) / 255;
    var halfLen = Math.round(baseLen * (0.56 + strength * 0.9));
    var widthStrokes = Math.max(0, Math.round(amount * strength * 1.8));
    for (var off = -widthStrokes; off <= widthStrokes; off++) {
      strokes += sortOrientedSegment(
        data,
        width,
        height,
        x + nx * off,
        y + ny * off,
        tx,
        ty,
        halfLen,
        key,
        dir,
        stats
      );
    }
  }

  lastAnchorCount = anchors;
  return strokes;
}

function hueKey(r, g, b) {
  var max = Math.max(r, g, b);
  var min = Math.min(r, g, b);
  if (max === min) return 0;

  var d = max - min;
  var h;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;

  return Math.round((h / 6) * 65535);
}

function pixelKeyAt(data, idx, key, stats) {
  if (key === 1) return data[idx + 1] * 257;
  if (key === 2) return data[idx + 2] * 257;
  if (key === 3) return data[idx + 3] * 257;
  if (key === 4) return hueKey(data[idx + 1], data[idx + 2], data[idx + 3]);
  if (stats) return Math.round(lumaNormAt(data, idx, stats) * 65535);
  return lumaKeyAt(data, idx);
}

function packArgb(data, idx) {
  return (
    data[idx] * 16777216 +
    data[idx + 1] * 65536 +
    data[idx + 2] * 256 +
    data[idx + 3]
  );
}

function writePacked(data, idx, packed) {
  packed = packed >>> 0;
  data[idx] = packed >>> 24;
  data[idx + 1] = (packed >>> 16) & 255;
  data[idx + 2] = (packed >>> 8) & 255;
  data[idx + 3] = packed & 255;
}

function sortAsc(a, b) {
  return a - b;
}

function sortDesc(a, b) {
  return b - a;
}

function sortSegment(data, width, horizontal, line, start, end, key, dir, stats) {
  sortBuffer.length = 0;
  for (var pos = start; pos <= end; pos++) {
    var idx = cellIndex(width, horizontal, line, pos);
    sortBuffer.push(pixelKeyAt(data, idx, key, stats) * SORT_PACK_FACTOR + packArgb(data, idx));
  }

  sortBuffer.sort(dir > 0 ? sortAsc : sortDesc);

  for (var w = 0; w < sortBuffer.length; w++) {
    var outIdx = cellIndex(width, horizontal, line, start + w);
    var packed = sortBuffer[w] % SORT_PACK_FACTOR;
    writePacked(data, outIdx, packed);
  }
}

function applyHue(data, width, height, midi, energy) {
  var gate = clamp(midi.gate, 0, 1);
  var mix = hueMix * gate * (0.22 + midi.velocity * 0.62 + energy * 0.32);
  if (mix <= 0.002) return;

  var targetHue = midi.pitchHue;
  var saturationBoost = 0.08 + midi.density * 0.08 + energy * 0.08;
  var step = width * height > 140000 ? 2 : 1;

  for (var y = 0; y < height; y += step) {
    for (var x = 0; x < width; x += step) {
      var idx = (y * width + x) << 2;
      var hsl = rgbToHsl(data[idx + 1], data[idx + 2], data[idx + 3]);
      var h = lerpHue(hsl[0], targetHue, mix);
      var s = clamp(hsl[1] + saturationBoost * mix, 0, 1);
      var l = clamp(hsl[2] + (midi.velocity - 0.5) * 0.08 * mix + energy * 0.03, 0, 1);
      var rgb = hslToRgb(h, s, l);
      data[idx + 1] = rgb[0];
      data[idx + 2] = rgb[1];
      data[idx + 3] = rgb[2];
    }
  }
}

function readClamped(src, width, height, x, y) {
  x = Math.max(0, Math.min(width - 1, x | 0));
  y = Math.max(0, Math.min(height - 1, y | 0));
  return xyIndex(width, x, y);
}

function blendByte(a, b, t) {
  return Math.round(a + (b - a) * clamp(t, 0, 1));
}

function posterByte(v, levels) {
  levels = Math.max(2, levels | 0);
  var step = 255 / (levels - 1);
  return Math.round(Math.round(v / step) * step);
}

function edgeInk(data, width, height, midi, stats) {
  var gate = clamp(midi.gate, 0, 1);
  var target = hslToRgb(midi.pitchHue, 0.92, 0.58);
  var ink = hslToRgb((midi.pitchHue + 0.5) % 1, 0.9, 0.48);
  var cut = clamp(0.1 + threshold * 0.22 - midi.velocity * 0.08, 0.04, 0.32);
  var levels = Math.max(3, Math.round(8 - amount * 4));

  for (var y = 0; y < height; y++) {
    for (var x = 0; x < width; x++) {
      var idx = xyIndex(width, x, y);
      var l = lumaNormAt(data, idx, stats);
      var e = edgeStrengthAt(data, width, height, x, y, stats);
      var edge = clamp((e - cut) / Math.max(0.04, 0.42 - cut), 0, 1) * gate;
      var body = clamp((l - 0.22) / 0.72, 0, 1);

      var baseR = posterByte(data[idx + 1] * (0.42 + body * 0.72), levels);
      var baseG = posterByte(data[idx + 2] * (0.42 + body * 0.72), levels);
      var baseB = posterByte(data[idx + 3] * (0.42 + body * 0.72), levels);
      var tint = clamp(hueMix * gate + edge * 0.7, 0, 1);

      data[idx + 1] = blendByte(baseR, edge > 0.35 ? ink[0] : target[0], tint * (0.35 + edge));
      data[idx + 2] = blendByte(baseG, edge > 0.35 ? ink[1] : target[1], tint * (0.35 + edge));
      data[idx + 3] = blendByte(baseB, edge > 0.35 ? ink[2] : target[2], tint * (0.35 + edge));
    }
  }
}

function depthSurface(data, width, height, midi, stats) {
  var gate = clamp(midi.gate, 0, 1);
  var angle = midi.pitchHue * Math.PI * 2;
  var amp = Math.round((2 + amount * 20 + midi.lengthNorm * 18) * gate);
  var dx = Math.cos(angle);
  var dy = Math.sin(angle);
  scratchData.set(data);

  for (var y = 0; y < height; y++) {
    for (var x = 0; x < width; x++) {
      var idx = xyIndex(width, x, y);
      var l = lumaNormAt(scratchData, idx, stats);
      var e = edgeStrengthAt(scratchData, width, height, x, y, stats);
      var z = (l - 0.5) * amp;
      var src = readClamped(scratchData, width, height, x - dx * z, y - dy * z);
      var shade = clamp(0.68 + l * 0.65 + e * 0.65 * gate, 0, 1.7);
      var rim = clamp(e * amount * gate, 0, 1);
      var tint = hslToRgb((midi.pitchHue + l * 0.16) % 1, 0.8, 0.58);

      data[idx] = scratchData[src];
      data[idx + 1] = blendByte(clamp(scratchData[src + 1] * shade, 0, 255), tint[0], rim);
      data[idx + 2] = blendByte(clamp(scratchData[src + 2] * shade, 0, 255), tint[1], rim);
      data[idx + 3] = blendByte(clamp(scratchData[src + 3] * shade, 0, 255), tint[2], rim);
    }
  }
}

function blockGlitch(data, width, height, midi, stats) {
  var gate = clamp(midi.gate, 0, 1);
  var block = Math.max(3, Math.round(14 - amount * 8 + midi.lengthNorm * 8));
  var shiftMax = Math.round((4 + amount * 36 + midi.velocity * 18) * gate);
  var dir = Math.round(midi.pitch) % 2 ? -1 : 1;
  scratchData.set(data);

  for (var by = 0; by < height; by += block) {
    var rowNoise = Math.sin((by + frameCount * 7 + midi.pitch * 11) * 0.137);
    for (var bx = 0; bx < width; bx += block) {
      var cx = Math.min(width - 2, bx + (block >> 1));
      var cy = Math.min(height - 2, by + (block >> 1));
      var cidx = xyIndex(width, cx, cy);
      var l = lumaNormAt(scratchData, cidx, stats);
      var e = edgeStrengthAt(scratchData, width, height, cx, cy, stats);
      var hit = clamp((l * 0.55 + e * 1.25 + midi.velocity * 0.35 - threshold * 0.35), 0, 1);
      var shift = Math.round(rowNoise * shiftMax * hit) * dir;

      for (var yy = by; yy < Math.min(height, by + block); yy++) {
        for (var xx = bx; xx < Math.min(width, bx + block); xx++) {
          var idx = xyIndex(width, xx, yy);
          var src = readClamped(scratchData, width, height, xx + shift, yy + Math.round(shift * 0.2));
          var tear = ((xx + yy + frameCount + Math.round(midi.pitch)) % Math.max(2, Math.round(12 - amount * 8))) === 0;
          data[idx] = scratchData[src];
          data[idx + 1] = tear ? scratchData[src + 3] : scratchData[src + 1];
          data[idx + 2] = posterByte(scratchData[src + 2], hit > 0.35 ? 4 : 7);
          data[idx + 3] = tear ? scratchData[src + 1] : scratchData[src + 3];
        }
      }
    }
  }
}

function rgbEcho(data, width, height, midi, stats) {
  var gate = clamp(midi.gate, 0, 1);
  var spread = Math.round((1 + amount * 26 + midi.lengthNorm * 14) * gate);
  var angle = midi.pitchHue * Math.PI * 2;
  var rx = Math.round(Math.cos(angle) * spread);
  var ry = Math.round(Math.sin(angle) * spread);
  var bx = Math.round(Math.cos(angle + 2.1) * spread);
  var by = Math.round(Math.sin(angle + 2.1) * spread);
  scratchData.set(data);

  for (var y = 0; y < height; y++) {
    for (var x = 0; x < width; x++) {
      var idx = xyIndex(width, x, y);
      var rIdx = readClamped(scratchData, width, height, x + rx, y + ry);
      var bIdx = readClamped(scratchData, width, height, x + bx, y + by);
      var l = lumaNormAt(scratchData, idx, stats);
      var e = edgeStrengthAt(scratchData, width, height, x, y, stats);
      var boost = clamp(0.78 + l * 0.55 + e * gate * 0.7, 0, 1.6);
      data[idx + 1] = clamp(scratchData[rIdx + 1] * boost, 0, 255);
      data[idx + 2] = clamp(scratchData[idx + 2] * (0.7 + boost * 0.42), 0, 255);
      data[idx + 3] = clamp(scratchData[bIdx + 3] * boost, 0, 255);
    }
  }
}

function objectMelt(data, width, height, midi, stats) {
  var gate = clamp(midi.gate, 0, 1);
  var fall = Math.round((2 + amount * 34 + midi.lengthNorm * 28) * gate);
  var center = midi.pitchNorm * (width - 1);
  scratchData.set(data);

  for (var y = 0; y < height; y++) {
    var wave = Math.round(Math.sin((y + frameCount * 2) * 0.08 + midi.pitchHue * 6.28) * fall * 0.45);
    for (var x = 0; x < width; x++) {
      var idx = xyIndex(width, x, y);
      var l = lumaNormAt(scratchData, idx, stats);
      var e = edgeStrengthAt(scratchData, width, height, x, y, stats);
      var dist = 1 - clamp(Math.abs(x - center) / Math.max(1, width * (0.2 + amount * 0.45)), 0, 1);
      var mask = clamp((l - (0.18 + threshold * 0.3)) * 1.6 + e * 1.15 + dist * 0.4, 0, 1) * gate;
      var drop = Math.round(mask * fall);
      var src = readClamped(scratchData, width, height, x + wave, y - drop);
      data[idx] = scratchData[src];
      data[idx + 1] = blendByte(scratchData[idx + 1], scratchData[src + 1], mask);
      data[idx + 2] = blendByte(scratchData[idx + 2], scratchData[src + 2], mask);
      data[idx + 3] = blendByte(scratchData[idx + 3], scratchData[src + 3], mask);
    }
  }
}

function modeName() {
  var names = ["Sort", "Edge", "Depth", "Blocks", "Echo", "Melt"];
  return names[Math.max(0, Math.min(names.length - 1, effectMode))];
}

function postStatus(midi, width, height, stats) {
  if ((frameCount % 12) !== 0) return;
  var sortInfo = effectMode === 0
    ? " | anchors " + lastAnchorCount + " | edges " + Math.round(lastSceneSalience)
    : "";
  outlet(1, "set",
    modeName() +
    " | MIDI " + Math.round(midi.pitch) +
    " | active " + midi.activeCount +
    " | decay " + midi.releaseCount +
    " | gate " + Math.round(midi.gate * 100) + "%" +
    sortInfo +
    " | contrast " + Math.round(stats.range / LUMA_MAX * 100) + "%" +
    " | " + width + "x" + height
  );
}

function processPixels(data, width, height, midi) {
  if (width < 4 || height < 4) return;

  audioSmooth += (audioLevel - audioSmooth) * 0.25;
  var gate = clamp(midi.gate, 0, 1);
  var energy = clamp(midi.velocity * 0.72 + midi.lengthNorm * 0.2 * gate + midi.density * 0.08, 0, 1);
  var stats = computeFrameStats(data, width, height);

  if (effectMode === 1) {
    edgeInk(data, width, height, midi, stats);
    postStatus(midi, width, height, stats);
    return;
  }
  if (effectMode === 2) {
    depthSurface(data, width, height, midi, stats);
    postStatus(midi, width, height, stats);
    return;
  }
  if (effectMode === 3) {
    blockGlitch(data, width, height, midi, stats);
    applyHue(data, width, height, midi, energy);
    postStatus(midi, width, height, stats);
    return;
  }
  if (effectMode === 4) {
    rgbEcho(data, width, height, midi, stats);
    postStatus(midi, width, height, stats);
    return;
  }
  if (effectMode === 5) {
    objectMelt(data, width, height, midi, stats);
    applyHue(data, width, height, midi, energy);
    postStatus(midi, width, height, stats);
    return;
  }

  computeSceneMaps(data, width, height, stats);
  classicEdgeIntervalSort(data, width, height, midi, stats, energy);

  applyHue(data, width, height, midi, energy);
  postStatus(midi, width, height, stats);
}

function jit_matrix(inname) {
  if (!enabled) {
    outlet(0, "jit_matrix", inname);
    return;
  }

  frameCount++;
  var input = new JitterMatrix(inname);
  var dims = input.dim;
  var width = dims[0] | 0;
  var height = dims[1] | 0;

  if ((input.planecount | 0) !== 4 || String(input.type) !== "char") {
    outlet(0, "jit_matrix", inname);
    if ((frameCount % 24) === 0) outlet(1, "set", "waiting for 4-plane char video");
    return;
  }

  var midi = deriveMidi();
  if (midi.gate <= 0.002) {
    audioSmooth = 0;
    outlet(0, "jit_matrix", inname);
    if ((frameCount % 24) === 0) {
      outlet(1, "set", "MIDI idle | raw video | " + width + "x" + height);
    }
    return;
  }

  ensureBuffers(width, height);
  input.copymatrixtoarray(matrixData);
  processPixels(matrixData, width, height, midi);
  outmatrix.copyarraytomatrix(matrixData);
  outlet(0, "jit_matrix", outmatrix.name);
}

post("midiVideoSort.js loaded\n");
