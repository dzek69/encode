All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](http://keepachangelog.com/en/1.0.0/)
and this project adheres to [Semantic Versioning](http://semver.org/spec/v2.0.0.html).

## [3.0.0] - 2026-12-07
### Changed
- Migrate from Yarn to pnpm with a pinned version and lockfile.
- Update dependencies, ESLint configuration and Husky hooks; require Node.js 22.13+.
- Use Node.js APIs instead of colors, better-custom-error and runtime fs-extra.
- Preserve file timestamps without GNU-specific date/touch commands.
### Fixed
- Replace removed FFmpeg `-vsync 2` with `-fps_mode vfr`; use CFR for explicit FPS.
- Read options through the current Commander API and validate numeric arguments.
- Apply audio bitrate, combine faststart and metadata flags, and honor `--no-meta`.
- Fix conflicting overwrite flags and report failed/skipped encoding as an error.
- Report missing FFmpeg with an actionable message.
- Remove package entry points referring to nonexistent dist files.
### Added
- Linux/macOS H.264 hardware backends: NVENC, QSV, VAAPI, AMF and VideoToolbox.
- Portable encoding profiles, device selection, real encoder probes and `--list-encoders`.
- Automatic hardware selection with reported CPU fallback; explicit encoders fail if unavailable.
- Hardware option documentation in `--help` and optional GPU integration tests.
- Temporary output files protect existing results from failed conversions.
- Real FFmpeg integration tests and usage/development documentation.
- `-o, --output` for an explicit MP4 output path, with input-file overwrite protection.
- `--dry-run` to print a shell-quoted command without invoking FFmpeg or writing files.

## [2.1.0] - 2020-05-15
### Added
- metadata copied by default
- `--no-meta` switch
- `--overwrite` switch
### Changed
- quality is now 25 by default

## [2.0.0] - 2020-05-15
### Added
- tune is now configurable
### Changed
- tune is now `film` by default
### Dev
- app uses esm now
