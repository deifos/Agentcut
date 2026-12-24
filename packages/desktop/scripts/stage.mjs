// Prepares what the installer puts next to the app, in stage/<platform>-<arch>/:
// - node/    a pinned Node.js with npm, so people don't install anything
// - helper/  the agentcut package with its dependencies, without the files for other systems
// The helper is compiled into stage/, never into packages/agentcut/dist: a running helper uses that one.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const desktop = fileURLToPath(new URL("..", import.meta.url));
const repo = resolve(desktop, "../..");
const helperSource = join(repo, "packages", "agentcut");
const platform = process.platform;
const arch = process.env.AGENTCUT_ARCH || process.arch;
const target = `${platform}-${arch}`;

const NODE_VERSION = "24.22.1";
const NODE_BUILDS = {
  "win32-x64": ["win-x64.zip", "d2046d28c2c3dcd211ac5145c0bf30e2047ef9dfb306693c8c6e2eccd8b95fa5"],
  "darwin-arm64": ["darwin-arm64.tar.xz", "654ba79de6155647e22321932b45f2a1ccb705976cc337c9b8e278beb085a628"],
  "darwin-x64": ["darwin-x64.tar.xz", "65e450f90a6eaacd5000f611861c4ce65fadc87f813795dc4ed0c0e5f2fca2d4"],
  "linux-x64": ["linux-x64.tar.xz", "6c172a9ab6718f7b801fb5a7bd486af2ee5e32758086a04b84fcce2aa77095e6"],
};
if (!NODE_BUILDS[target]) throw new Error(`No Node.js build is pinned for ${target}.`);
if (arch !== process.arch) throw new Error("Build on the architecture you build for: the helper has native parts.");

const versionOf = (dir) => JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).version;
if (versionOf(desktop) !== versionOf(helperSource)) throw new Error("packages/desktop and packages/agentcut need the same version.");

const stage = join(desktop, "stage", target);
const cache = join(desktop, "stage", "cache");
rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });
mkdirSync(cache, { recursive: true });

const run = (command, args, cwd) =>
  execFileSync(command, args, { cwd, stdio: "inherit", shell: platform === "win32" && command === "npm" });
const megabytes = (dir) => {
  let bytes = 0;
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) bytes += statSync(join(entry.parentPath, entry.name)).size;
  }
  return Math.round(bytes / 1024 ** 2);
};

// --- Node.js ---
const [asset, sha256] = NODE_BUILDS[target];
const file = `node-v${NODE_VERSION}-${asset}`;
const archive = join(cache, file);
if (!existsSync(archive)) {
  console.log(`Downloading ${file}`);
  const response = await fetch(`https://nodejs.org/dist/v${NODE_VERSION}/${file}`);
  if (!response.ok) throw new Error(`Node.js download failed: ${response.status}`);
  writeFileSync(archive, Buffer.from(await response.arrayBuffer()));
}
if (createHash("sha256").update(readFileSync(archive)).digest("hex") !== sha256) {
  rmSync(archive);
  throw new Error(`${file} doesn't match its checksum.`);
}
// Windows' own tar reads zip files; the one Git installs doesn't.
const tar = platform === "win32" ? join(process.env.SystemRoot, "System32", "tar.exe") : "tar";
run(tar, ["-xf", archive, "-C", stage]);
const unpacked = join(stage, file.replace(/\.(zip|tar\.xz)$/, ""));
const node = join(stage, "node");
if (platform === "win32") {
  mkdirSync(join(node, "node_modules"), { recursive: true });
  for (const name of ["node.exe", "npm", "npm.cmd", "npx", "npx.cmd", "LICENSE", "node_modules/npm"]) {
    cpSync(join(unpacked, name), join(node, name), { recursive: true });
  }
} else {
  for (const name of ["bin/node", "bin/npm", "bin/npx", "LICENSE", "lib/node_modules/npm"]) {
    cpSync(join(unpacked, name), join(node, name), { recursive: true, verbatimSymlinks: true });
  }
}
rmSync(unpacked, { recursive: true, force: true });

// --- Helper ---
run("npm", ["run", "sync:skill"], repo);
const pkg = join(stage, "pkg");
mkdirSync(pkg);
for (const name of ["package.json", "README.md", "LICENSE", "template"]) cpSync(join(helperSource, name), join(pkg, name), { recursive: true });
run(process.execPath, [join(repo, "node_modules", "typescript", "bin", "tsc"), "-p", helperSource, "--outDir", join(pkg, "dist")], repo);
// The same dependencies in every build of a version: helper-lock.json pins them. After a change to the
// helper's dependencies, `npm run stage -- --update-lock` writes it again.
const { dependencies, optionalDependencies } = JSON.parse(readFileSync(join(pkg, "package.json"), "utf8"));
const lock = join(desktop, "helper-lock.json");
const updateLock = process.argv.includes("--update-lock");
const helper = join(stage, "helper");
mkdirSync(helper);
writeFileSync(join(helper, "package.json"), `${JSON.stringify({ name: "agentcut-helper", private: true, dependencies, optionalDependencies }, null, 2)}\n`);
if (!updateLock) cpSync(lock, join(helper, "package-lock.json"));
run("npm", [updateLock ? "install" : "ci", "--omit=dev", "--no-audit", "--no-fund"], helper);
if (updateLock) cpSync(join(helper, "package-lock.json"), lock);
renameSync(pkg, join(helper, "node_modules", "agentcut"));

// Two packages carry every system's files, and the browser build of ONNX is never used in Node.
const modules = join(helper, "node_modules");
const onnx = join(modules, "onnxruntime-node", "bin", "napi-v3");
for (const os of readdirSync(onnx)) {
  for (const cpu of readdirSync(join(onnx, os))) {
    if (os !== platform || cpu !== arch) rmSync(join(onnx, os, cpu), { recursive: true });
  }
}
const browserBin = join(modules, "agent-browser", "bin");
for (const name of readdirSync(browserBin)) {
  if (/^agent-browser-/.test(name) && !name.startsWith(`agent-browser-${target}`)) rmSync(join(browserBin, name));
}
rmSync(join(modules, "onnxruntime-web"), { recursive: true, force: true });
for (const entry of readdirSync(modules, { recursive: true, withFileTypes: true })) {
  if (entry.isFile() && entry.name.endsWith(".map")) rmSync(join(entry.parentPath, entry.name));
}

// Tells the helper which app it belongs to (packages/agentcut/src/desktop.ts).
const exe = { win32: "../../../../Agentcut.exe", darwin: "../../../../MacOS/Agentcut", linux: "../../../../agentcut" }[platform];
writeFileSync(join(modules, "agentcut", "desktop.json"), `${JSON.stringify({ exe })}\n`);

// A missing file shows up here, not on someone's computer.
const nodeBin = platform === "win32" ? join(node, "node.exe") : join(node, "bin", "node");
run(nodeBin, [join(modules, "agentcut", "dist", "studio", "cli.js"), "--version"], stage);
run(nodeBin, ["--input-type=module", "-e", "await import('kokoro-js'); await import('esbuild'); console.log('voice and bundler load')"], helper);
console.log(`Staged ${target}: node ${megabytes(node)} MB, helper ${megabytes(helper)} MB in ${dirname(helper)}`);
