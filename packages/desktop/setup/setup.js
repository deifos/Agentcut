const $ = (id) => document.getElementById(id);
const offline = new URLSearchParams(location.hash.slice(1)).get("offline");

if (offline) {
  $("offline").hidden = false;
  $("retry").href = offline;
  addEventListener("online", () => $("retry").click());
} else {
  $("setup").hidden = false;
  start();
}

function start() {
  const LABELS = { install: "Install", signIn: "Sign in", connect: "Connect" };
  const NOTES = { install: "Not on this computer yet", signIn: "Installed. Sign in with your account", connect: "Ready to connect" };
  /** What happens to each agent now: { terminal } while the user follows a terminal, { connecting } or { error }. */
  const state = {};
  let agents = null;

  /** The first is what most people need next. An agent with an API key or another provider may not count as signed in. */
  function stepsOf(agent) {
    if (!agent.found) return ["install"];
    return [...(agent.signedIn ? [] : ["signIn"]), ...(agent.connected ? [] : ["connect"])];
  }

  function text(tag, value, className) {
    const node = document.createElement(tag);
    node.textContent = value;
    if (className) node.className = className;
    return node;
  }

  function row(agent) {
    const now = state[agent.id] ?? {};
    const steps = stepsOf(agent);
    const info = document.createElement("div");
    info.append(text("strong", agent.product));
    if (now.error) info.append(text("span", now.error, "error"));
    else if (now.terminal) info.append(text("span", "Follow the steps in the terminal window. This page updates by itself."));
    else info.append(text("span", !agent.connected ? NOTES[steps[0]] : steps.length ? "Connected. Sign in if you haven't yet" : "Connected"));
    const item = document.createElement("li");
    item.append(info);
    for (const step of steps) {
      const button = text("button", now.connecting && step === "connect" ? "Connecting…" : LABELS[step]);
      button.disabled = Boolean(now.connecting);
      button.setAttribute("aria-label", `${button.textContent} ${agent.product}`);
      button.onclick = () => act(agent.id, step);
      item.append(button);
    }
    return item;
  }

  function draw() {
    const buttons = () => [...document.querySelectorAll("#agents button")];
    const focused = buttons().indexOf(document.activeElement);
    $("agents").replaceChildren(...agents.map(row));
    if (focused >= 0) buttons()[focused]?.focus();
    $("ask").hidden = !agents.some((agent) => agent.connected);
  }

  async function act(id, step) {
    state[id] = step === "connect" ? { connecting: true } : { terminal: true };
    draw();
    const result = await window.agentcut[step](id);
    if (!result.ok) state[id] = { error: result.error };
    else if (step === "connect") delete state[id];
    await refresh();
  }

  async function refresh() {
    const result = await window.agentcut.agents();
    if (!result.ok) {
      if (!agents) $("agents").replaceChildren(text("li", result.error, "error"));
      return;
    }
    agents = result.value;
    for (const agent of agents) if (state[agent.id]?.terminal && agent.found && agent.signedIn) delete state[agent.id];
    draw();
  }

  // Installing and signing in happen in a terminal: look again while the user is there.
  async function poll() {
    if (Object.values(state).some((now) => now.terminal)) await refresh();
    setTimeout(poll, 3000);
  }

  $("open").onclick = () => window.agentcut.openStudio();
  void refresh().then(poll);
}
