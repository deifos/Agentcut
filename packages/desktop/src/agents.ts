import { helperEnv, helperJson } from "./runtime";
import { openTerminal } from "./terminal";

/** What `agentcut agents` prints (packages/agentcut/src/studio/connect.ts). */
export interface AgentStatus {
  id: string;
  product: string;
  installUrl: string;
  found: boolean;
  path: string | null;
  version: string | null;
  signedIn: boolean;
  connected: boolean;
}

export const agentStatuses = () => helperJson<AgentStatus[]>("agents");

export async function connectAgent(id: string) {
  const [result] = await helperJson<{ ok: boolean; error?: string }[]>("connect", "--agent", id, "--json");
  if (!result?.ok) throw new Error(result?.error || "The connection didn't work.");
}

// The makers' own installers, which need no Node.js.
const INSTALL: Record<string, { windows: string; unix: string }> = {
  claude: { windows: "irm https://claude.ai/install.ps1 | iex", unix: "curl -fsSL https://claude.ai/install.sh | bash" },
  codex: { windows: "irm https://chatgpt.com/codex/install.ps1 | iex", unix: "curl -fsSL https://chatgpt.com/codex/install.sh | sh" },
};
const SIGN_IN: Record<string, string> = { claude: "claude auth login", codex: "codex login" };

const DONE = "Done. Go back to Agentcut.";
const windowsScript = (...steps: string[]) =>
  ["$ErrorActionPreference = 'Stop'", "try {", ...steps, `  Write-Host ''; Write-Host '${DONE}'`, "} catch { Write-Host $_ -ForegroundColor Red }", "Read-Host 'Press Enter to close this window'"].join("\n");

export async function installAgent(id: string) {
  const install = INSTALL[id];
  if (!install) throw new Error("Unknown agent.");
  await openTerminal(
    process.platform === "win32"
      ? windowsScript(
          install.windows,
          // The installer changes the PATH of new windows, not of this one.
          "$env:Path += ';' + [Environment]::GetEnvironmentVariable('Path','User') + ';' + $HOME + '\\.local\\bin;' + $env:LOCALAPPDATA + '\\Programs\\OpenAI\\Codex\\bin'",
          SIGN_IN[id],
        )
      : `${install.unix} && export PATH="$HOME/.local/bin:$PATH" && ${SIGN_IN[id]} && echo "${DONE}"`,
    helperEnv(),
  );
}

export async function signIn(id: string) {
  if (!SIGN_IN[id]) throw new Error("Unknown agent.");
  await openTerminal(process.platform === "win32" ? windowsScript(SIGN_IN[id]) : `${SIGN_IN[id]} && echo "${DONE}"`, helperEnv());
}
