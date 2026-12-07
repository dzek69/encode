import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { backends, chooseEncoder, encoderPlan, hardwareInputIssue } from "./encoders.mjs";
import { buildFfmpegArgs, videoFilters } from "./ffmpeg.mjs";
import { capture } from "./process.mjs";

const reason = error => (error.cause?.killed ? error.message : error.cause?.stderr || error.message)
    .trim().split("\n").slice(0, 2).join("; ").replace(/\[[^\]]* @ 0x[0-9a-f]+\]\s*/g, "").slice(0, 400);

export const candidatesFor = async (options, platform = process.platform) => {
    const requested = options["v:encoder"];
    const names = options.listEncoders && (!options.encoderExplicit || requested === "auto") ? Object.keys(backends)
        : requested === "auto" ? Object.keys(backends).filter(name => name !== "cpu" && backends[name].platforms.includes(platform))
            : [requested];
    const needsNodes = names.some(name => ["qsv", "vaapi"].includes(name)) &&
        (!options["v:device"] || options["v:device"] === "auto");
    const nodes = (needsNodes ? await readdir("/dev/dri").catch(error => {
        if (!["ENOENT", "EACCES", "EPERM"].includes(error.code)) {
            throw error;
        }
        return [];
    }) : []).filter(name => /^renderD\d+$/.test(name)).sort().map(name => `/dev/dri/${name}`);
    return names.flatMap(backend => {
        const device = options["v:device"] ?? "auto";
        const devices = ["qsv", "vaapi"].includes(backend) && device === "auto" && nodes.length ? nodes : [device];
        return devices.map(device => ({ backend, device }));
    });
};

const inspectInput = async options => {
    if (!options.input) {
        return { index: 0, width: 1280, height: 720, pix_fmt: "yuv420p", bitDepth: 8 };
    }
    const { stdout } = await capture("ffprobe", ["-v", "error", "-show_streams", "-show_pixel_formats", "-of", "json", options.input]);
    const data = JSON.parse(stdout);
    const stream = data.streams.filter(item => item.codec_type === "video" && !item.disposition?.attached_pic)
        .sort((a, b) => b.width * b.height - a.width * a.height)[0];
    if (!stream) {
        throw new Error("Input has no video stream.");
    }
    const format = data.pixel_formats.find(item => item.name === stream.pix_fmt);
    stream.bitDepth = Math.max(Number(stream.bits_per_raw_sample) || 0, ...(format?.components ?? []).map(item => item.bit_depth));
    // Fail on shared input/filter errors before considering hardware fallback.
    const filters = videoFilters(options);
    const { stdout: progress } = await capture("ffmpeg", [
        "-v", "error", "-nostdin", "-i", options.input, "-map", `0:${stream.index}`,
        ...(filters.length ? ["-vf", filters.join(",")] : []),
        ...(options.from ? ["-ss", options.from] : []),
        ...(options.to ? ["-to", options.to] : []),
        "-frames:v", "1", "-an", "-progress", "pipe:1", "-f", "null", "-",
    ]);
    if (!/frame=\s*[1-9]\d*/.test(progress)) {
        throw new Error("No video frames in the selected time range.");
    }
    return stream;
};

export const prepareHardware = async (options, { list = false } = {}) => {
    const source = await inspectInput(options);
    const { stdout: encoders } = await capture("ffmpeg", ["-hide_banner", "-encoders"]);
    const available = new Set([...encoders.matchAll(/^\s*V\S*\s+(\S+)/gm)].map(match => match[1]));
    const directory = await mkdtemp(join(tmpdir(), "encode-probe-"));
    const probeOptions = options.input ? options : {
        ...options, input: "testsrc2=size=1280x720:rate=30", synthetic: true,
    };
    const results = [];
    try {
        const candidates = await candidatesFor(options);
        const check = async candidate => {
            const { backend, device } = candidate;
            const plan = { ...encoderPlan(backend, options, device), streamIndex: source.index };
            let issue;
            if (!backends[backend].platforms.includes(process.platform)) {
                issue = `requires ${backends[backend].platforms.join(" or ")}`;
            }
            else if (!available.has(backends[backend].codec)) {
                issue = `${backends[backend].codec} is not included in this FFmpeg build`;
            }
            else if (backend !== "cpu") {
                issue = hardwareInputIssue(source);
            }
            if (!issue) {
                try {
                    const output = join(directory, "sample.mp4");
                    const args = buildFfmpegArgs(probeOptions, output, plan, { probe: true });
                    await capture("ffmpeg", ["-v", "error", "-nostdin", ...args]);
                    const { stdout } = await capture("ffprobe", ["-v", "error", "-show_streams", "-of", "json", output]);
                    const encoded = JSON.parse(stdout).streams.find(item => item.codec_type === "video");
                    if (!encoded || !(Number(encoded.nb_frames) > 0)) {
                        throw new Error("Encoder produced no video frames.");
                    }
                }
                catch (error) {
                    if (error.cause?.code === "ENOENT" || /No space left|Permission denied.*sample\.mp4|Read-only file system/.test(error.message)) {
                        throw error;
                    }
                    issue = reason(error);
                }
            }
            const result = { ...candidate, ok: !issue, reason: issue, plan };
            results.push(result);
            return result;
        };
        if (list) {
            for (const candidate of candidates) {
                await check(candidate);
            }
            return results;
        }
        const plan = await chooseEncoder(options, { candidates, check });
        plan.streamIndex = source.index;
        return plan;
    }
    catch (error) {
        const failed = results.filter(result => !result.ok).map(result => `${result.backend} (${result.device}): ${result.reason}`);
        if (failed.length && options["v:encoder"] !== "auto") {
            error.message += `\n${failed.join("\n")}`;
        }
        throw error;
    }
    finally {
        await rm(directory, { recursive: true, force: true });
    }
};
