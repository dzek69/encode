import { Command, InvalidArgumentError, Option } from "commander";
import { accessSync, readFileSync, statSync } from "node:fs";

const packageJson = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

const numeric = (value, { min = 0, max = Infinity, integer = false } = {}) => {
    const number = Number(value);
    if (!value.trim() || !Number.isFinite(number) || number < min || number > max ||
        (integer && !Number.isInteger(number))) {
        throw new InvalidArgumentError(`Invalid number: ${value}`);
    }
    return number;
};

const positive = value => {
    const number = numeric(value);
    if (number <= 0) {
        throw new InvalidArgumentError("Must be greater than zero.");
    }
    return number;
};

const rotateMap = {
    "90": ["transpose=1"],
    "180": ["transpose=2", "transpose=2"],
    "270": ["transpose=2"],
    "-90": ["transpose=2"],
};

const rotate = value => {
    if (!Object.hasOwn(rotateMap, value)) {
        throw new InvalidArgumentError(`Rotation ${value} is incorrect. Use 90, 180, 270 or -90.`);
    }
    return rotateMap[value];
};

const filePath = value => {
    try {
        accessSync(value);
        if (!statSync(value).isFile()) {
            throw new Error("Not a file");
        }
        return value;
    }
    catch {
        throw new InvalidArgumentError(`File ${value} doesn't exist or is inaccessible.`);
    }
};

const cmd = (argv = process.argv) => {
    const program = new Command();
    program.name("encode")
        .description("Encode a video or GIF as H.264 MP4 using FFmpeg.")
        .version(packageJson.version, "-v, --version")
        .requiredOption("-i, --input <path>", "source file to encode", filePath)
        .option("-o, --output <path>", "output file path (always MP4)", value => {
            if (!value.trim()) {
                throw new InvalidArgumentError("Output path must not be empty.");
            }
            return value;
        })
        .option("--dry-run", "print the FFmpeg command without running it or writing files")
        .option("--v:quality <number>", "video quality (0-51; 0 is lossless)",
            value => numeric(value, { max: 51 }), 25)
        .option("--v:fps <number>", "output video framerate", positive)
        .option("--v:rotate <degrees>", "rotate video by 90, 180, 270 or -90 degrees", rotate)
        .option("--v:scale <size>", "FFmpeg scale expression, e.g. 1280:720, 1280:-1 or -1:720")
        .option("--v:preset <preset>", "x264 encoding preset", "slow")
        .option("--v:tune <tune>", "x264 tuning preset", "film")
        .addOption(new Option("--a:copy", "copy source audio")
            .conflicts(["a:none", "a:channels", "a:bitrate"]))
        .addOption(new Option("--a:none", "disable audio")
            .conflicts(["a:channels", "a:bitrate"]))
        .option("--a:channels <number>", "audio channel count",
            value => numeric(value, { min: 1, integer: true }))
        .option("--a:bitrate <number>", "audio bitrate in kbps", value => `${positive(value)}k`)
        .option("--from <time>", "start time (seconds or HH:MM:SS)")
        .option("--to <time>", "end time (seconds or HH:MM:SS)")
        .option("--no-meta", "skip copying source metadata")
        .option("-y, --overwrite", "overwrite the encoded file if it already exists")
        .parse(argv);

    return program.opts();
};

export default cmd;
