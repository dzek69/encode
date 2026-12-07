import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

export const capture = async (command, args, { timeout = 15_000 } = {}) => {
    try {
        return await exec(command, args.map(String), {
            encoding: "utf8", timeout, killSignal: "SIGKILL", maxBuffer: 4 * 1024 * 1024,
        });
    }
    catch (error) {
        if (error.code === "ENOENT") {
            throw new Error(`${command === "ffmpeg" ? "FFmpeg" : command} was not found. Install ffmpeg and make sure it is in PATH.`, { cause: error });
        }
        const detail = error.killed ? `timed out after ${timeout / 1000}s` : error.stderr?.trim().slice(-3000);
        throw new Error(`${command} failed: ${detail || error.message}`, { cause: error });
    }
};
