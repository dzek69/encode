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
        .option("-i, --input <path>", "source file to encode (required except for --list-encoders)", filePath)
        .addOption(new Option("--v:encoder <name>", "H.264 encoder; auto tries hardware then CPU")
            .choices(["cpu", "auto", "nvenc", "qsv", "vaapi", "amf", "videotoolbox"]).default("cpu"))
        .option("--v:device <device>", "GPU: NVENC index or VAAPI/QSV render-node path", "auto")
        .addOption(new Option("--profile <name>", "portable size/quality profile (hardware default: balanced)")
            .choices(["small", "balanced", "quality"]).conflicts(["v:quality", "v:preset", "v:tune"]))
        .option("--list-encoders", "test encoders and show availability; optionally test against -i")
        .option("-o, --output <path>", "output file path (always MP4)", value => {
            if (!value.trim()) {
                throw new InvalidArgumentError("Output path must not be empty.");
            }
            return value;
        })
        .option("--dry-run", "print the FFmpeg command without running it or writing files")
        .option("--v:quality <number>", "CPU/x264 CRF (0-51; 0 is lossless)",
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
        .addHelpText("after", `
Examples:
  encode -i video.mov -o video.mp4
  encode -i video.mov --v:encoder auto --profile balanced
  encode -i video.mov --v:encoder vaapi --v:device /dev/dri/renderD128
  encode --list-encoders
  encode -i video.mov --v:encoder nvenc --dry-run

Hardware encoding uses 8-bit 4:2:0 H.264; decoding and filters run on CPU.
An explicit hardware encoder must work; only auto falls back to CPU.
--dry-run never starts FFmpeg: select an explicit encoder (auto requires probing).
--v:quality, --v:preset and --v:tune are CPU-only; use --profile for hardware.
`)
        .parse(argv);

    const options = program.opts();
    options.encoderExplicit = program.getOptionValueSource("v:encoder") === "cli";
    options.cpuOptions = ["v:quality", "v:preset", "v:tune"]
        .filter(name => program.getOptionValueSource(name) === "cli");
    if (!options.input && !options.listEncoders) {
        program.error("required option '-i, --input <path>' missing");
    }
    if (options.listEncoders && options.cpuOptions.length) {
        program.error("Use --profile with --list-encoders; x264-specific settings cannot apply to all encoders.");
    }
    if (options.cpuOptions.length && !["cpu", "auto"].includes(options["v:encoder"])) {
        program.error("--v:quality, --v:preset and --v:tune require the CPU encoder. Use --profile for hardware.");
    }
    if (options.dryRun && (options["v:encoder"] === "auto" || options.listEncoders)) {
        program.error("--dry-run requires an explicit encoder and cannot be combined with --list-encoders (probing runs FFmpeg).");
    }
    if (options["v:device"] !== "auto") {
        const backend = options["v:encoder"];
        const device = options["v:device"];
        if (!(backend === "nvenc" && /^\d+$/.test(device)) &&
            !(["vaapi", "qsv"].includes(backend) && /^\/dev\/dri\/renderD\d+$/.test(device))) {
            program.error("--v:device requires nvenc with a numeric index, or vaapi/qsv with /dev/dri/renderD<number>.");
        }
    }
    return options;
};

export default cmd;
