// The one queue every still render waits in. Rendering a still blocks the page, so they never overlap.
/**
 * Who is waiting for a still, most urgent first:
 * - `now`: someone asked for this picture (an export thumbnail, a scrub picture).
 * - `card`: the canvas card of the open video.
 * - `first`: one picture for a timeline clip, so every clip shows something early.
 * - `rest`: the other pictures of that clip's film strip.
 */
export type StillPriority = "now" | "card" | "first" | "rest";
const ORDER: StillPriority[] = ["now", "card", "first", "rest"];

interface Job {
  priority: StillPriority;
  /** Whoever asked has gone: the job then only has to report that, without waiting its turn to render. */
  signal?: AbortSignal;
  run: () => Promise<unknown>;
  settle: (value: unknown) => void;
  fail: (error: unknown) => void;
}

// Serialize captures: a timeline must not mount dozens of filtered scenes at once.
const waiting: Record<StillPriority, Job[]> = { now: [], card: [], first: [], rest: [] };
let running = false;
let paused = false;
let resume: (() => void) | null = null;

const nextIdle = () =>
  new Promise<void>((resolve) => {
    if (typeof requestIdleCallback === "function") requestIdleCallback(() => resolve(), { timeout: 200 });
    else setTimeout(resolve, 0);
  });

// Rendering a still blocks the page, so only a picture someone asked for is drawn during playback.
const held = (priority: StillPriority) => paused && priority !== "now";

function next(): Job | null {
  for (const priority of ORDER) {
    if (held(priority)) return null;
    const job = waiting[priority].shift();
    if (job) return job;
  }
  return null;
}

async function drain() {
  if (running) return;
  running = true;
  try {
    for (;;) {
      const job = next();
      if (!job) {
        if (!paused || ORDER.every((priority) => !waiting[priority].length)) return;
        await new Promise<void>((resolve) => {
          resume = resolve;
        });
        continue;
      }
      if (job.priority !== "now" && !job.signal?.aborted) {
        // Let clicks, typing and the player's next frame in between two background stills.
        await nextIdle();
        // Playback started, or someone asked for a picture, during that wait: this one goes back in line.
        if (held(job.priority) || waiting.now.length) {
          waiting[job.priority].unshift(job);
          continue;
        }
      }
      await Promise.resolve().then(job.run).then(job.settle, job.fail);
    }
  } finally {
    running = false;
  }
}

/** Run a still render after the more urgent ones already waiting, never alongside another. */
export function queueStill<T>(
  run: () => Promise<T>,
  priority: StillPriority = "now",
  signal?: AbortSignal,
): Promise<T> {
  return new Promise<T>((settle, fail) => {
    waiting[priority].push({ priority, signal, run, settle: settle as (value: unknown) => void, fail });
    // A paused queue is asleep: wake it to draw a picture someone asked for.
    resume?.();
    resume = null;
    void drain();
  });
}

/** Hold the timeline and card stills while the preview plays, so they can't make it stutter. */
export function setStillsPaused(value: boolean) {
  paused = value;
  if (value) return;
  resume?.();
  resume = null;
}
