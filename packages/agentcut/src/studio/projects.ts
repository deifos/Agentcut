import { createHash } from "node:crypto";
import { readRenderDuration } from "./render-metadata.js";
import { componentCatalog, styleIds } from "./components.js";
import {
  existsSync,
  mkdirSync,
  lstatSync,
  realpathSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import {
  parseLayers,
  parseProject,
  type StudioLayers,
  type StudioProject,
  type ValidationIssue,
} from "./schema.js";
import type { WorkspacePaths } from "./workspace.js";

export const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SCENE_FILE = /^([A-Za-z_][A-Za-z0-9_]*)\.(tsx|ts|jsx|js)$/;

export class StudioError extends Error {
  constructor(
    message: string,
    readonly code: string = "studio_error",
  ) {
    super(message);
  }
}

export function assertSlug(slug: unknown): string {
  if (typeof slug !== "string" || !SLUG_PATTERN.test(slug)) {
    throw new StudioError(`Invalid project slug "${String(slug)}". Use lowercase letters, digits and dashes.`, "bad_slug");
  }
  return slug;
}

export function slugify(name: string) {
  const base = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return base || "video";
}

/** Resolve `rel` inside `root`; throws if it escapes. */
export function safeJoin(root: string, rel: string) {
  const cleaned = rel.replace(/\\/g, "/").replace(/^\/+/, "");
  if (cleaned.split("/").some((part) => part === "..")) {
    throw new StudioError("Path escapes the project folder.", "bad_path");
  }
  const full = resolve(root, cleaned);
  const rootResolved = resolve(root);
  if (full !== rootResolved && !full.startsWith(rootResolved + sep)) {
    throw new StudioError("Path escapes the project folder.", "bad_path");
  }
  // Check existing ancestors too: an assets junction must not expose or
  // overwrite files outside the project. Missing leaves are valid uploads.
  let ancestor = full;
  while (!existsSync(ancestor)) {
    try {
      if (lstatSync(ancestor).isSymbolicLink()) {
        throw new StudioError("Broken link in project path.", "bad_path");
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    if (ancestor === rootResolved) return full;
    ancestor = dirname(ancestor);
  }
  const realRoot = realpathSync(rootResolved);
  const realAncestor = realpathSync(ancestor);
  const relativeAncestor = relative(realRoot, realAncestor);
  if (relativeAncestor === ".." || relativeAncestor.startsWith(`..${sep}`) || resolve(realRoot, relativeAncestor) !== realAncestor) {
    throw new StudioError("Path escapes the project folder through a link.", "bad_path");
  }
  return full;
}

export function hashText(text: string) {
  return createHash("sha1").update(text).digest("hex").slice(0, 16);
}

function readText(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

export function atomicWrite(path: string, contents: string | Buffer) {
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, contents);
  renameSync(tmp, path);
}

export function projectDir(paths: WorkspacePaths, slug: string) {
  return safeJoin(paths.projects, assertSlug(slug));
}

export function listSceneNames(dir: string): string[] {
  try {
    return readdirSync(join(dir, "scenes"))
      .map((name) => SCENE_FILE.exec(name)?.[1])
      .filter((name): name is string => Boolean(name))
      .sort();
  } catch {
    return [];
  }
}

export interface CanvasMembership {
  group: string;
  clip: string;
  version: string;
  workspace?: boolean;
  origins: Record<string, string>;
}

const smallFiles = new Map<string, { mtimeMs: number; ctimeMs: number; size: number; text: string }>();

/**
 * A small file's text, read again only when the file changed. The project list and the canvas go through
 * every project many times while the agent works, and on a busy disk opening a file costs far more than
 * asking whether it changed.
 */
function unchangedFile(path: string): { text: string; mtimeMs: number } | null {
  // A file that is locked or cannot be reached counts as missing: one such project must not fail the list.
  try {
    const stat = statSync(path, { throwIfNoEntry: false });
    if (!stat?.isFile()) {
      smallFiles.delete(path);
      return null;
    }
    const known = smallFiles.get(path);
    if (known && known.mtimeMs === stat.mtimeMs && known.ctimeMs === stat.ctimeMs && known.size === stat.size) return known;
    const text = readFileSync(path, "utf8");
    const file = { mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs, size: stat.size, text };
    smallFiles.set(path, file);
    return file;
  } catch {
    smallFiles.delete(path);
    return null;
  }
}

function unchangedText(path: string): string | null {
  return unchangedFile(path)?.text ?? null;
}

export function readCanvasMembership(dir: string, slug: string): CanvasMembership {
  const path = safeJoin(dir, ".studio/canvas.json");
  if (!existsSync(path)) return { group: slug, clip: slug, version: "Original", origins: {}, workspace: true };
  const value = JSON.parse(readFileSync(path, "utf8"));
  if (!value || typeof value.group !== "string" || typeof value.clip !== "string" || !SLUG_PATTERN.test(value.clip) || typeof value.version !== "string" ||
      !value.origins || typeof value.origins !== "object" || Array.isArray(value.origins) ||
      !Object.values(value.origins).every(origin => typeof origin === "string")) {
    throw new StudioError("Invalid clip canvas metadata.", "invalid");
  }
  return value;
}

const scannedMemberships = new Map<string, { mtimeMs: number; ctimeMs: number; size: number; value: CanvasMembership }>();

/**
 * readCanvasMembership for going through every project, which the project list and the canvas do many times
 * while the agent works. The link check in safeJoin walks every folder of the path, so this one repeats it
 * only for a canvas file that changed since it last passed. A project with no canvas file has nothing to
 * read: it is a canvas of its own.
 */
export function scanCanvasMembership(paths: WorkspacePaths, slug: string): CanvasMembership {
  const path = join(paths.projects, slug, ".studio", "canvas.json");
  const stat = statSync(path, { throwIfNoEntry: false });
  if (!stat) {
    scannedMemberships.delete(path);
    return { group: slug, clip: slug, version: "Original", origins: {}, workspace: true };
  }
  let known = scannedMemberships.get(path);
  if (!known || known.mtimeMs !== stat.mtimeMs || known.ctimeMs !== stat.ctimeMs || known.size !== stat.size) {
    scannedMemberships.delete(path);
    known = { mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs, size: stat.size, value: readCanvasMembership(projectDir(paths, slug), slug) };
    scannedMemberships.set(path, known);
  }
  return { ...known.value, origins: { ...known.value.origins } };
}

export interface ProjectSummary {
  canvasVersion?: string;
  slug: string;
  name: string;
  updatedAt: number;
  createdAt?: number;
  folderDate?: string;
  durationInFrames?: number;
  fps?: number;
}

function assertFolderDate(value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      !Number.isFinite(Date.parse(`${value}T12:00:00Z`)) ||
      new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) !== value) {
    throw new StudioError("Choose a valid date.", "invalid_date");
  }
}

function readProjectOrganization(dir: string): { createdAt: number; folderDate?: string } {
  // Asked for only when the project has no saved creation time: one less file to touch per project.
  const folderCreatedAt = () => {
    const stats = statSync(dir);
    return stats.birthtimeMs > 0 ? stats.birthtimeMs : stats.mtimeMs;
  };
  try {
    const raw = JSON.parse(unchangedText(join(dir, ".studio", "organization.json")) ?? "");
    if (raw.folderDate !== undefined) assertFolderDate(raw.folderDate);
    return {
      createdAt: typeof raw.createdAt === "number" && Number.isFinite(raw.createdAt) && raw.createdAt > 0 ? raw.createdAt : folderCreatedAt(),
      folderDate: raw.folderDate,
    };
  } catch {
    return { createdAt: folderCreatedAt() };
  }
}

/** Organization only: paths, editor state and agent sessions stay unchanged. */
export function moveProjectToDate(paths: WorkspacePaths, slug: string, date: unknown) {
  assertFolderDate(date);
  const dir = projectDir(paths, slug);
  if (!existsSync(join(dir, "project.json"))) throw new StudioError("Project not found.", "not_found");
  const organization = readProjectOrganization(dir);
  const path = safeJoin(dir, ".studio/organization.json");
  mkdirSync(join(path, ".."), { recursive: true });
  atomicWrite(path, JSON.stringify({ ...organization, folderDate: date }));
  return { slug, folderDate: date };
}

/** Folder names under projects/ that can be projects. */
export function listProjectSlugs(paths: WorkspacePaths): string[] {
  try {
    return readdirSync(paths.projects).filter((slug) => SLUG_PATTERN.test(slug));
  } catch {
    return [];
  }
}

/** What the project list shows for one project, or null when the folder holds no project. */
export function summarizeProject(paths: WorkspacePaths, slug: string): ProjectSummary | null {
  const dir = join(paths.projects, slug);
  const projectFile = unchangedFile(join(dir, "project.json"));
  if (!projectFile) return null;
  const projectText = projectFile.text;
  let name = slug;
  let durationInFrames: number | undefined;
  let fps: number | undefined;
  try {
    const raw = JSON.parse(projectText) as Record<string, unknown>;
    if (typeof raw.name === "string") name = raw.name;
    if (typeof raw.durationInFrames === "number") durationInFrames = raw.durationInFrames;
    if (typeof raw.fps === "number") fps = raw.fps;
  } catch {}
  let updatedAt = projectFile.mtimeMs;
  try {
    updatedAt = Math.max(updatedAt, statSync(join(dir, "layers.json")).mtimeMs);
  } catch {}
  const organization = readProjectOrganization(dir);
  let canvasVersion: string | undefined;
  try {
    const member = scanCanvasMembership(paths, slug);
    if (member.clip !== slug) canvasVersion = member.version;
  } catch { /* Keep a damaged project available for repair. */ }
  return { slug, name, canvasVersion, updatedAt, ...organization, durationInFrames, fps };
}

export function listProjects(paths: WorkspacePaths): ProjectSummary[] {
  const out: ProjectSummary[] = [];
  for (const slug of listProjectSlugs(paths)) {
    const summary = summarizeProject(paths, slug);
    if (summary) out.push(summary);
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Bytes in a folder. Links are counted, not followed (a junction can point anywhere). */
function folderSize(dir: string): number {
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) total += folderSize(path);
    else if (entry.isFile()) total += lstatSync(path).size;
  }
  return total;
}

/**
 * Delete a project and everything in it (assets, renders, chat) from disk. Links inside are
 * removed, never followed. Returns the bytes freed.
 */
export function deleteProject(paths: WorkspacePaths, slug: string) {
  const dir = projectDir(paths, slug);
  if (!existsSync(join(dir, "project.json"))) throw new StudioError(`Project "${slug}" not found.`, "not_found");
  let bytes = 0;
  try {
    bytes = folderSize(dir);
  } catch {}
  try {
    // Windows: the preview may still be streaming a file for a moment; retry instead of failing.
    rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
  } catch (error) {
    throw new StudioError(
      `Couldn't delete every file in ${dir} (${(error as Error).message}). Close anything using it and try again.`,
      "delete_failed",
    );
  }
  return { slug, bytes };
}

export interface CreateProjectInput {
  name: string;
  folderDate?: string;
  slug?: string;
  fps?: number;
  durationInFrames?: number;
  variants?: Record<string, { width: number; height: number }>;
  defaultVariant?: string;
  background?: string;
  fonts?: (string | { family: string; src: string; weight?: string; style?: "normal" | "italic" })[];
}

export function createProject(paths: WorkspacePaths, input: CreateProjectInput) {
  if (input.folderDate !== undefined) assertFolderDate(input.folderDate);
  const name = String(input.name ?? "").trim() || "Untitled video";
  let slug = input.slug ? assertSlug(input.slug) : slugify(name);
  if (!input.slug) {
    let n = 2;
    const base = slug;
    while (existsSync(join(paths.projects, slug))) slug = `${base}-${n++}`;
  } else if (existsSync(join(paths.projects, slug))) {
    throw new StudioError(`A project named "${slug}" already exists.`, "exists");
  }
  const fps = input.fps ?? 30;
  const variants = input.variants ?? {
    wide: { width: 1920, height: 1080 },
    mobile: { width: 1080, height: 1920 },
  };
  const project = {
    version: 1,
    name,
    fps,
    durationInFrames: input.durationInFrames ?? fps * 15,
    background: input.background ?? "#0b0b0f",
    variants,
    defaultVariant: input.defaultVariant ?? Object.keys(variants)[0],
    fonts: input.fonts ?? ["Inter:400;600;800"],
  };
  const parsed = parseProject(project);
  if (!parsed.ok) {
    throw new StudioError(`Invalid project: ${parsed.issues.map((i) => `${i.path} ${i.message}`).join("; ")}`, "invalid");
  }
  const dir = join(paths.projects, slug);
  for (const sub of ["scenes", "assets", "renders", ".studio"]) mkdirSync(join(dir, sub), { recursive: true });
  writeFileSync(join(dir, "project.json"), `${JSON.stringify(project, null, 2)}\n`);
  writeFileSync(
    join(dir, "layers.json"),
    `${JSON.stringify({ version: 1, tracks: [], markers: [] }, null, 2)}\n`,
  );
  atomicWrite(join(dir, ".studio", "organization.json"), JSON.stringify({ createdAt: Date.now(), folderDate: input.folderDate }));
  writeFileSync(join(dir, "notes.md"), `# ${name}\n\nCue sheet and decisions.\n`);
  return { slug };
}

export interface ProjectState {
  slug: string;
  dir: string;
  project: StudioProject | null;
  projectRaw: unknown;
  layers: StudioLayers | null;
  layersRaw: unknown;
  layersHash: string | null;
  projectHash: string | null;
  scenes: string[];
  issues: ValidationIssue[];
}

export function readProjectState(paths: WorkspacePaths, slug: string): ProjectState {
  const dir = projectDir(paths, slug);
  if (!existsSync(join(dir, "project.json"))) {
    throw new StudioError(`Project "${slug}" not found.`, "not_found");
  }
  const scenes = listSceneNames(dir);
  const issues: ValidationIssue[] = [];

  const projectText = readText(join(dir, "project.json"));
  let projectRaw: unknown = null;
  let project: StudioProject | null = null;
  try {
    projectRaw = JSON.parse(projectText ?? "");
    const parsed = parseProject(projectRaw, styleIds());
    if (parsed.ok) project = parsed.value;
    issues.push(...parsed.issues);
  } catch (error) {
    issues.push({ file: "project.json", path: "", message: `Invalid JSON: ${(error as Error).message}`, severity: "error" });
  }

  const layersText = readText(join(dir, "layers.json"));
  let layersRaw: unknown = null;
  let layers: StudioLayers | null = null;
  try {
    layersRaw = JSON.parse(layersText ?? "");
    const parsed = parseLayers(layersRaw, project, scenes, componentCatalog());
    if (parsed.ok) layers = parsed.value;
    issues.push(...parsed.issues);
  } catch (error) {
    issues.push({ file: "layers.json", path: "", message: `Invalid JSON: ${(error as Error).message}`, severity: "error" });
  }

  return {
    slug,
    dir,
    project,
    projectRaw,
    layers,
    layersRaw,
    layersHash: layersText === null ? null : hashText(layersText),
    projectHash: projectText === null ? null : hashText(projectText),
    scenes,
    issues,
  };
}

export function writeLayers(paths: WorkspacePaths, slug: string, layers: unknown, baseHash: string | null) {
  const dir = projectDir(paths, slug);
  const file = join(dir, "layers.json");
  const currentText = readText(file);
  const currentHash = currentText === null ? null : hashText(currentText);
  if (baseHash !== null && currentHash !== null && baseHash !== currentHash) {
    throw new StudioError(
      "layers.json changed on disk since you loaded it (Claude may be editing). Reload and try again.",
      "conflict",
    );
  }
  let project: StudioProject | null = null;
  try {
    const parsed = parseProject(JSON.parse(readText(join(dir, "project.json")) ?? ""));
    if (parsed.ok) project = parsed.value;
  } catch {}
  const parsed = parseLayers(layers, project, listSceneNames(dir), componentCatalog());
  if (!parsed.ok) {
    throw new StudioError(
      `layers.json would be invalid: ${parsed.issues.map((i) => `${i.path}: ${i.message}`).join("; ")}`,
      "invalid",
    );
  }
  const text = `${JSON.stringify(layers, null, 2)}\n`;
  atomicWrite(file, text);
  return { layersHash: hashText(text), issues: parsed.issues };
}

export function writeProjectFile(paths: WorkspacePaths, slug: string, project: unknown) {
  const dir = projectDir(paths, slug);
  const parsed = parseProject(project);
  if (!parsed.ok) {
    throw new StudioError(
      `project.json would be invalid: ${parsed.issues.map((i) => `${i.path}: ${i.message}`).join("; ")}`,
      "invalid",
    );
  }
  const text = `${JSON.stringify(project, null, 2)}\n`;
  atomicWrite(join(dir, "project.json"), text);
  return { projectHash: hashText(text) };
}

const MEDIA_KINDS: Record<string, "audio" | "video" | "image" | "other"> = {
  ".wav": "audio",
  ".mp3": "audio",
  ".m4a": "audio",
  ".aac": "audio",
  ".ogg": "audio",
  ".opus": "audio",
  ".flac": "audio",
  ".mp4": "video",
  ".webm": "video",
  ".mov": "video",
  ".m4v": "video",
  ".png": "image",
  ".jpg": "image",
  ".jpeg": "image",
  ".webp": "image",
  ".gif": "image",
  ".svg": "image",
  ".avif": "image",
};

export function mediaKind(path: string) {
  return MEDIA_KINDS[extname(path).toLowerCase()] ?? "other";
}

export interface AssetEntry {
  path: string;
  size: number;
  kind: "audio" | "video" | "image" | "other";
  updatedAt: number;
  renderDurationMs?: number;
}

function walk(root: string, dir: string, out: AssetEntry[], limit: number, skip?: RegExp, namesOnly = false) {
  let entries: import("node:fs").Dirent[] = [];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (out.length >= limit) return;
    if (entry.name.startsWith(".") || (entry.isFile() && /\.mp4\.render\.json$/i.test(entry.name))) continue;
    const full = join(dir, entry.name);
    const path = relative(root, full).split(sep).join("/");
    if (skip?.test(path)) continue;
    if (entry.isDirectory()) {
      walk(root, full, out, limit, skip, namesOnly);
    } else if (entry.isFile() && namesOnly) {
      out.push({ path, size: 0, kind: mediaKind(entry.name), updatedAt: 0 });
    } else if (entry.isFile()) {
      try {
        const stat = statSync(full);
        out.push({
          path,
          size: stat.size,
          kind: mediaKind(entry.name),
          updatedAt: stat.mtimeMs,
          ...(/\.mp4$/i.test(entry.name) ? { renderDurationMs: readRenderDuration(full) } : {}),
        });
      } catch {}
    }
  }
}

