export const buildFfmpegArgs = (options, output) => {
    const args = [
        "-hide_banner",
        options.overwrite ? "-y" : "-n",
        "-i", options.input,
        "-c:v", "libx264",
        "-preset", options["v:preset"],
        "-crf", options["v:quality"],
    ];
    const filters = [...(options["v:rotate"] ?? [])];
    if (options["v:scale"]) {
        filters.push(`scale=${options["v:scale"]}`);
    }
    if (filters.length) {
        args.push("-vf", filters.join(","));
    }

    if (options["v:fps"]) {
        args.push("-r", options["v:fps"], "-fps_mode", "cfr");
    }
    else {
        args.push("-fps_mode", "vfr");
    }

    if (options["a:copy"]) {
        args.push("-c:a", "copy");
    }
    else if (options["a:none"]) {
        args.push("-an");
    }
    else {
        args.push("-c:a", "aac");
        if (options["a:channels"]) {
            args.push("-ac", options["a:channels"]);
        }
        if (options["a:bitrate"]) {
            args.push("-b:a", options["a:bitrate"]);
        }
    }

    if (options.from) {
        args.push("-ss", options.from);
    }
    if (options.to) {
        args.push("-to", options.to);
    }

    args.push(
        "-tune", options["v:tune"],
        "-map_metadata", options.meta ? "0" : "-1",
        "-movflags", options.meta ? "+faststart+use_metadata_tags" : "+faststart",
        "-f", "mp4",
        output,
    );
    return args.map(String);
};
