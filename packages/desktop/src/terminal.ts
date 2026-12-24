import { spawn } from "node:child_process";
import { homedir } from "node:os";

/** The user watches it and answers its questions, so it runs in a real terminal window. */
export function openTerminal(script: string, env: NodeJS.ProcessEnv) {
  const options = { cwd: homedir(), env, detached: true, stdio: "ignore" as const };
  // Encoded, so no layer in between has to agree about quotes.
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  const child =
    process.platform === "win32"
      ? // `start` takes its first argument as the window's title only when it is in quotes, and Node adds none here.
        spawn("cmd.exe", ["/d", "/s", "/c", `"start "Agentcut" powershell.exe -NoLogo -ExecutionPolicy Bypass -EncodedCommand ${encoded}"`], { ...options, windowsHide: true, windowsVerbatimArguments: true })
      : process.platform === "darwin"
        ? spawn("osascript", ["-e", `tell application "Terminal" to do script ${JSON.stringify(script)}`, "-e", 'tell application "Terminal" to activate'], options)
        : spawn("x-terminal-emulator", ["-e", "sh", "-c", script], options);
  return new Promise<void>((resolve, reject) => {
    child.once("error", () => reject(new Error("No terminal window could be opened.")));
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}
