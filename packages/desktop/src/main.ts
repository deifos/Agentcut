// The Agentcut app: the hosted studio in its own window, with the helper that `npx agentcut` runs in a terminal.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, Notification, session, shell, Tray, type WebContents } from "electron";
import { agentStatuses, connectAgent, installAgent, signIn } from "./agents";
import { Helper } from "./helper";
import { PORT, runtimeReady } from "./runtime";
import { checkForUpdates, installUpdate, startUpdates } from "./updates";

const STUDIO = new URL("/studio", process.env.AGENTCUT_EDITOR_ORIGIN || "https://agentcut.synteq.app");
const SETUP = join(__dirname, "setup", "index.html");
const BACKGROUND = "#17130f";

// A test runs beside the installed app: its own folder also gives it its own single-instance lock.
if (process.env.AGENTCUT_APP_DATA) app.setPath("userData", process.env.AGENTCUT_APP_DATA);

interface Settings {
  setupDone?: boolean;
  trayNoticeShown?: boolean;
}
const settingsPath = () => join(app.getPath("userData"), "settings.json");
function settings(): Settings {
  try {
    return JSON.parse(readFileSync(settingsPath(), "utf8")) as Settings;
  } catch {
    return {};
  }
}
const remember = (change: Settings) => writeFileSync(settingsPath(), JSON.stringify({ ...settings(), ...change }));

let studio: BrowserWindow | null = null;
let setup: BrowserWindow | null = null;
let tray: Tray | null = null;
let helper: Helper;
let quitting = false;

function studioUrl(project?: string) {
  const url = new URL(STUDIO);
  if (project) url.searchParams.set("project", project);
  if (PORT !== 32118) url.searchParams.set("helperPort", String(PORT));
  return url.href;
}

function isStudio(value: string) {
  try {
    const url = new URL(value);
    return url.origin === STUDIO.origin && /^\/studio(\/|$)/.test(url.pathname);
  } catch {
    return false;
  }
}

