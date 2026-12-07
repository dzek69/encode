#!/usr/bin/env node

import path from "node:path";
import { spawn } from "node:child_process";
import { link, lstat, mkdtemp, rename, rm, stat, utimes } from "node:fs/promises";
import { styleText } from "node:util";
import pretty from "pretty-bytes";

import cmd from "./cmd.mjs";
import { buildFfmpegArgs } from "./ffmpeg.mjs";
import { encoderPlan } from "./encoders.mjs";
import { prepareHardware } from "./hardware.mjs";

const printCommand = args => {
    const command = ["ffmpeg", ...args].map(arg => /^[\w./:=+,-]+$/.test(arg)
        ? arg : `'${arg.replaceAll("'", "'\\''")}'`).join(" ");
    console.info(styleText("green", command));
};

const encode = (args) => new Promise((resolve, reject) => {
    const ff = spawn("ffmpeg", args, { stdio: ["ignore", "inherit", "inherit"] });
    ff.once("error", error => {
        reject(error.code === "ENOENT"
            ? new Error("FFmpeg was not found. Install ffmpeg and make sure it is in PATH.")
            : error);
    });
    ff.once("close", (code, signal) => {
        if (code === 0) {
            resolve();
        }
        else {
            reject(new Error(signal ? `FFmpeg stopped by signal ${signal}.` : `FFmpeg exited with code ${code}.`));
        }
    });
});

const sizeDiff = (oldSize, newSize) => {
    const diff = oldSize - newSize;
    console.info("");
    console.info(`Old file size: ${pretty(oldSize)}`);
    console.info(`New file size: ${pretty(newSize)}`);
    if (diff > 0) {
        console.info("You have saved", pretty(diff));
    }
    else if (diff < 0) {
        console.info("New file is larger by", pretty(-diff));
    }
    else {
        console.info("File sizes are exactly the same! Amazing!");
    }
};

const main = async () => {
    const options = cmd();
    if (options.listEncoders) {
        const results = await prepareHardware(options, { list: true });
        console.info("H.264 encoder probes (availability depends on input, profile and driver):");
        for (const result of results) {
            console.info(`${result.backend} [${result.plan.device}]: ${result.ok ? "available" : result.reason}`);
        }
        return;
    }
    const output = path.resolve(options.output ?? `${path.parse(options.input).name}.encoded.mp4`);
    const source = await stat(options.input);
    const existingFile = await stat(output).catch(error => {
        if (error.code !== "ENOENT") {
            throw error;
        }
    });
    if (existingFile && existingFile.dev === source.dev && existingFile.ino === source.ino) {
        throw new Error("Input and output must be different files.");
    }
    if (options.dryRun) {
        const plan = encoderPlan(options["v:encoder"], options, options["v:device"]);
        if (plan.backend !== "cpu") {
            console.error("Hardware preview only: device, input compatibility and encoder availability have not been probed.");
        }
        printCommand(buildFfmpegArgs(options, output, plan));
        return;
    }
    // Some FFmpeg versions exit successfully when -n refuses an existing file.
    if (!options.overwrite) {
        const existing = await lstat(output).catch(error => {
            if (error.code !== "ENOENT") {
                throw error;
            }
        });
        if (existing) {
            throw new Error(`Output already exists: ${output}. Use --overwrite to replace it.`);
        }
    }
    // Encode beside the destination, then publish only a completed file. This also
    // keeps an existing output intact when encoding or hardware initialization fails.
    const directory = await mkdtemp(path.join(path.dirname(output), ".encode-"));
    try {
        const useCPU = options["v:encoder"] === "cpu" ||
            (options["v:encoder"] === "auto" && options.cpuOptions.length);
        const plan = useCPU ? encoderPlan("cpu", options) : await prepareHardware(options);
        if (options["v:encoder"] === "auto" && options.cpuOptions.length) {
            console.error("Using CPU to preserve explicitly requested x264 settings.");
        }
        console.error(`Encoder: ${plan.backend}${plan.backend === "cpu" ? "" : ` (${plan.device}), 8-bit 4:2:0 H.264`}`);
        const temporary = path.join(directory, "output.mp4");
        const args = buildFfmpegArgs(options, temporary, plan);
        printCommand(args);
        await encode(args);
        const result = await stat(temporary);
        await utimes(temporary, result.atimeMs / 1000, source.mtimeMs / 1000);
        if (options.overwrite) {
            await rename(temporary, output);
        }
        else {
            // link() fails atomically if another process creates the output after our check.
            await link(temporary, output);
        }
        sizeDiff(source.size, result.size);
        console.info(`\nOutput: ${output}\nSuccess!`);
    }
    finally {
        await rm(directory, { recursive: true, force: true });
    }
};

try {
    await main();
}
catch (error) {
    console.error(`\nError: ${error.message}`);
    process.exitCode = 1;
}
