import { spawn, type ChildProcess } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { CLI, helperEnv, NODE, PORT } from "./runtime";

const BASE = `http://127.0.0.1:${PORT}`;
const CHECK_EVERY_MS = 3_000;
/** `npx agentcut` asked our helper to make way: let it take the port before trying again. */
const YIELD_MS = 20_000;
const MAX_WAIT_MS = 60_000;
/** After this many starts without an answer, tell the user why. */
const TELL_AFTER = 3;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** With `busy`, no answer in time counts as working. */
async function status(busy = false): Promise<{ working?: boolean } | null> {
  try {
    const response = await fetch(`${BASE}/status`, { signal: AbortSignal.timeout(2_500) });
    const answer = (await response.json()) as { studio?: boolean; working?: boolean };
    return answer.studio ? answer : null;
  } catch (error) {
    // Making a voice, for example, can keep it too busy to answer. A helper that isn't there refuses at once.
    return busy && (error as Error).name === "TimeoutError" ? { working: true } : null;
  }
}

/**
 * Keeps one helper running while the app does. A helper in somebody's terminal (`npx agentcut`) is used as
 * it is, and ours comes back when that one stops.
 */
export class Helper {
  private child: ChildProcess | null = null;
  private timer: NodeJS.Timeout | null = null;
  private notBefore = 0;
  private failures = 0;
  private stopping = false;
  private restartWanted = false;

  constructor(
    private readonly logDir: string,
    /** It can't start. Called once until it works again. */
    private readonly onTrouble: (reason: string) => void,
  ) {}

  /** Starts ours at once, also over one that an agent started in the background: that one makes way. */
  start() {
    this.launch();
    this.timer = setTimeout(() => void this.check(), CHECK_EVERY_MS);
  }

  private async check() {
    // Only a real answer counts here: ours may still be waiting for a port that another program has.
    if (await status()) {
      this.failures = 0;
      if (this.restartWanted) await this.restart();
    } else if (!this.child && !this.stopping && Date.now() >= this.notBefore) this.launch();
    if (!this.stopping) this.timer = setTimeout(() => void this.check(), CHECK_EVERY_MS);
  }

  private launch() {
    mkdirSync(this.logDir, { recursive: true });
    const log = openSync(join(this.logDir, "helper.log"), "w");
    const child = spawn(NODE, [CLI, "--app"], { cwd: homedir(), env: helperEnv(), stdio: ["ignore", log, log], windowsHide: true });
    closeSync(log);
    this.child = child;
    let ended = false;
    const end = (code: number | null) => {
      if (ended) return;
      ended = true;
      if (this.child === child) this.child = null;
      this.failures += 1;
      if (this.failures === TELL_AFTER && !this.stopping) this.onTrouble(this.lastWords());
      this.notBefore = Date.now() + (code === 0 ? YIELD_MS : Math.min(MAX_WAIT_MS, 1_000 * 2 ** this.failures));
    };
    child.on("error", () => end(null));
    child.on("exit", end);
  }

  private lastWords() {
    try {
      return readFileSync(join(this.logDir, "helper.log"), "utf8").trim().slice(-600);
    } catch {
      return "";
    }
  }

  /** Starts it again, so it finds an agent that was installed after it started. Waits until it has no work. */
  async restart() {
    this.restartWanted = false;
    if (!this.child) return;
    if (!(await this.askToStop(false))) {
      this.restartWanted = true;
      return;
    }
    await this.exited(10_000);
    this.notBefore = 0;
    this.failures = 0;
  }

  /** Whether stopping would end an agent's work, a render or another job. */
  async working() {
    return Boolean(this.child && (await status(true))?.working);
  }

  /** Stops ours for good, also when it is working. */
  async stop() {
    this.stopping = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.child) await this.askToStop(true);
    if (!(await this.exited(8_000))) this.child?.kill();
  }

  private async askToStop(force: boolean) {
    try {
      const response = await fetch(`${BASE}/stop`, { method: "POST", body: JSON.stringify({ force }), signal: AbortSignal.timeout(5_000) });
      return response.status !== 409;
    } catch {
      return true;
    }
  }

  private async exited(ms: number) {
    const until = Date.now() + ms;
    while (this.child && Date.now() < until) await pause(100);
    return !this.child;
  }
}
