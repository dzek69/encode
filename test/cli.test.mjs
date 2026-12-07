import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
    existsSync, linkSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync,
    symlinkSync, utimesSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { prepareHardware } from "../src/hardware.mjs";

const cli = fileURLToPath(new URL("../src/index.mjs", import.meta.url));
let directory;
let gif;
let video;

const ffmpeg = args => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", ...args]);
const probe = file => JSON.parse(execFileSync("ffprobe", [
    "-v", "error", "-show_streams", "-show_format", "-of", "json", file,
], { encoding: "utf8" }));

const run = (args, options = {}) => spawnSync(process.execPath, [cli, ...args], {
    cwd: directory, encoding: "utf8", timeout: 30_000, ...options,
});

const success = result => {
    assert.equal(result.error, undefined);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Success!/);
};

const failure = result => {
    assert.equal(result.error, undefined);
    assert.equal(result.status, 1, result.stderr);
    assert.doesNotMatch(result.stdout, /Success!/);
};

before(() => {
    directory = mkdtempSync(join(tmpdir(), "encode-test-"));
    gif = join(directory, "spinner with spaces.gif");
    video = join(directory, "source.mp4");
    ffmpeg(["-f", "lavfi", "-i", "testsrc=size=64x48:rate=10", "-t", "1", gif]);
    ffmpeg([
        "-f", "lavfi", "-i", "testsrc2=size=64x48:rate=10",
        "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000",
        "-t", "2", "-c:v", "libx264", "-c:a", "aac",
        "-metadata", "title=Encode regression fixture", video,
    ]);
    utimesSync(gif, new Date("2020-05-15T12:34:56Z"), new Date("2020-05-15T12:34:56Z"));
});

after(() => {
    if (directory) {
        rmSync(directory, { recursive: true, force: true });
    }
});

test("GIF converts to decodable H.264, retaining frames, duration and mtime, with faststart", () => {
    success(run(["-i", gif]));
    const output = join(directory, "spinner with spaces.encoded.mp4");
    const result = probe(output);
    assert.equal(result.streams[0].codec_name, "h264");
    assert.equal(Number(result.streams[0].nb_frames), 10);
    assert.equal(Number(result.format.duration), 1);
    assert.equal(statSync(output).mtimeMs, statSync(gif).mtimeMs);
    const bytes = readFileSync(output);
    assert.ok(bytes.indexOf("moov") > 0);
    assert.ok(bytes.indexOf("moov") < bytes.indexOf("mdat"));
    ffmpeg(["-v", "error", "-xerror", "-i", output, "-f", "null", "-"]);
});

test("existing output is left untouched unless --overwrite is given", () => {
    const output = join(directory, "source.encoded.mp4");
    const sentinel = Buffer.from("Do not overwrite this file");
    writeFileSync(output, sentinel);
    utimesSync(output, 1000, 1000);
    const before = statSync(output);
    failure(run(["-i", video]));
    assert.deepEqual(readFileSync(output), sentinel);
    assert.equal(statSync(output).mtimeMs, before.mtimeMs);
    success(run(["-i", video, "--overwrite"]));
    assert.equal(probe(output).streams[0].codec_name, "h264");
});

test("explicit FPS produces constant frame rate", () => {
    success(run(["-i", gif, "--v:fps", "20", "-y"]));
    const { streams } = probe(join(directory, "spinner with spaces.encoded.mp4"));
    assert.equal(streams[0].avg_frame_rate, "20/1");
    assert.equal(Number(streams[0].nb_frames), 20);
});

test("rotation and scale work with the updated option parser", () => {
    success(run(["-i", gif, "--v:rotate", "-90", "--v:scale", "24:32", "-y"]));
    const { streams } = probe(join(directory, "spinner with spaces.encoded.mp4"));
    assert.equal(streams[0].width, 24);
    assert.equal(streams[0].height, 32);
});

test("audio bitrate and channels are applied and source metadata is retained", () => {
    const result = run(["-i", video, "--a:bitrate", "64", "--a:channels", "1", "-y"]);
    success(result);
    const info = probe(join(directory, "source.encoded.mp4"));
    const audio = info.streams.find(stream => stream.codec_type === "audio");
    assert.equal(audio.codec_name, "aac");
    assert.equal(audio.channels, 1);
    assert.ok(Number(audio.bit_rate) > 50_000 && Number(audio.bit_rate) < 75_000, audio.bit_rate);
    assert.equal(info.format.tags.title, "Encode regression fixture");
});

