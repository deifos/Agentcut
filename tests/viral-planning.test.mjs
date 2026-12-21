import assert from "node:assert/strict";
import test from "node:test";
import { StudioHost } from "../packages/agentcut/src/studio/host.ts";

function fixture({ save = true, hold = false } = {}) {
  const host = Object.create(StudioHost.prototype);
  host.discoveryPlans = new Map();
  host.options = {};
  let running = null;
  let cancelled = false;
  let remoteCalls = 0;
  let selection;
  let messages = [];
  host.chat = {
    canStart: () => running === null,
    isRunning: (slug) => running === slug,
    send: async (slug, _text, _context, agent, model, effort) => {
      selection = { agent, model, effort };
      running = slug;
      messages = [{ id: "request", role: "user" }, { id: "answer", role: "assistant", status: hold ? "running" : "done" }];
      if (save) await host.handleLocalCall("studio.local.viral_plan", { searchId: "search", query: "kitchen makeover", sortBy: "relevance", postedWithin: "any", minViews: null, maxFollowers: null, limit: 20 });
      return { userMessageId: "request" };
    },
    history: () => ({ messages, running: hold ? "answer" : null }),
    removeQueued: () => {},
    cancel: () => { cancelled = true; running = null; },
  };
  host.monid = { searchTikTok: async (params) => { remoteCalls++; return params; }, cancelSearch: () => ({ cancelled: true }) };
  return { host, remoteCalls: () => remoteCalls, cancelled: () => cancelled, selection: () => selection };
}

test("discovery uses the editor's selected agent, model, and effort", async () => {
  const f = fixture();
  await f.host.handlePageRequest("studio.monid.discover", { slug: "demo", searchId: "search", prompt: "Kitchen reveals", agent: "codex", model: "chosen-model", effort: "high" });
  assert.deepEqual(f.selection(), { agent: "codex", model: "chosen-model", effort: "high" });
});

test("discovery uses the agent plan, ignoring disabled manual filters", async () => {
  const { host } = fixture();
  const result = await host.handlePageRequest("studio.monid.discover", { slug: "demo", searchId: "search", prompt: "Find kitchen makeover reveals", manualFilters: false, filters: { minViews: 10000000 } });
  assert.equal(result.query, "kitchen makeover");
  assert.equal(result.minViews, null);
  assert.equal(result.limit, 20);
  assert.equal(host.discoveryPlans.size, 0);
});

test("explicit overrides preserve the agent keywords and result cap", async () => {
  const { host } = fixture();
  const result = await host.handlePageRequest("studio.monid.discover", { slug: "demo", searchId: "search", prompt: "Find kitchen makeover reveals", manualFilters: true, filters: { query: "wrong", limit: 1, minViews: 5000 } });
  assert.equal(result.query, "kitchen makeover");
  assert.equal(result.minViews, 5000);
  assert.equal(result.limit, 20);
});

test("missing plans fail explicitly without querying Monid", async () => {
  const f = fixture({ save: false });
  await assert.rejects(f.host.handlePageRequest("studio.monid.discover", { slug: "demo", searchId: "search", prompt: "Kitchen reveals" }), /did not finish/);
  assert.equal(f.remoteCalls(), 0);
});

test("cancelling a planning turn prevents a late search", async () => {
  const f = fixture({ hold: true });
  const result = f.host.handlePageRequest("studio.monid.discover", { slug: "demo", searchId: "search", prompt: "Kitchen reveals" });
  const rejected = assert.rejects(result, /cancelled/);
  await new Promise(resolve => setTimeout(resolve, 20));
  await f.host.handlePageRequest("studio.monid.searchCancel", { searchId: "search" });
  await rejected;
  assert.equal(f.cancelled(), true);
  assert.equal(f.remoteCalls(), 0);
  assert.throws(() => f.host.handleLocalCall("studio.local.viral_plan", { searchId: "search", query: "late" }), /no longer active/);
});