/** Files under assets/ and renders/ (paths relative to the project folder). */
export function listAssets(paths: WorkspacePaths, slug: string): AssetEntry[] {
  const dir = projectDir(paths, slug);
  const out: AssetEntry[] = [];
  // Exclude analysis files before counting assets against the panel limit.
  const analysis = /^assets\/references\/[^/]+\/(frames|motion|reference\.json|recipe\.(?:md|json)|comparison\.md)$/;
  walk(dir, join(dir, "assets"), out, 2000, analysis);
  walk(dir, join(dir, "renders"), out, 2500);
  return out;
}

/**
 * The same files as listAssets, by name and kind alone: size and updatedAt are 0. A project can hold
 * hundreds of files, and the canvas reads every video's list each time one of them changes.
 */
export function listAssetNames(paths: WorkspacePaths, slug: string): AssetEntry[] {
  const dir = projectDir(paths, slug);
  const out: AssetEntry[] = [];
  const analysis = /^assets\/references\/[^/]+\/(frames|motion|reference\.json|recipe\.(?:md|json)|comparison\.md)$/;
  walk(dir, join(dir, "assets"), out, 2000, analysis, true);
  walk(dir, join(dir, "renders"), out, 2500, undefined, true);
  return out;
}

export function listLibrary(paths: WorkspacePaths): AssetEntry[] {
  const out: AssetEntry[] = [];
  walk(paths.library, paths.library, out, 3000);
  return out.map((entry) => ({ ...entry, path: `library:${entry.path}` }));
}

/** A file name that doesn't exist yet: name.ext → name-2.ext → name-3.ext … */
export function uniquePath(path: string) {
  if (!existsSync(path)) return path;
  const ext = extname(path);
  const base = path.slice(0, path.length - ext.length);
  for (let n = 2; n < 10_000; n += 1) {
    const candidate = `${base}-${n}${ext}`;
    if (!existsSync(candidate)) return candidate;
  }
  throw new StudioError("Could not find a free file name.");
}
