import { app, dialog, Notification } from "electron";
import { autoUpdater } from "electron-updater";

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
let ready: string | null = null;

/** Downloads new versions in the background. They are installed when the user quits the app. */
export function startUpdates(onReady: (version: string) => void) {
  if (!app.isPackaged || process.env.AGENTCUT_NO_UPDATES === "1") return;
  autoUpdater.autoDownload = true;
  // quit() in main.ts installs, after it has made sure that no agent is working.
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.on("error", () => {});
  autoUpdater.on("update-downloaded", ({ version }) => {
    ready = version;
    onReady(version);
    new Notification({ title: `Agentcut ${version} is ready`, body: "It installs when you quit Agentcut. Agents that are open then need a new session to use Agentcut again." }).show();
  });
  void checkForUpdates(false);
  setInterval(() => void checkForUpdates(false), CHECK_EVERY_MS);
}

export async function checkForUpdates(asked: boolean) {
  const tell = (message: string, detail?: string) => {
    if (asked) void dialog.showMessageBox({ type: "info", message, detail });
  };
  if (!app.isPackaged) return tell("Updates only work in the installed app.");
  try {
    const result = await autoUpdater.checkForUpdates();
    if (result?.isUpdateAvailable) tell(`Agentcut ${result.updateInfo.version} is downloading`, "You'll get a message when it's ready.");
    else tell("Agentcut is up to date", `You have version ${app.getVersion()}.`);
  } catch {
    tell("Agentcut couldn't check for updates", "Try again later. If it keeps happening, check your internet connection.");
  }
}

/** Installs a downloaded update and quits. False when there is none. */
export function installUpdate(reopen: boolean) {
  if (!ready) return false;
  autoUpdater.quitAndInstall(true, reopen);
  return true;
}
