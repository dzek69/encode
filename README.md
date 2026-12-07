# encode

A small FFmpeg CLI wrapper that converts videos and GIFs to H.264 MP4.
Defaults: CRF 25, `slow` preset, `film` tuning, AAC audio, source metadata and
modification time preserved, and MP4 faststart enabled.

Requires Node.js 22.13+ and FFmpeg 5.1+ with the `libx264` and `aac` encoders in
`PATH`. Hardware detection and tests also require `ffprobe` from the FFmpeg distribution.
Supported systems: Linux and macOS.

## Development

Use pnpm (the version is pinned in `package.json`):

```sh
pnpm install
node src/index.mjs --help
node src/index.mjs -i /path/to/video.mov
pnpm run lint
pnpm test
pnpm run docs
```

Tests run real FFmpeg conversions using small generated fixtures in a temporary
directory. The pre-push hook runs lint, tests and documentation generation.
Use `pnpm run docs`, since `pnpm docs` is a pnpm command for opening package documentation.

To install the current checkout as a global command:

```sh
pnpm add -g .
encode --help
```

The library is also published to npm as `@dzek69/encode`.

## Usage

```sh
encode -i spinner.gif
encode -i spinner.gif -o ./spinner.mp4
encode -i video.mov --output ./preview.mp4 --v:scale 1280:-2 --dry-run
encode -i video.mov --v:quality 20 --v:preset medium
encode -i video.mov --v:scale 1280:-2 --v:fps 30
encode -i video.mov --v:rotate 90 --a:copy
encode -i video.mov --a:bitrate 128 --a:channels 2
encode -i video.mov --from 00:00:10 --to 00:00:20 --a:none --no-meta
encode -i video.mov --overwrite
```

By default the output is `<input-name>.encoded.mp4` in the **current directory**.
Use `-o, --output <path>` to choose the exact output filename and location;
relative paths are resolved from the current directory. The parent directory must
already exist. The output format is always MP4, regardless of the filename;
prefer an `.mp4` extension. Input and output must be different files, including
symlinks and hard links pointing to the input.

`--dry-run` prints a shell-quoted FFmpeg command without starting FFmpeg, creating
files or changing timestamps. It validates the input and options, but allows an
existing output even without `--overwrite`, so you can inspect the command.
The printed command still includes `-n` or `-y` according to your overwrite choice.
It can be copied into a POSIX shell and run from the same working directory.

Existing files cause an error unless `--overwrite` / `-y` is given. Encoding takes
place in a temporary directory beside the destination. Only completed files are
published; failed conversions return a nonzero exit code and leave existing output
intact. Temporary files are cleaned up on normal completion and handled errors.

