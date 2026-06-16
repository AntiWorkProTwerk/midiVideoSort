# midiVideoSort

MIDI-reactive Max for Live device set that turns a loaded video into pixel-sorted visuals from a Live MIDI track.

## Download

[Download midiVideoSort-1.0.0.zip](https://github.com/AntiWorkProTwerk/midiVideoSort/releases/latest/download/midiVideoSort-1.0.0.zip)

## Use

1. Download and unzip the device folder.
2. Put `midiVideoSort-capture.amxd` before your instrument and `midiVideoSort.amxd` after it on the same MIDI track.
3. Start a MIDI clip, open the panel, choose a video or preset, and the device renders MIDI-reactive video from that track.

## Controls

The capture device forwards note events. The audio device passes audio through, reads the real track audio level, plays the selected video, and applies the visual mode from the pop-out panel.

| Control | What it does |
|---------|--------------|
| **Open Panel** | Opens the video and control panel. |
| **Effect On** | Turns video processing on or off. |
| **Load Video** | Loads a movie file from disk. |
| **Fullscreen** | Sends the video output to the fullscreen Jitter window. |
| **Amount** | Sets effect intensity. Higher values sort or displace more pixels. |
| **Thresh** | Sets the edge or brightness threshold. Lower values react to more of the frame. |
| **Length** | Sets how far note length stretches sort intervals and motion. |
| **Decay** | Sets visual release after note-off. At 0, the effect stops on note-off. |
| **Hue** | Sets how strongly MIDI pitch tints the frame. |
| **Mode** | Chooses Sort, Edge, Depth, Blocks, Echo, or Melt. |
| **Preset** | Loads a starting point for the controls. |
| **Clip** | Loads one of the bundled video clips. |
| **Path** | Places Sort intervals along an edge, away from an edge side, or with pitch bias. |
| **Key** | Chooses the channel used to order sorted pixels. |
| **Source** | Switches between generated fallback video and the loaded video. |

## Build from source

```powershell
./_build_amxd.ps1
./_build_amxd.ps1 -JsonPath _capture_patcher.json -OutPath midiVideoSort-capture.amxd -DeviceTag mmmm
./package-device-set.ps1   # -> midiVideoSort-1.0.0.zip
```