/** Other pages belong in the user's browser. Only web links: a page must not start other programs. */
function openOutside(value: string) {
  if (/^https?:\/\//i.test(value)) void shell.openExternal(value);
}

function front(window: BrowserWindow) {
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

function guardLinks(contents: WebContents) {
  contents.on("will-navigate", (event) => {
    if (isStudio(event.url)) return;
    event.preventDefault();
    openOutside(event.url);
  });
  contents.setWindowOpenHandler(({ url }) => {
    // The studio opens an empty tab and gives it a sign-in address a moment later.
    if (url === "about:blank") return { action: "allow", overrideBrowserWindowOptions: { show: false } };
    openOutside(url);
    return { action: "deny" };
  });
  contents.on("did-create-window", (child) => {
    child.webContents.on("will-navigate", (event) => {
      event.preventDefault();
      openOutside(event.url);
      setImmediate(() => {
        if (!child.isDestroyed()) child.destroy();
      });
    });
  });
}

function showStudio(project?: string) {
  if (studio) return front(studio);
  const window = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: BACKGROUND,
    autoHideMenuBar: true,
    title: "Agentcut",
    // Agents check frames and export while the window is hidden or behind others.
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  studio = window;
  guardLinks(window.webContents);

  const url = studioUrl(project);
  window.webContents.on("did-fail-load", (_event, code, _text, failed, isMainFrame) => {
    // -3: another navigation replaced this one.
    if (isMainFrame && code !== -3) void window.loadFile(SETUP, { hash: `offline=${encodeURIComponent(isStudio(failed) ? failed : url)}` });
  });

  let waited = false;
  window.webContents.on("will-prevent-unload", (event) => {
    // Closing only hides the window, so this is a reload or a link while the page still saves an edit.
    if (!quitting) {
      const leave = dialog.showMessageBoxSync(window, {
        type: "question",
        message: "Agentcut is still saving your last change",
        detail: "Leaving this page now may lose it.",
        buttons: ["Stay", "Leave anyway"],
        defaultId: 0,
        cancelId: 0,
      });
      if (leave === 1) event.preventDefault();
      return;
    }
    // It gets a second, and then the window closes anyway.
    if (waited) return event.preventDefault();
    waited = true;
    setTimeout(() => {
      if (!window.isDestroyed()) window.close();
    }, 1_000);
  });
  window.on("close", (event) => {
    if (quitting) return;
    event.preventDefault();
    window.hide();
    if (process.platform !== "darwin" && !settings().trayNoticeShown) {
      remember({ trayNoticeShown: true });
      new Notification({ title: "Agentcut is still running", body: "Your agent can keep working. To quit, right-click the Agentcut icon near the clock." }).show();
    }
  });
  window.on("closed", () => {
    studio = null;
  });
  void window.loadURL(url).catch(() => {});
}

function showSetup() {
  if (setup) return front(setup);
  const window = new BrowserWindow({
    width: 640,
    height: 700,
    useContentSize: true,
    resizable: false,
    maximizable: false,
    backgroundColor: BACKGROUND,
    autoHideMenuBar: true,
    title: "Set up Agentcut",
    webPreferences: { preload: join(__dirname, "preload.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  setup = window;
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.on("closed", () => {
    setup = null;
  });
  void window.loadFile(SETUP);
}

function handle(channel: string, run: (id: string) => Promise<unknown>) {
  ipcMain.handle(channel, async (event, id: unknown) => {
    if (event.sender !== setup?.webContents) throw new Error("Not allowed.");
    try {
      return { ok: true, value: await run(String(id)) };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  });
}

/** What the studio may use: recording, dictation, copying, and the helper on this computer. */
const PERMISSIONS = new Set(["media", "clipboard-read", "clipboard-sanitized-write", "fullscreen", "notifications", "speaker-selection", "local-network-access", "local-network", "loopback-network"]);

function limitPermissions() {
  session.defaultSession.setPermissionRequestHandler((contents, permission, answer) => answer(isStudio(contents.getURL()) && PERMISSIONS.has(permission)));
  session.defaultSession.setPermissionCheckHandler((_contents, permission, origin) => origin.replace(/\/$/, "") === STUDIO.origin && PERMISSIONS.has(permission));
}

/** The page saves through the helper, so the window goes first. */
async function closeStudio() {
  const window = studio;
  if (!window) return;
  const closed = new Promise<void>((resolve) => window.once("closed", () => resolve()));
  window.close();
  await Promise.race([closed, new Promise((resolve) => setTimeout(resolve, 4_000))]);
  if (!window.isDestroyed()) window.destroy();
}

let asking = false;
async function quit(reopen = false) {
  if (quitting || asking) return;
  asking = true;
  try {
    if (await helper.working()) {
      const { response } = await dialog.showMessageBox({
        type: "question",
        message: "Agentcut is still working",
        detail: "An agent, a render or another job is running. Quitting stops it.",
        buttons: ["Keep working", "Quit anyway"],
        defaultId: 0,
        cancelId: 0,
      });
      if (response !== 1) return;
    }
  } finally {
    asking = false;
  }
  quitting = true;
  await closeStudio();
  await helper.stop();
  if (!installUpdate(reopen)) return app.quit();
  // The installer closes the app. If it couldn't start, the app must not stay without a window and a helper.
  setTimeout(() => app.quit(), 10_000);
}

function buildTray() {
  tray = new Tray(nativeImage.createFromPath(join(__dirname, "tray.png")));
  tray.setToolTip("Agentcut");
  const menu = (update?: string) =>
    Menu.buildFromTemplate([
      { label: "Open Agentcut", click: () => showStudio() },
      { label: "Connect agents…", click: showSetup },
      { type: "separator" },
      update
        ? { label: `Restart to update to ${update} (open agents then need a new session)`, click: () => void quit(true) }
        : { label: "Check for updates", click: () => void checkForUpdates(true) },
      { label: "Quit Agentcut", click: () => void quit() },
    ]);
  tray.setContextMenu(menu());
  tray.on("click", () => showStudio());
  startUpdates((version) => tray?.setContextMenu(menu(version)));
}

function buildMenu() {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(process.platform === "darwin" ? [{ role: "appMenu" as const }] : []),
      { role: "editMenu" },
      {
        label: "View",
        submenu: [{ role: "reload" }, { role: "toggleDevTools" }, { type: "separator" }, { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, { type: "separator" }, { role: "togglefullscreen" }],
      },
    ]),
  );
}

/** `--background` and `--show [--project=<slug>]` come from a connected agent (packages/agentcut/src/studio/autostart.ts). */
function open(argv: string[]) {
  if (argv.includes("--background")) return;
  const project = argv.find((arg) => /^--project=[a-z0-9][a-z0-9-]{0,63}$/.test(arg))?.slice("--project=".length);
  if (settings().setupDone || argv.includes("--show")) showStudio(project);
  else showSetup();
}

if (!app.requestSingleInstanceLock()) {
  app.exit();
} else {
  app.setAppUserModelId("app.synteq.agentcut");
  app.on("second-instance", (_event, argv) => open(argv));
  app.on("activate", () => open([]));
  // It stays in the tray.
  app.on("window-all-closed", () => {});
  app.on("before-quit", (event) => {
    if (quitting) return;
    event.preventDefault();
    // After this event: Electron ignores an app.quit() that comes during it.
    setImmediate(() => void quit());
  });
  void app.whenReady().then(() => {
    if (!runtimeReady()) {
      dialog.showErrorBox("Agentcut can't start", "Some of its files are missing. Download and install Agentcut again.");
      return app.exit(1);
    }
    helper = new Helper(app.getPath("userData"), (reason) => {
      void dialog.showMessageBox({ type: "error", message: "Agentcut's local helper can't start", detail: `${reason || "It closed without a message."}\n\nAgentcut keeps trying.` });
    });
    helper.start();
    limitPermissions();
    buildMenu();
    buildTray();
    handle("agents", agentStatuses);
    handle("connect", async (id) => {
      await connectAgent(id);
      void helper.restart();
    });
    handle("install", installAgent);
    handle("signIn", signIn);
    handle("openStudio", async () => {
      remember({ setupDone: true });
      showStudio();
      setup?.close();
    });
    open(process.argv);
  });
}