test("audio copy preserves compressed audio packets", () => {
    success(run(["-i", video, "--a:copy", "-y"]));
    const packets = file => execFileSync("ffprobe", [
        "-v", "error", "-select_streams", "a", "-show_packets", "-show_data_hash", "sha256",
        "-show_entries", "packet=data_hash", "-of", "csv=p=0", file,
    ], { encoding: "utf8" });
    assert.equal(packets(join(directory, "source.encoded.mp4")), packets(video));
});

test("audio and metadata can be disabled, and the video can be trimmed", () => {
    success(run(["-i", video, "--a:none", "--no-meta", "--from", "0.5", "--to", "1.5", "-y"]));
    const result = probe(join(directory, "source.encoded.mp4"));
    assert.equal(result.streams.length, 1);
    assert.equal(result.format.tags.title, undefined);
    assert.equal(Number(result.format.duration), 1);
});

test("invalid arguments and conflicting audio options fail before encoding", () => {
    for (const args of [
        [], ["-i", "missing.gif"], ["-i", directory],
        ["-i", gif, "--v:fps", "0"], ["-i", gif, "--v:fps", "25oops"],
        ["-i", gif, "--v:quality", "52"], ["-i", gif, "--v:rotate", "45"],
        ["-i", gif, "--a:channels", "1.5"], ["-i", gif, "--a:bitrate", "-1"],
        ["-i", gif, "--a:copy", "--a:none"],
        ["-i", gif, "--a:none", "--a:channels", "2"],
        ["-i", gif, "--a:copy", "--a:bitrate", "128"],
    ]) {
        const result = run(args);
        failure(result);
        assert.doesNotMatch(result.stdout, /ffmpeg -hide_banner/);
    }
});

test("FFmpeg errors propagate as a failed CLI exit", () => {
    const badInput = join(directory, "broken.gif");
    writeFileSync(badInput, "not a GIF");
    failure(run(["-i", badInput]));
});

test("missing FFmpeg produces an actionable error", () => {
    const result = run(["-i", gif, "-y"], { env: { ...process.env, PATH: directory } });
    failure(result);
    assert.match(result.stderr, /FFmpeg was not found/);
});

test("help and version work without an input file", () => {
    for (const option of ["--help", "--version"]) {
        const result = run([option]);
        assert.equal(result.status, 0, result.stderr);
        assert.ok(result.stdout.length > 0);
        assert.equal(result.stderr, "");
    }
});

test("output accepts relative paths with spaces and retains source mtime", () => {
    const folder = mkdtempSync(join(directory, "custom output "));
    const output = join(folder, "movie.mp4");
    const relative = output.slice(directory.length + 1);
    success(run(["-i", gif, "-o", relative]));
    assert.equal(probe(output).streams[0].codec_name, "h264");
    assert.equal(statSync(output).mtimeMs, statSync(gif).mtimeMs);
});

test("output accepts absolute paths and writes MP4 without a filename extension", () => {
    const output = join(directory, "custom-absolute");
    success(run(["-i", gif, "--output", output]));
    assert.match(probe(output).format.format_name, /mp4/);
});

test("custom output obeys overwrite protection", () => {
    const output = join(directory, "protected.mp4");
    writeFileSync(output, "keep me");
    failure(run(["-i", gif, "-o", output]));
    assert.equal(readFileSync(output, "utf8"), "keep me");
    success(run(["-i", gif, "-o", output, "-y"]));
    assert.equal(probe(output).streams[0].codec_name, "h264");
});

test("input cannot be overwritten directly or through hard links or symlinks", () => {
    const symlink = join(directory, "input-symlink.mp4");
    const hardlink = join(directory, "input-hardlink.mp4");
    symlinkSync(gif, symlink);
    linkSync(gif, hardlink);
    const original = readFileSync(gif);
    const modified = statSync(gif).mtimeMs;
    for (const output of [gif, symlink, hardlink]) {
        for (const mode of [[], ["--dry-run"]]) {
            const result = run(["-i", gif, "-o", output, "-y", ...mode]);
            failure(result);
            assert.match(result.stderr, /Input and output must be different files/);
        }
    }
    assert.deepEqual(readFileSync(gif), original);
    assert.equal(statSync(gif).mtimeMs, modified);
});