Without `--v:fps`, the wrapper uses `-fps_mode vfr`. An explicit framerate selects
`-fps_mode cfr`. See the [FFmpeg framerate documentation](https://ffmpeg.org/ffmpeg.html#Advanced-options).

`--a:copy` and `--a:none` cannot be combined with each other or with audio bitrate
or channel settings. Copied audio must be supported by MP4. `--no-meta` disables
source metadata copying; FFmpeg may still write its own technical tags.

Pixel format follows FFmpeg's automatic selection. GIFs can produce `yuv444p`,
which some browsers and hardware players do not support; MP4 does not preserve
GIF transparency. Run `encode --help` for all options.

## Hardware encoding

```sh
encode --help
encode --list-encoders
encode --list-encoders -i video.mov --profile quality
encode -i video.mov --v:encoder auto --profile balanced
encode -i video.mov --v:encoder vaapi --v:device /dev/dri/renderD128
encode -i video.mov --v:encoder nvenc --v:device 0 --profile quality
encode -i video.mov --v:encoder videotoolbox --profile small
encode -i video.mov --v:encoder vaapi --dry-run
```

The default remains `--v:encoder cpu` (libx264). `auto` tries native hardware
backends in this order on Linux: NVENC, QSV, VAAPI, AMF; on macOS it tries
VideoToolbox. It selects the first successful probe, not necessarily the fastest
or highest-quality device. It reports rejected candidates and falls back to CPU
if none work. An explicit backend must work or the command fails. Available DRM
render nodes are tried in order for VAAPI/QSV; `--v:device` can pin a render node
or NVENC device index. AMF and VideoToolbox currently use the platform's automatic
device selection only.

`--list-encoders` runs short H.264 probes and reports availability with failure
reasons. Without `-i`, it uses a generated 1280x720 sample; with `-i`, it uses your
input, filters, FPS and time range. Add `--v:encoder <name>` to inspect only that
backend. A listed encoder is not a guarantee that every resolution/profile/input
will work. Each encoding job checks its own settings again.

Hardware profiles encode **8-bit 4:2:0 H.264**. Source decoding, rotation and
scaling run on CPU, followed by pixel-format conversion and upload where needed.
Source HDR and greater-than-8-bit video are rejected by hardware profiles; `auto`
uses CPU for these instead of silently reducing bit depth. CPU fallback preserves
the existing x264 behavior; it is not a complete HDR metadata/tone-mapping workflow.
Unsupported dimensions or driver settings fail the short probe and are reported.
Hardware is not guaranteed to produce smaller files or run faster for tiny inputs.

Common profiles are backend-specific heuristics, **not equivalent visual quality
scores**:

| Backend | `small` | `balanced` | `quality` |
| --- | --- | --- | --- |
| CPU / libx264 | CRF 30 | CRF 25 | CRF 20 |
| NVENC (VBR, p5/hq) | CQ 30 | CQ 25 | CQ 20 |
| QSV (medium) | global quality 30 | global quality 25 | global quality 20 |
| VAAPI (CQP) | QP 30 | QP 25 | QP 20 |
| AMF (CQP, quality) | I/P/B QP 30 | I/P/B QP 25 | I/P/B QP 20 |
| VideoToolbox, ARM64 process | quality 45 | quality 60 | quality 75 |
| VideoToolbox, x64 process | 3 Mbit/s | 6 Mbit/s | 12 Mbit/s |

The x64 VideoToolbox bitrate targets are fixed, not resolution-adaptive. They
provide compatibility with Intel Macs, where FFmpeg's constant-quality mode is
unavailable. VideoToolbox software fallback is explicitly disabled; `auto` handles
CPU fallback itself. An x64 Node process under Rosetta uses the bitrate profiles.
See [FFmpeg codecs](https://ffmpeg.org/ffmpeg-codecs.html),
[VideoToolbox implementation](https://github.com/FFmpeg/FFmpeg/blob/master/libavcodec/videotoolboxenc.c),
[NVENC](https://docs.nvidia.com/video-technologies/video-codec-sdk/13.1/ffmpeg-with-nvidia-gpu/index.html),
and [AMF](https://github.com/GPUOpen-LibrariesAndSDKs/AMF/wiki/FFmpeg-and-AMF-HW-Acceleration).

`--v:quality`, `--v:preset` and `--v:tune` remain x264-only. Explicit values force
CPU in `auto` mode and are rejected with explicit hardware backends. They cannot
be combined with `--profile`, which sets the encoding policy instead.

Probes have a 15-second timeout per subprocess and inspect a short segment.
Input/filter errors abort before hardware selection. Once full encoding starts,
errors fail the job; the command does not blindly restart on another encoder after
disk errors or a late failure. Existing output remains intact.

`--dry-run` keeps its no-subprocess/no-write behavior. Hardware previews do not
verify availability or input compatibility. For VAAPI/QSV, a preview with device
`auto` uses `/dev/dri/renderD128`; specify `--v:device` for another GPU. Automatic
encoder selection and `--list-encoders` require probing, so they cannot be combined
with `--dry-run`; select an explicit backend to preview its command.

To include actual GPU conversions in the test suite (each working backend, all
profiles, filters and audio):

```sh
ENCODE_TEST_HARDWARE=1 pnpm test
```

The hardware test is skipped if no working backend is found. Standard tests cover
selection/fallback policy, argument translation, failure cleanup, CLI validation
and CPU behavior without requiring a GPU.
