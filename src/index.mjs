#!/usr/bin/env node

import path from "node:path";
import { spawn } from "node:child_process";
import { lstat, stat, utimes } from "node:fs/promises";
import { styleText } from "node:util";
import pretty from "pretty-bytes";

import cmd from "./cmd.mjs";
import { buildFfmpegArgs } from "./ffmpeg.mjs";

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
    const args = buildFfmpegArgs(options, output);
    if (options.dryRun) {
        printCommand(args);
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
    printCommand(args);
    await encode(args);
    const result = await stat(output);
    await utimes(output, result.atime, source.mtime);
    sizeDiff(source.size, result.size);
    console.info("\nSuccess!");
};

try {
    await main();
}
catch (error) {
    console.error(`\nError: ${error.message}`);
    process.exitCode = 1;
}
