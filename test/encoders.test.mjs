import assert from "node:assert/strict";
import { test } from "node:test";
import { backends, chooseEncoder, encoderPlan, hardwareInputIssue } from "../src/encoders.mjs";
import { buildFfmpegArgs } from "../src/ffmpeg.mjs";

test("hardware commands never inherit x264 CRF/tune and keep user filters before upload", () => {
    const options = { input: "input.gif", "v:quality": 25, "v:preset": "slow", "v:tune": "film",
        "v:rotate": ["transpose=1"], "v:scale": "1280:-2" };
    for (const name of Object.keys(backends).filter(name => name !== "cpu")) {
        const args = buildFfmpegArgs(options, "output.mp4", encoderPlan(name, options));
        assert.ok(!args.includes("-crf"), name);
        assert.ok(!args.includes("film"), name);
        assert.ok(!args.includes("libx264"), name);
        assert.match(args[args.indexOf("-vf") + 1], /^transpose=1,scale=1280:-2,format=nv12/);
    }
});

test("CPU keeps lossless and explicit settings, profiles select distinct quality targets", () => {
    const options = { "v:quality": 0, "v:preset": "veryslow", "v:tune": "animation" };
    const { videoArgs } = encoderPlan("cpu", options);
    assert.equal(videoArgs[videoArgs.indexOf("-crf") + 1], 0);
    assert.ok(videoArgs.includes("veryslow"));
    assert.ok(videoArgs.includes("animation"));
    const targets = ["small", "balanced", "quality"].map(profile => {
        const { videoArgs } = encoderPlan("cpu", { profile });
        return videoArgs[videoArgs.indexOf("-crf") + 1];
    });
    assert.ok(targets[0] > targets[1] && targets[1] > targets[2]);
});

test("VideoToolbox requires hardware and uses bitrate on Intel Macs", () => {
    for (const arch of ["arm64", "x64"]) {
        const { videoArgs } = encoderPlan("videotoolbox", {}, "auto", arch);
        assert.equal(videoArgs[videoArgs.indexOf("-allow_sw") + 1], "0");
        assert.ok(videoArgs.includes(arch === "arm64" ? "-q:v" : "-b:v"));
        assert.ok(!videoArgs.includes(arch === "arm64" ? "-b:v" : "-q:v"));
    }
});

test("device choice reaches the matching backend without shell evaluation", () => {
    const nvenc = encoderPlan("nvenc", {}, "2");
    assert.equal(nvenc.videoArgs[nvenc.videoArgs.indexOf("-gpu") + 1], "2");
    for (const name of ["qsv", "vaapi"]) {
        const plan = encoderPlan(name, {}, "/dev/dri/renderD129");
        assert.ok(plan.inputArgs.includes("vaapi=va:/dev/dri/renderD129"));
    }
});

test("auto tries other devices, selects the first working candidate, and stops probing", async () => {
    const candidates = [
        { backend: "qsv", device: "first" }, { backend: "qsv", device: "second" },
        { backend: "vaapi", device: "third" },
    ];
    const checked = [];
    const warnings = [];
    const plan = await chooseEncoder({ "v:encoder": "auto" }, {
        candidates, warn: message => warnings.push(message),
        check: async candidate => {
            checked.push(candidate.device);
            return { ok: candidate.device === "second", plan: candidate, reason: "not supported" };
        },
    });
    assert.deepEqual(checked, ["first", "second"]);
    assert.equal(plan.device, "second");
    assert.equal(warnings.length, 1);
});

test("only auto falls back to CPU; requested backend failures stay errors", async () => {
    const checks = {
        candidates: [{ backend: "nvenc", device: "auto" }],
        check: async () => ({ ok: false, reason: "missing driver" }),
        warn: () => {},
    };
    const plan = await chooseEncoder({ "v:encoder": "auto", profile: "quality" }, checks);
    assert.equal(plan.backend, "cpu");
    assert.equal(plan.videoArgs[plan.videoArgs.indexOf("-crf") + 1], 20);
    await assert.rejects(chooseEncoder({ "v:encoder": "nvenc" }, checks), /unavailable/);
});

test("shared execution failures abort selection instead of triggering fallback", async () => {
    await assert.rejects(chooseEncoder({ "v:encoder": "auto" }, {
        candidates: [{ backend: "nvenc", device: "auto" }],
        check: async () => { throw new Error("No space left on device"); },
    }), /No space left/);
});

test("explicit CPU settings in auto mode are never silently translated to hardware", async () => {
    const plan = await chooseEncoder({ "v:encoder": "auto", cpuOptions: ["v:quality"], "v:quality": 0 }, {
        candidates: [], check: () => assert.fail("must not probe"), warn: () => {},
    });
    assert.equal(plan.backend, "cpu");
    assert.equal(plan.videoArgs[plan.videoArgs.indexOf("-crf") + 1], 0);
});

test("HDR and high bit depth are rejected by 8-bit hardware profiles", () => {
    assert.match(hardwareInputIssue({ color_transfer: "smpte2084", bitDepth: 10 }), /HDR/);
    assert.match(hardwareInputIssue({ color_transfer: "arib-std-b67", bitDepth: 10 }), /HDR/);
    assert.match(hardwareInputIssue({ bitDepth: 10 }), /10-bit/);
    assert.equal(hardwareInputIssue({ bitDepth: 8 }), null);
});