test("dry-run works without FFmpeg and leaves existing output untouched", () => {
    const output = join(directory, "dry-run-existing.mp4");
    writeFileSync(output, "keep this too");
    utimesSync(output, 1000, 1000);
    const files = readdirSync(directory);
    for (const overwrite of [[], ["-y"]]) {
        const result = run(["-i", gif, "-o", output, "--dry-run", ...overwrite], {
            env: { ...process.env, PATH: directory },
        });
        assert.equal(result.status, 0, result.stderr);
        assert.equal(result.stderr, "");
        assert.match(result.stdout, overwrite.length ? / -y / : / -n /);
        assert.equal(result.stdout.trim().split("\n").length, 1);
        assert.doesNotMatch(result.stdout, /Success!/);
    }
    assert.equal(statSync(output).mtimeMs, 1_000_000);
    assert.equal(readFileSync(output, "utf8"), "keep this too");
    assert.deepEqual(readdirSync(directory), files);
});

test("dry-run shell quoting round-trips paths containing quotes and shell syntax", () => {
    const output = join(directory, "quote ' $(touch injected-marker); video.mp4");
    const result = run(["-i", gif, "-o", output, "--dry-run"]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(existsSync(output), false);
    const executed = spawnSync("/bin/sh", ["-c", result.stdout], {
        cwd: directory, encoding: "utf8", timeout: 30_000,
    });
    assert.equal(executed.status, 0, executed.stderr);
    assert.equal(probe(output).streams[0].codec_name, "h264");
    assert.equal(existsSync(join(directory, "injected-marker")), false);
});

test("output paths are validated and missing directories are not created", () => {
    failure(run(["-i", gif, "-o", ""]));
    failure(run(["-i", gif, "-o", "   ", "--dry-run"]));
    const output = join(directory, "missing-parent", "out.mp4");
    const preview = run(["-i", gif, "-o", output, "--dry-run"]);
    assert.equal(preview.status, 0, preview.stderr);
    failure(run(["-i", gif, "-o", output]));
    assert.equal(existsSync(join(directory, "missing-parent")), false);
});

test("help works without input or FFmpeg and documents hardware and output options", () => {
    const result = run(["--help"], { env: { ...process.env, PATH: directory } });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, "");
    for (const option of ["--output", "--dry-run", "--v:encoder", "--v:device", "--profile", "--list-encoders"]) {
        assert.ok(result.stdout.includes(option), option);
    }
    assert.match(result.stdout, /Examples:/);
    assert.match(result.stdout, /only auto falls back/);
});

test("explicit hardware dry-runs require no FFmpeg and do not create output", () => {
    const output = join(directory, "gpu-preview.mp4");
    for (const backend of ["nvenc", "qsv", "vaapi", "amf", "videotoolbox"]) {
        const result = run(["-i", gif, "-o", output, "--v:encoder", backend, "--profile", "quality", "--dry-run"], {
            env: { ...process.env, PATH: directory },
        });
        assert.equal(result.status, 0, result.stderr);
        assert.match(result.stdout, new RegExp(`h264_${backend}`));
        assert.doesNotMatch(result.stdout, / -crf | -tune film /);
        assert.match(result.stderr, /not been probed/);
    }
    assert.equal(existsSync(output), false);
});

test("invalid hardware configurations fail before creating output", () => {
    for (const flags of [
        ["--v:encoder", "unknown"], ["--profile", "unknown"],
        ["--v:encoder", "auto", "--dry-run"], ["--list-encoders", "--dry-run"],
        ["--v:encoder", "vaapi", "--v:quality", "25"],
        ["--v:encoder", "nvenc", "--v:tune", "film"],
        ["--profile", "quality", "--v:preset", "slow"],
        ["--v:encoder", "auto", "--v:device", "1"],
        ["--v:encoder", "vaapi", "--v:device", "1"],
        ["--v:encoder", "amf", "--v:device", "1"],
    ]) {
        failure(run(["-i", gif, ...flags]));
    }
});

