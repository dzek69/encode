export const backends = {
    cpu: { codec: "libx264", platforms: ["linux", "darwin"] },
    nvenc: { codec: "h264_nvenc", platforms: ["linux"] },
    qsv: { codec: "h264_qsv", platforms: ["linux"] },
    vaapi: { codec: "h264_vaapi", platforms: ["linux"] },
    amf: { codec: "h264_amf", platforms: ["linux"] },
    videotoolbox: { codec: "h264_videotoolbox", platforms: ["darwin"] },
};

// These are backend-specific heuristics, not equivalent visual quality scores.
export const profiles = {
    small: { quantizer: 30, vtQuality: 45, vtBitrate: "3M" },
    balanced: { quantizer: 25, vtQuality: 60, vtBitrate: "6M" },
    quality: { quantizer: 20, vtQuality: 75, vtBitrate: "12M" },
};

export const encoderPlan = (backend, options, device = "auto", arch = process.arch) => {
    const profile = profiles[options.profile ?? "balanced"];
    const plan = { backend, device, inputArgs: [], videoArgs: ["-c:v", backends[backend].codec], filters: [] };
    if (backend === "cpu") {
        plan.videoArgs.push(
            "-crf", options.profile ? profile.quantizer : options["v:quality"] ?? 25,
            "-preset", options["v:preset"] ?? "slow", "-tune", options["v:tune"] ?? "film",
        );
        return plan;
    }
    plan.filters.push("format=nv12");
    if (backend === "nvenc") {
        plan.videoArgs.push("-gpu", device === "auto" ? "any" : device,
            "-preset", "p5", "-tune", "hq", "-rc", "vbr", "-cq", profile.quantizer, "-b:v", "0");
    }
    if (backend === "vaapi" || backend === "qsv") {
        const node = device === "auto" ? "/dev/dri/renderD128" : device;
        plan.device = node;
        plan.inputArgs.push("-init_hw_device", `vaapi=va:${node}`);
        if (backend === "qsv") {
            plan.inputArgs.push("-init_hw_device", "qsv=gpu@va", "-filter_hw_device", "gpu");
            plan.filters.push("hwupload=extra_hw_frames=64");
            plan.videoArgs.push("-preset", "medium", "-global_quality", profile.quantizer);
        }
        else {
            plan.inputArgs.push("-filter_hw_device", "va");
            plan.filters.push("hwupload");
            plan.videoArgs.push("-rc_mode", "CQP", "-qp", profile.quantizer);
        }
    }
    if (backend === "amf") {
        plan.videoArgs.push("-usage", "transcoding", "-quality", "quality", "-rc", "cqp",
            "-qp_i", profile.quantizer, "-qp_p", profile.quantizer, "-qp_b", profile.quantizer);
    }
    if (backend === "videotoolbox") {
        plan.videoArgs.push("-allow_sw", "0");
        // FFmpeg only supports VideoToolbox constant quality on Apple Silicon.
        plan.videoArgs.push(...(arch === "arm64" ? ["-q:v", profile.vtQuality] : ["-b:v", profile.vtBitrate]));
    }
    return plan;
};

export const hardwareInputIssue = stream => {
    if (["smpte2084", "arib-std-b67"].includes(stream.color_transfer)) {
        return "HDR input requires an explicit color-management workflow; using 8-bit hardware H.264 would lose HDR.";
    }
    if (stream.bitDepth > 8) {
        return `${stream.bitDepth}-bit input is not supported by these 8-bit hardware H.264 profiles.`;
    }
    return null;
};

// Keep selection separate from process execution so fallback policy can be tested without GPUs.
export const chooseEncoder = async (options, { candidates, check, warn = console.error }) => {
    const requested = options["v:encoder"];
    if (requested === "cpu" || (requested === "auto" && options.cpuOptions?.length)) {
        if (requested === "auto") {
            warn("Using CPU to preserve explicitly requested x264 settings.");
        }
        return encoderPlan("cpu", options);
    }
    for (const candidate of candidates) {
        const result = await check(candidate);
        if (result.ok) {
            return result.plan;
        }
        if (requested !== "auto") {
            // An explicit backend may still try its other devices before failing.
            continue;
        }
        warn(`${candidate.backend} (${candidate.device}): ${result.reason}`);
    }
    if (requested !== "auto") {
        throw new Error(`Requested encoder ${requested} is unavailable. Run --list-encoders -i <input> for details.`);
    }
    warn("No usable hardware encoder; falling back to CPU (libx264).");
    return encoderPlan("cpu", options);
};
