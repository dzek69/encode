export const videoFilters = options => {
    const filters = [...(options["v:rotate"] ?? [])];
    if (options["v:scale"]) {
        filters.push(`scale=${options["v:scale"]}`);
    }
    return filters;
};

export const buildFfmpegArgs = (options, output, encoder, { probe = false } = {}) => {
    const args = [
        "-hide_banner",
        "-nostdin",
        options.overwrite || probe ? "-y" : "-n",
        ...(encoder?.inputArgs ?? []),
        ...(options.synthetic ? ["-f", "lavfi"] : []),
        "-i", options.input,
        ...(encoder?.videoArgs ?? [
            "-c:v", "libx264", "-preset", options["v:preset"],
            "-crf", options["v:quality"], "-tune", options["v:tune"],
        ]),
    ];
    if (encoder?.streamIndex !== undefined) {
        args.push("-map", `0:${encoder.streamIndex}`);
        if (!probe) {
            args.push("-map", "0:a:0?");
        }
    }
    const filters = [...videoFilters(options), ...(encoder?.filters ?? [])];
    if (filters.length) {
        args.push("-vf", filters.join(","));
    }

    if (options["v:fps"]) {
        args.push("-r", options["v:fps"], "-fps_mode", "cfr");
    }
    else {
        args.push("-fps_mode", "vfr");
    }

    if (probe) {
        args.push("-an", "-frames:v", "8");
    }
    else if (options["a:copy"]) {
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
        "-map_metadata", options.meta ? "0" : "-1",
        "-movflags", options.meta ? "+faststart+use_metadata_tags" : "+faststart",
        "-f", "mp4",
        output,
    );
    return args.map(String);
};
