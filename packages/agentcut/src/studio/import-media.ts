import { constants } from "node:fs";
import { copyFile, mkdir, realpath, rename, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, extname, isAbsolute, join } from "node:path";
import { sniffFile } from "./download.js";
import { projectDir, StudioError, uniquePath } from "./projects.js";
import { ensureFfmpeg, MEDIA_INPUT_ONLY, probeSize, run } from "./references.js";
import { slugName } from "./voice.js";
import type { WorkspacePaths } from "./workspace.js";

const FOLDERS = { video: "video", audio: "music", image: "images" } as const;

export interface LocalMedia {
  file: string;
  /** The file's name without its extension. */
  name: string;
  kind: keyof typeof FOLDERS;
  ext: string;
}

/** A media file on this computer, recognised by its contents (never by its name). */
export async function localMedia(raw: unknown): Promise<LocalMedia> {
  const typed = String(raw ?? "").trim().replace(/^~(?=[\\/])/, homedir());
  if (!isAbsolute(typed)) throw new StudioError("Give the file's full path.", "bad_input");
  const file = await realpath(typed).catch(() => {
    throw new StudioError(`There is no file at ${typed}.`, "not_found");
  });
  if (!(await stat(file)).isFile()) throw new StudioError(`${typed} is not a file.`, "bad_input");
  const media = sniffFile(file);
  if (!media || !(media.kind in FOLDERS)) throw new StudioError("Only video, audio and image files can be imported.", "bad_input");
  return { file, name: basename(typed, extname(typed)), kind: media.kind as LocalMedia["kind"], ext: media.ext };
}

/** Size, length and frame rate, for a project that fits the footage. */
export async function probeFootage(file: string) {
  const ffmpeg = await ensureFfmpeg();
  const [size, info] = await Promise.all([
    probeSize(ffmpeg, file),
    run(ffmpeg, ["-hide_banner", ...MEDIA_INPUT_ONLY, "-i", file], { timeoutMs: 30_000 }),
  ]);
  const time = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(info.stderr);
  const seconds = time ? Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3]) : 0;
  if (!size || !seconds) throw new StudioError("This video can't be read. Try converting it to MP4.", "bad_input");
  const rate = Math.round(Number(/Video:[^\n]*?([\d.]+) fps/.exec(info.stderr)?.[1]) || 30);
  const fps = Math.min(60, Math.max(1, rate));
  return { ...size, fps, durationInFrames: Math.max(1, Math.round(seconds * fps)) };
}

/** Copy into the project. The original stays where it is and nothing is overwritten. */
export async function copyIntoProject(paths: WorkspacePaths, slug: string, media: LocalMedia, wanted?: string) {
  const rel = wanted ?? `assets/${FOLDERS[media.kind]}/${slugName(media.name) || media.kind}.${media.ext}`;
  const target = uniquePath(join(projectDir(paths, slug), rel));
  const part = `${target}.part`;
  await mkdir(dirname(target), { recursive: true });
  try {
    await copyFile(media.file, part, constants.COPYFILE_FICLONE);
    await rename(part, target);
  } catch (error) {
    await rm(part, { force: true });
    throw error;
  }
  return `${dirname(rel).replaceAll("\\", "/")}/${basename(target)}`;
}
