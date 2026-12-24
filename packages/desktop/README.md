# Agentcut desktop app

The [hosted studio](https://agentcut.synteq.app/studio) in its own window, with everything it needs on the
computer: people install it, connect Claude Code or Codex with a button, and ask their agent for a video.
It is a thin Electron shell around the same page and the same helper as `npx agentcut`.

| Part | What it does |
|---|---|
| `src/main.ts` | Windows, tray icon, links, permissions, quitting |
| `src/helper.ts` | Keeps one helper running on 127.0.0.1:32118; uses a running `npx agentcut` if there is one |
| `src/agents.ts` | Finds, installs, signs in and connects agents for the setup screen (`setup/`) |
| `src/updates.ts` | Downloads new versions from GitHub Releases and installs them on quit |
| `scripts/stage.mjs` | Puts a pinned Node.js and the helper package next to the app |

Site changes reach the app as soon as they are deployed. Helper and shell changes need a new app version.

## Build

Outside the npm workspaces, so the site and the helper don't install Electron:

```bash
cd packages/desktop
npm ci
npm run dist     # release/Agentcut-Setup-<version>.exe on Windows
npm run pack     # the same app without an installer, in release/win-unpacked
```

The helper's dependencies are pinned in `helper-lock.json`. After changing them in `packages/agentcut`, run
`npm run stage -- --update-lock` and commit the file.

Build on the system you build for. Windows is tested. macOS and Linux have settings in `electron-builder.yml`
but haven't been built or tested yet, and macOS needs an Apple Developer certificate to run elsewhere.

Without a signing certificate, Windows warns people that the publisher is unknown.

## Try a build next to your own Agentcut

```bash
AGENTCUT_PORT=32999 AGENTCUT_DIR=/tmp/work AGENTCUT_AGENT_HOME=/tmp/agent AGENTCUT_APP_DATA=/tmp/app-data \
  AGENTCUT_NO_UPDATES=1 release/win-unpacked/Agentcut.exe
```

**Connect** still changes your real agents, unless `CLAUDE_CONFIG_DIR` and `CODEX_HOME` point elsewhere too.
`AGENTCUT_EDITOR_ORIGIN=http://localhost:3000` uses a local studio page.
