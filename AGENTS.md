# Agentcut

Follow React and Next.js best practices (https://react.dev/learn/you-might-not-need-an-effect).

## Layout

- `app/(site)/`: the public pages (landing `/`, `/components`, `/templates`), with `components/site/`.
- `app/studio/`: the studio (`components/studio/StudioApp`), with logic in `lib/studio/`. Next.js + shadcn/ui + Tailwind 4.
- `components/ui/`: shadcn components. Theme tokens live in `app/globals.css` (`:root` and `.dark`); restyle there.
- `motion/components/`: the Remotion component library (one folder per component with `meta.json`).
- `motion/presets/`: video templates (workspace scene code, built by the helper, not by Next). Their
  `preview.mp4` and `poster.jpg` are copied to `public/templates/<id>/` for the templates page.
- `skills/agentcut/`: the skill the chat agent follows inside a workspace.
- `packages/agentcut/`: the local helper (`npx agentcut`): bridge on 127.0.0.1:32118, workspace, esbuild bundles,
  agent adapters (Claude Code, Codex), the `agentcut` MCP server. Its `template/skill`, `template/components` and
  `template/presets` are generated copies: run `npm run sync:skill` after changing the originals.
- `packages/desktop/`: the Windows app (Electron): the hosted studio in a window, with Node.js and the helper inside.
  Its own `npm ci`, outside the workspaces; see its README. The page knows it by `IN_DESKTOP_APP`.
- `scripts/music-catalog/`: the hosted music library. Add songs with `npm run music:add` (uploads to R2, lists
  the song in `lib/music-tracks.ts`, analyzes it into `lib/music-analysis.json`); see its README.

## Two ways to run Agentcut

People use Agentcut through `npx agentcut@latest` with their browser (Windows, macOS, Linux) or through the
desktop app (Windows for now). Both are supported, and neither replaces the other. They share the hosted
studio page and the helper, so keep them equal:

- Build features in the page (`components/studio`, `lib/studio`) or the helper (`packages/agentcut`): both ways
  get them. `packages/desktop` is only for what a window needs: installing, starting, tray, updates, connecting agents.
- Never make a feature need the app, and never make the app need a terminal, Node.js or npx.
- Branch on `IN_DESKTOP_APP` (page) or `desktopApp` (helper) only where the two really differ, such as
  how to start, restart or update. Text that tells people to run a command needs wording for the app too.
- The helper runs from npx's folder or from inside the installed app, which updates replace. Never write into
  its own folder: use `SCRATCH_DIR`, `~/.agentcut` or the workspace. Start npm and npx with `resolveNpm` and `ownNodeEnv`.
- A new browser permission, popup, download or outside link also has to work in `packages/desktop/src/main.ts`.
- After changing the helper's dependencies, update `packages/desktop/helper-lock.json` (see its README).
  `tests/desktop-parity.test.mjs` checks this and that the versions match.
- Release both together. The deployed page reaches both at once, so when it needs a new helper, the npm package
  and the app release both have to be out.

Record user-facing changes under **Unreleased** in `CHANGELOG.md`. Editor, helper and app share a version
(root, `packages/agentcut` and `packages/desktop` `package.json`); see README › Releasing.

Keep `lib/studio/types.ts` in sync with `packages/agentcut/template/runtime/types.ts` and
`packages/agentcut/src/studio/schema.ts`, and `lib/studio/modules.ts` with `packages/agentcut/src/studio/bundler.ts`.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