test("CPU profiles work and auto preserves explicitly requested x264 parameters", () => {
    const output = join(directory, "cpu-profile.mp4");
    success(run(["-i", gif, "-o", output, "--profile", "quality"]));
    const result = run(["-i", gif, "-o", output, "-y", "--v:encoder", "auto", "--v:quality", "0"]);
    success(result);
    assert.match(result.stderr, /preserve explicitly requested x264 settings/);
    assert.match(result.stdout, /-crf 0/);
});

test("failed encoding preserves an existing output and removes temporary files", () => {
    const output = join(directory, "keep-on-failure.mp4");
    writeFileSync(output, "original output");
    const before = readdirSync(directory);
    failure(run(["-i", gif, "-o", output, "-y", "--v:tune", "invalid-tune"]));
    assert.equal(readFileSync(output, "utf8"), "original output");
    assert.deepEqual(readdirSync(directory), before);
});

test("an unavailable explicit GPU fails without overwriting output or falling back", { skip: process.platform !== "linux" }, () => {
    const output = join(directory, "keep-on-gpu-failure.mp4");
    writeFileSync(output, "keep original");
    const result = run(["-i", gif, "-o", output, "-y", "--v:encoder", "vaapi", "--v:device", "/dev/dri/renderD999999"]);
    failure(result);
    assert.match(result.stderr, /Requested encoder vaapi is unavailable/);
    assert.doesNotMatch(result.stderr, /falling back to CPU/);
    assert.equal(readFileSync(output, "utf8"), "keep original");
    assert.equal(readdirSync(directory).some(name => name.startsWith(".encode-")), false);
});

test("auto retains 10-bit input on CPU instead of silently converting it to 8-bit", () => {
    const input = join(directory, "ten-bit.mkv");
    const output = join(directory, "ten-bit.mp4");
    ffmpeg(["-f", "lavfi", "-i", "testsrc2=size=64x48:rate=10", "-frames:v", "5",
        "-pix_fmt", "yuv420p10le", "-c:v", "ffv1", input]);
    const result = run(["-i", input, "-o", output, "--v:encoder", "auto"]);
    success(result);
    assert.match(result.stderr, /falling back to CPU/);
    assert.equal(probe(output).streams[0].pix_fmt, "yuv420p10le");
});

test("shared input/filter errors fail before hardware fallback", () => {
    const output = join(directory, "invalid-filter.mp4");
    const result = run(["-i", gif, "-o", output, "--v:encoder", "auto", "--v:scale", "not-a-scale"]);
    failure(result);
    assert.doesNotMatch(result.stderr, /falling back to CPU/);
    assert.equal(existsSync(output), false);
});

test("available hardware encodes real input with profiles, filters, audio and metadata", {
    skip: process.env.ENCODE_TEST_HARDWARE !== "1", timeout: 180_000,
}, async t => {
    const results = await prepareHardware({ listEncoders: true, "v:encoder": "cpu" }, { list: true });
    const available = results.filter(result => result.ok && result.backend !== "cpu");
    if (!available.length) {
        t.skip("No working hardware H.264 encoder on this machine");
        return;
    }
    for (const { backend, device } of available) {
        for (const profile of ["small", "balanced", "quality"]) {
            const output = join(directory, `${backend}-${profile}.mp4`);
            const result = run(["-i", video, "-o", output, "--v:encoder", backend,
                "--v:device", device, "--profile", profile, "--v:scale", "320:240",
                "--v:rotate", "90", "--v:fps", "20", "--a:copy"], { timeout: 60_000 });
            success(result);
            assert.match(result.stderr, new RegExp(`Encoder: ${backend}`));
            const info = probe(output);
            assert.equal(info.streams[0].width, 320);
            assert.equal(info.streams[0].height, 240);
            assert.equal(info.streams[0].avg_frame_rate, "20/1");
            assert.equal(info.streams[1].codec_name, "aac");
            assert.equal(info.format.tags.title, "Encode regression fixture");
            assert.ok(Math.abs(statSync(output).mtimeMs - statSync(video).mtimeMs) < 0.01);
            ffmpeg(["-xerror", "-i", output, "-f", "null", "-"]);
        }
    }
});
