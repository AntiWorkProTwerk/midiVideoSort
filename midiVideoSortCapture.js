// midiVideoSortCapture.js - raw MIDI note parser for the capture device.
// Converts note-on/note-off bytes from midiin into [pitch, velocity, trackId].

autowatch = 1;
inlets = 1;
outlets = 1;

var trackId = 0;
var runningStatus = 0;
var dataBytes = [];
var activeNotes = {};

function track_id(v) {
  trackId = Math.round(Number(v) || 0);
}

function clear_parser() {
  runningStatus = 0;
  dataBytes = [];
}

function emitNote(pitch, velocity) {
  outlet(0, "list", Math.round(pitch), Math.round(velocity), trackId);
}

function emitClear() {
  outlet(0, "list", -1, 0, trackId);
}

function activeCount() {
  var count = 0;
  for (var k in activeNotes) {
    if (activeNotes.hasOwnProperty(k)) count++;
  }
  return count;
}

function dataByteCount(status) {
  var type = status & 0xf0;
  return (type === 0xc0 || type === 0xd0) ? 1 : 2;
}

function handleMessage(status, data) {
  var type = status & 0xf0;

  if (type === 0x80 || type === 0x90) {
    var pitch = data[0] & 127;
    var velocity = data[1] & 127;
    var isOff = type === 0x80 || velocity === 0;

    if (isOff) {
      delete activeNotes[pitch];
      emitNote(pitch, 0);
      if (activeCount() === 0) emitClear();
    } else {
      activeNotes[pitch] = 1;
      emitNote(pitch, velocity);
    }
    return;
  }

  if (type === 0xb0) {
    var controller = data[0] & 127;
    if (controller === 120 || controller === 121 || controller === 123) {
      activeNotes = {};
      emitClear();
    }
  }
}

function msg_int(v) {
  var b = Math.round(Number(v));
  if (!isFinite(b)) return;
  b = b & 255;

  if (b >= 0xf8) return;

  if (b >= 0x80) {
    if (b < 0xf0) {
      runningStatus = b;
      dataBytes = [];
    } else {
      clear_parser();
    }
    return;
  }

  if (!runningStatus) return;

  dataBytes.push(b);
  if (dataBytes.length >= dataByteCount(runningStatus)) {
    handleMessage(runningStatus, dataBytes);
    dataBytes = [];
  }
}

function list() {
  var args = arrayfromargs(arguments);
  for (var i = 0; i < args.length; i++) msg_int(args[i]);
}

function midievent() {
  list.apply(null, arguments);
}

post("midiVideoSortCapture.js loaded\n");
