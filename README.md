# encode

A small FFmpeg CLI wrapper that converts videos and GIFs to H.264 MP4.
Defaults: CRF 25, `slow` preset, `film` tuning, AAC audio, source metadata and
modification time preserved, and MP4 faststart enabled.

Requires Node.js 22.13+ and FFmpeg 5.1+ with the `libx264` and `aac` encoders in
`PATH`. Development and tests also require `ffprobe` from the FFmpeg distribution.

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

Ensure pnpm's global bin directory (`pnpm bin -g`) is in `PATH`. If an older
installation shadows it, check `type -a encode`.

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

Existing files cause an error unless `--overwrite` / `-y` is given. Failed conversions
return a nonzero exit code; partial files from FFmpeg may remain.

Without `--v:fps`, the wrapper uses `-fps_mode vfr`. An explicit framerate selects
`-fps_mode cfr`. See the [FFmpeg framerate documentation](https://ffmpeg.org/ffmpeg.html#Advanced-options).

`--a:copy` and `--a:none` cannot be combined with each other or with audio bitrate
or channel settings. Copied audio must be supported by MP4. `--no-meta` disables
source metadata copying; FFmpeg may still write its own technical tags.

Pixel format follows FFmpeg's automatic selection. GIFs can produce `yuv444p`,
which some browsers and hardware players do not support; MP4 does not preserve
GIF transparency. Run `encode --help` for all options.
