# midiVideoSort

Max for Live video visualizer that pixel-sorts a loaded video from real Ableton playback.

Use it as a two-device pair on the same MIDI/instrument track:

```text
MIDI clip -> midiVideoSort-capture -> your instrument -> midiVideoSort
```

- `midiVideoSort-capture.amxd` is a MIDI Effect. Put it before the instrument. It passes MIDI through unchanged and forwards note events to the sorter on the same track.
- `midiVideoSort.amxd` is an Audio Effect. Put it after the instrument. It passes audio through unchanged, measures the real instrument audio, and opens a floating control/video panel.
- The device defaults to the bundled `driving-at-night.mp4` video. Switch **Source** to `Gen` if you need the generated fallback, or use **Load Video** to pick another movie file.
- Live transport is the playback master. Start Live to start video processing; stop Live to stop it. The panel stays hidden until you click **Open Panel**.

## Controls

| Control | Purpose |
|---|---|
| Open Panel | Shows the floating video/control panel and brings it to the front. |
| Close | Closes the floating panel. |
| Load Video | Opens a file picker for a replacement video from the panel. |
| Fullscreen | Toggles the optional fullscreen Jitter output. |
| Effect On | Enables or bypasses the video processing. |
| Preset | Applies one of five starting points: Default, Lines, Chroma, Beat, or Glitch. |
| Clip | Loads one of the bundled videos: Drive, Ocean, City, Forest, Road, Beach, Glitter, or Summer. |
| Mode | Selects the visual algorithm: Sort, Edge, Depth, Blocks, Echo, or Melt. |
| Amount | Sort intensity. |
| Thresh | Brightness threshold used to choose sortable pixels. |
| Length | How far note length/hold time can stretch sorted segments. |
| Decay | Visual release time after MIDI note-off. At 0, note-off stops the effect immediately. |
| Hue | How strongly pitch pulls the frame hue. |
| Path | Sort interval placement: along the edge side, outward from the edge side, or pitch-biased. |
| Key | Sort pixels by luma, RGB plane, hue, or MIDI-selected key. |
| Source | `Gen` uses generated video noise; `Video` uses `jit.movie`. |

## Visual modes

The processor now normalizes luminance per frame and uses edge strength as well as brightness, so dark footage still has usable structure. The modes are:

| Mode | Behavior |
|---|---|
| Sort | Classic scanline pixel sorting with purpose: edges choose where the intervals begin, then the pixels sort in longer horizontal/vertical runs just beside object boundaries. |
| Edge | Posterized edge/ink treatment with MIDI-colored outlines. |
| Depth | Fake surface/depth displacement from a luminance height map. |
| Blocks | Block/databend glitch shifts keyed by edges and MIDI velocity. |
| Echo | RGB channel echo/parallax displacement. |
| Melt | Object-mask style vertical smears driven by relative luminance and edges. |

## Cross-platform video note

The device uses `jit.movie` without hardcoding an engine, so Max chooses the platform video backend from its Video Engine preference. Current Max docs list `avf` and `viddll` on macOS, and `viddll` and `qt` on Windows, with VIDDLL being the Windows default/recommended engine.

This machine now has the official `VIDDLL` Max package installed at:

```text
%HOMEDRIVE%%HOMEPATH%\Documents\Max 9\Packages\VIDDLL
```

On another Windows machine, install **VIDDLL** from Max's Package Manager if real video files do not load. The generated source still works without a video decoder package.

## Bundled video source

The bundled `.mp4` files are Coverr clips. Coverr lists these clips as free for commercial use. The device's **Clip** selector exposes a compact set of eight clips; the rest are available through **Load Video** from this same folder.

## Files

| File | Role |
|---|---|
| `midiVideoSort.amxd` | Main Max Audio Effect. |
| `midiVideoSort-capture.amxd` | Companion MIDI Effect. |
| `_patcher.json` | Source JSON for the main device. |
| `_capture_patcher.json` | Source JSON for the capture device. |
| `midiVideoSort.js` | Max v8 Jitter matrix processor. |
| `midiVideoSortCapture.js` | Raw MIDI parser for the companion capture device. |
| `driving-at-night.mp4` | Bundled default video. Free Coverr stock clip, 27.2s, 1280x720, H.264. |
| `coverr-*.mp4` | Additional bundled Coverr video pack clips. |
| `video-pack-sources.json` | Source pages and direct download URLs for the bundled video pack. |
| `flower.mp4` | Older bundled fallback sample. |
| `_build_amxd.ps1` | Wraps patcher JSON into `.amxd` files. |

## Build

```powershell
./_build_amxd.ps1
./_build_amxd.ps1 -JsonPath _capture_patcher.json -OutPath midiVideoSort-capture.amxd -DeviceTag mmmm
```

The patcher uses relative references for `midiVideoSort.js`, `midiVideoSortCapture.js`, and `driving-at-night.mp4`, so keep those files next to the `.amxd` files when moving the device folder to another computer.
