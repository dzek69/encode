import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";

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
