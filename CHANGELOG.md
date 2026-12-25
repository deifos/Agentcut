# Changelog

Agentcut has three versioned parts:

- **Editor**: the studio page (the version in the root `package.json`, shown next to the logo in the studio).
- **Helper**: the `agentcut` npm package you run with `npx -y agentcut` (`packages/agentcut/package.json`).
- **App**: Agentcut for Windows, with the same helper inside (`packages/desktop/package.json`).

They are released together and share version numbers. The editor names the oldest helper it works with
(`MIN_HELPER_VERSION` in `lib/version.ts`) and asks you to update an older one.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org).

## [Unreleased]

## [0.2.40] - 2026-12-24

### Fixed

- **The editor stays responsive while the agent works.** Switching to another video on the canvas, playing a finished video and opening the project list no longer wait for seconds while the agent writes files. Switching shows the video at once where it used to wait for a new build, and the helper no longer goes through every project on disk each time a file changes. Needs the updated helper; with the helper you have, only the canvas asks it for less.

## [0.2.39] - 2026-12-24

### Added

- **Several videos from one request.** Ask the agent for a series, episodes or one video per idea, and each becomes its own card on the canvas of the open project, where it used to depend on how you worded it. Needs the updated helper.

### Changed

- **Canvas** shows every video as its own card. A copy sits beside the video it came from, joined by a dashed line, where it used to hide in a version menu. **New video** replaces New clip and New version and offers a blank video, a blank video with the same files for the next part of a series, or a copy of the current video.
- **Timeline pictures** no longer make playback stutter: they wait while the preview plays. Every scene clip gets one picture before any clip gets its full strip, and going back to a video you had open shows its pictures at once. Canvas cards keep their picture when you switch videos.

## [0.2.38] - 2026-12-24

This release updates the npm helper. The Windows installer will follow separately.

### Added

- **Post with Rolino** in the browser and Windows app. Pick a rendered video or start an export, then add an editable request to chat. Rolino handles post approval.
- **Tools → MCP servers** controls access for Claude Code and Codex in each workspace. Configured external servers start off, including previously available servers. Enable a trusted server to allow all its tools from the next message.

## [0.2.37] - 2026-12-23

### Added

- **Agentcut for Windows.** An app you install like any other: no Node.js, no terminal and no browser to set up. Its
  first screen finds Claude Code and Codex, helps you install one or sign in, and connects it with a button. It keeps
  running next to the clock, so your agent can open it, and it updates itself. `npx -y agentcut`
  works as before, with the same features.
- **Use Agentcut from your own agent.** Run `npx -y agentcut connect` once, then ask Claude Code or Codex in any folder
  to "create a video about my bakery using Agentcut" or "open holiday.mp4 in Agentcut". Agentcut starts in the
  background, opens in your browser on the right project, and stops when nobody has used it for 20 minutes.
  `npx -y agentcut disconnect` undoes it, and `npx -y agentcut stop` stops the background Agentcut.

### Removed

- The optional Ming 0.5B voices, their setup and the `--setup-ming` command: the install was several GB and slow without
  a GPU. Voice-overs you already made keep working. Kokoro stays the free local voice. If you installed Ming, you can
  delete its folder to free the space; `~/.agentcut/ming-location.json` says where it is.

### Fixed

- On Windows, Claude Code or Codex installed with npm is found when the user folder has a space in its name.
- The agent and model picker scrolls with the studio's own slim scrollbar, and long thinking levels are no longer cut off.
- Scrolling panels, dialogs and menus all use the same slim scrollbar, also in dark mode, and every button, field and
  checkbox in the studio shares one look and one focus ring.
- Moving a slider with the arrow keys no longer leaves the old value showing after an undo.
- Space on a focused checkbox or switch, and the arrow keys on a focused slider, no longer also move the player.
- Trimming a scene, and undoing it, no longer leaves the timeline showing the old clips with the new video length.
- Trimming a background that plays behind several scenes, or an overlay on one, changes only that clip instead of
  pulling later scenes on top of earlier ones. If you did want the rest to move, one click does that too.
- Dragging a clip while an agent edits the timeline no longer overwrites the agent's change.
- Trimming a clip while another project is opening no longer leaves the first project with the wrong length.
- A trim that can't be saved, or that an agent's edit replaces, no longer leaves the video cut short.

## [0.2.36] - 2026-12-21

### Added

- **Exact Claude versions.** Pick a version such as Opus 5.6 or Sonnet 5.5, or keep the latest of a family.

### Changed

- **One picker for agent, model and thinking level.** A single button under the message box opens a panel
  with the agents, a searchable model list and the thinking levels.
- **Agents work on several projects at once.** A message in one project no longer waits for the agent in
  another. Up to three projects run together; messages to the same project still run in order, and "Run now"
  only stops the agent of its own project.

### Fixed

- Opening another project while one plays no longer starts the new project's preview, and
  the new project opens at its start.
- An agent waiting for you to open its project no longer blocks frame captures in the open project.

## [0.2.35] - 2026-12-10

### Improved

- Phone transfers accept batches of up to 50 videos, images, and audio files (1 GB total) in one project, with a removable file list, upload progress, resumable encrypted transfers, and compatibility checks for older helpers.
- Phone pairing now distinguishes saved pairing from live presence, reports unreachable connections, clears invalid credentials, and offers a fresh QR code through Reconnect phone. Localhost pairing links open the public phone page.
- Refined the Studio tools drawer with aligned icons, descriptive labels, consistent hover states, and a single divider above Theme. Renamed Phone to Connect phone with an explanation of phone-to-studio video editing.

## [0.2.34] - 2026-12-09

### Fixed

- Style Spy search and reference analysis honor the selected agent, model, and reasoning effort. Discovery requests have a total fetch deadline and cancel helper work when the editor times out. Audio analysis scans the full track so narration after a silent opening is still transcribed.

### Improved

- Made optional discovery filters a bordered button with a filter icon and expand indicator, and added an agency-focused example prompt with view and follower thresholds.
- Style Spy stays open when clicking outside; a high-contrast, labeled Close button dismisses it. New searches reset the gallery scroll so loading feedback stays visible.
- Style Spy now accepts natural-language discovery prompts through the project agent, with collapsed optional filter overrides, visible search progress, clearer filter diagnostics and a retry without filters. Added official Monid branding and a shadcn scroll area for video results; replaced remaining native studio dropdowns with shadcn selects.

### Added

- **"What's viral" inside Style Spy.** Discover public TikTok videos through a browser-based **Connect Monid** OAuth flow (free read-only endpoints only, `maxCost: 0`), filter candidates by time window, minimum views, and maximum current creator followers, preview videos in-modal with an Open on TikTok fallback, and click **Make my version** to import the selected video, review a measured breakdown of its Hook, Narrative structure, and Editing style, and choose which aspects to adapt to your project. Also exposed to Claude Code and Codex through `agentcut_viral_status`, `agentcut_viral_plan`, `agentcut_viral_search`, and `agentcut_reference_recipe`.
- **Night Drive Loop in the music library.** A driving instrumental tech-house track (electronic, 123 BPM, 3:24).

### Changed

- Style Spy now completes an agent visual analysis before offering hook, structure, and style adaptation. Monid cancellation/disconnect invalidates late OAuth responses, discovery respects the OAuth workspace context, and TikTok previews wait for player readiness before hiding the fallback timer.

- **A new landing page.** The home page now wears the studio's dark Simple view: a recording of the real
  studio cutting a road trip montage, eight features shown as the sentence you would type next to a picture of the result, an example
  conversation beside the timeline it wrote, and the three setup steps laid out as clips on a timeline.

- **Adding songs to the music library is one command.** `npm run music:add` uploads a song, lists it and
  analyzes it (documented in `scripts/music-catalog/README.md`). Re-running the analysis now measures only new
  songs.

- **Consistent studio side drawers.** Renders now uses the same sliding Sheet drawer as Tools, preserving its scrollable previews, downloads, and export action.

- **Studio tools drawer.** Uses the shadcn Sheet component with slide-in animation and avoids duplicate dividers when sharing tools are unavailable.

- **Compact studio navigation in every view.** A single view selector switches between Simple, Advanced, and Canvas; Tools groups creation and sharing controls. Renders opens a side drawer from any view with previews, downloads, and folder access.

- **Sharing a style is easier to find.** Saved editing styles explains how sharing works (and highlights it when
  you come from Community → Share yours), every saved style has the same Share publicly button, and the demo
  clip can come from a render in any project, not only the open one.

## [0.2.33] - 2026-11-24

### Added

- **Community styles.** A public library of editing styles people made and shared, each with a demo clip.
  Browse it in Styles → Community (search and tags, every rule readable before adding) or on the site at
  `/templates#community`, where each style has its own page with an "Open in Agentcut" button. Adding a style
  copies its reviewed rules into your saved styles; the studio checks them against the catalog's SHA-256 first,
  and the agent is told to treat a community style only as editing rules. Needs the new helper.
- **Share a saved style publicly.** Saved editing styles have a Share publicly button: make a short demo clip
  and poster from one of the project's renders (the helper trims and shrinks it and strips metadata; the render
  isn't changed), add your name and tags, then download a submission zip and open the submission form on GitHub.
  Saved styles now show their demo. Maintainers add submissions with `npm run community:add -- <zip>`
  (see `docs/community-styles.md`).

## [0.2.32] - 2026-11-19

### Changed

- **Cloning a video is faster.** A new `agentcut_clone_setup` tool sets the project's size, frame rate, length
  and sound from the reference in one call and backs up the edit that was there. Agents can ask for up to 24
  measurements in one `agentcut_measure_reference` call and for any 16 frames in one
  `agentcut_inspect_reference` image. The clone guide now gives a fixed order of work, ready-made recipes for
  common text and backdrop effects, and checks with the side-by-side comparison in place of full captures.
- Scenes can import `keys` (a value that follows measured keyframes) and `SourceWindow` (part of a video's
  picture, in step with the timeline) from `agentcut`.

## [0.2.31] - 2026-11-19

### Fixed

- "Render on this computer" no longer fails at frame 0 with `The minimum value for the "mediaCacheSizeInBytes"
  prop is 240MB` when the computer reports little free memory (common on macOS): the helper never asks for
  a media cache smaller than Remotion accepts. A failed local render now shows the reason first, not only
  the end of the stack trace.

## [0.2.30] - 2026-11-19

### Added

- **Style Spy can clone a video.** Choose "Clone the video" to have your agent rebuild a video you have the
  right to use as an editable project: text, captions and graphics are redrawn at the measured size, position
  and frame, and footage and people stay as clips of the original.
- Two Style Spy tools for agents: `agentcut_measure_reference` returns numbers without an image (when a region
  changes, the box and line heights of text, a region's colours), and `agentcut_compare_reference` puts reference
  frames beside the edit's frames on one image with a difference score per pair.

### Changed

- **Style Spy reads the reference from measurements.** The import now measures every frame: hard cuts, flashes
  and transitions are told apart (including animation drawn on twos), shots with the same setup are grouped
  into looks, and things appearing inside a shot are listed with their frame and place. Agents open one frame
  per look and a few packed motion sheets, not a strip per cut, and write one short recipe file.
  References imported earlier are measured again the next time they are used.
- The editor asks for helper 0.2.30, which Style Spy's measurements and cloning need.

## [0.2.29] - 2026-11-17

### Fixed

- Playing a cinematic shot while the camera pans, pushes or whips no longer makes the whole studio flash:
  the preview draws each plane (and its lens-blur copies and reflection) once and only moves it with the
  camera, instead of redrawing all of them on every frame of the move. A glare sweep is likewise a strip
  that moves on its own layer. Exports draw exactly as before.

## [0.2.28] - 2026-11-17

### Added

- Edit by hand on the preview. Click any text or picture to select its clip, drag it to move it, and pull
  a corner to make it bigger or smaller. This works for text, image and video clips and, with this
  version of the helper, for scenes and library components, which move and scale as a whole.
- Double-click text on the preview to retype it. Text clips are edited in place; text from a scene or
  component opens a small field next to it and redraws as you type. Text written into a scene's code
  still needs the agent.
- An "Add text" button under the preview puts a new text clip at the playhead, ready to type in.
- A moved clip snaps to the frame's edges and centre (hold Cmd/Ctrl to turn that off). Corners keep the
  shape; hold Shift to stretch an image or video. On a layout other than the main one, position and size
  are saved for that layout only.
- A moved scene shows a Placement section in the inspector, with a Reset button.

## [0.2.27] - 2026-11-17

### Added

- Give your agent a link to a song, video or image from any site and it saves the file to your project. Protected links, such as Suno songs, need downloading first.

### Changed

- The studio asks you to update a helper older than 0.2.26, which its Voices tab needs.

### Fixed

- Old chat pictures, agent scratch files, render leftovers and deleted styles are cleaned up again when the
  workspace sits inside a linked folder (such as a synced Documents folder). Before, nothing was removed.

## [0.2.26] - 2026-11-12

### Changed

- **Long timelines stay fast.** The timeline draws only the clips and ruler marks in view, the playhead moves
  without redrawing the page, and the preview mounts only the clips at the playhead. "Fit" now fits videos of any
  length, the ruler has steps up to an hour, and you can zoom in to single frames on long videos.
- **Zooming the timeline keeps your place.** Ctrl/Cmd + wheel zooms around the pointer (and no longer zooms the
  whole browser page); the zoom buttons and slider zoom around the playhead.
- **Agents use fewer tokens.** The skill's main guide is half the size (release capture and external MCP rules moved
  to guides read on demand), tool results are compact JSON, `agentcut_status` no longer lists every other project,
  and `agentcut_capabilities` no longer repeats the tool list.
- **Videos get a direction and a layout grid before the first scene.** The craft guide now has the agent write a
  short look sheet (one idea, a returning motif, planned contrast and one surprise, colours and type in real values)
  and build every frame on shared margins, a column grid and a four-size type scale.
- Tool descriptions are shorter; their detailed rules live only in the guides they point to. Captured frames are
  described as attached images, so agents stop opening the saved copies as well.
- Product Launch and Feature Launch now use concrete visual settings, connected shot plans, early opening and proof checks, and review of frames around each cut. Product demonstrations use real evidence; rebuilt UI is treated as an illustration.
- Production builds use Webpack to avoid a font-resolution error in the current Turbopack build. Preset Kokoro and Ming voice samples use the shared sound CDN, with app copies as a fallback.
- The export dialog shows a preview and duration for each video. Select output formats with the format cards. Open Advanced to adjust loudness, watch local videos, or open saved files.

### Fixed

- Stopping the helper also stops a running local render and preview-copy encode, and a cancelled agent or encode
  that ignores the first stop signal is force-stopped after 5 seconds.

### Added

- Project Assets now has a local Voices tab for Kokoro and Ming, with included preset samples, cached custom previews, and voice-over creation. Ming supports CPU-only and NVIDIA GPU setup, with confirmation, disk space and memory requirements before downloading. Woof is no longer offered.
- Optional Ming 3.0 0.5B voice generation on CPU or NVIDIA GPUs, with named English voices and voice/delivery description modes. Setup supports a separate drive for all model, runtime and cache files.
- The export dialog shows progress for the full batch above Cancel export. Progress includes saved files when you retry and continues when saving starts.

## [0.2.25] - 2026-11-06

### Added

- Feature Launch joins Product Launch and How-to in chat. It asks for the feature before an empty request uses model tokens, then follows a benefit, demonstration, result and next-step guide in its own canvas video.

## [0.2.24] - 2026-11-05

### Added

- Product Launch in studio chat starts a launch video with your message and attachments. Written launch requests use the same guide for real proof, brand assets, camera work and sound.

- Export selects named canvas videos separately from output formats. Only the current ready video is selected at first. Each file uses its video's code, assets and output folder, with checks for edits, missing targets and changed formats.
- Free local Kokoro voice-over is the default, with 28 American and British English voices and included preview samples. First generation downloads and caches the model. Paid providers require explicit selection; local errors never call a paid service.

- Studio chat shows “Waiting for your reply” and the needed input near the composer when a completed response asks for a reply or lists blocked-work choices. A brand-red border and solid question badge make it visible in both themes.
- How-to in studio chat starts a task-focused tutorial with your brief and uploads. An empty request asks what to teach locally before calling the agent; the answer uses the normal chat send path.
- Video workflow notes record the approved Agentcut v2 launch example and a measured run baseline for future improvements.
- Independent text/guide reads can be grouped in one bounded request. A read-only review planner targets changed shots, broadens shared or timing changes, and retains final full-picture and sound checks.

### Fixed

- Cancelling an export during its final file check stops the render. Long words in local speech no longer produce empty audio requests.
- The export dialog uses a wider two-column desktop layout, fixed summary and actions, and keyboard-accessible scroll areas. It stacks on small screens.
- Style, Style Spy and Cinematic controls have their own bounded rail. They clear the canvas header and stay above the timeline when the upper pane is short.

- Canvas zoom and Fit View icons and the React Flow attribution follow the Studio theme when it changes, with readable contrast in both modes.
- An empty How-to click on an existing video asks for the task locally before it creates a video or calls the agent. Old launch history and incidental assets no longer bypass that question.
- An empty Product Launch request asks for a product URL or description in chat before it calls the agent. The next Send keeps the launch request and runs once.
- New launch and tutorial requests on an existing edit create a separate video in the same canvas. Explicit edits keep their target; ambiguous requests ask where to work. Original media and edits stay intact, and retries reuse one target.

### Changed

- The Projects menu indents each project under its date and hides the scrollbar while you scroll.

## [0.2.23] - 2026-11-05

- The project picker opens at the current project and highlights its date. Each reply groups its reported token use with its work summary. In the advanced editor, the chat shows the playhead and selection below the message controls.

- Canvas cards use sharper thumbnails when zoomed in. Press Play to expand the card into the playing preview. The transition respects reduced motion.

- Dragging a canvas card or the timeline divider updates its position directly and saves it on release.

- Canvas cards can show a thumbnail from the edited composition, including videos built from scenes.

- An existing video opens as one canvas card. Its voice takes, music, sound effects, and footage stay in Assets and on the timeline.

- Play on a canvas card opens the full preview and starts playback with one click.

- Canvas cards now have controls to delete a clip or a version and hide a source. The creation dialogs explain what each action creates.

- Choose Wide or Mobile on the canvas to save the selected clip’s format. The canvas shows source connections for the selected clip and names the recordings it uses.

- Fixed a flash when dragging a clip or source card on the studio canvas.

- The studio canvas connects source recordings to independent clips. Select a clip or version to edit its timeline, chat about it, or export it. The agent can assemble excerpts from several recordings in any order.

## [0.2.22] - 2026-11-04

### Added

- Style Spy can inspect up to 16 consecutive source frames and crop a caption or graphic. Reference
  analysis records the frame rate and the frame number of each detected cut, including rapid cuts.
- The Style Spy workflow directs the agent to save a reusable motion recipe and compare the edit
  with it. The report separates timing and layout differences from intentional content changes.

### Fixed

- Studio excludes hidden reference files before it counts assets against the panel limit.

## [0.2.21] - 2026-11-04

### Added

- Watch local videos without the helper: choose a video or folder on the connection screen or in Export. Files are played directly in the browser and are not uploaded. Export also shows a copyable renders folder path after connecting.

- Export offers 4K (2160p) for sharper text and shapes without changing the project layout. The output dimensions are shown before export. Smaller source images and footage are enlarged without new detail. Computer 4K export requires an updated helper.

- The project picker groups projects by date and keeps name/date search visible above the scrolling list. All projects are available. Projects can be created inside a date group or moved with drag and drop or a date picker, without changing their files or agent sessions.

- Chat shows reported token use for each request and a saved project total, including cached input. Totals update when a request ends and remain after starting a new conversation.

### Changed

- Maximum quality computer exports use less H.264 compression to retain fine detail, with larger output files.

### Fixed

- Open folder and Show in folder launch visible Explorer windows on Windows. The helper now reports launcher errors instead of silently discarding them.

- Computer exports capture lossless PNG frames before H.264 encoding. This removes the extra JPEG compression that caused marks around text and flat colours, including at Maximum quality. Frame capture can take longer.

- Clearing a running conversation keeps its token total correct and prevents late results from restoring cleared messages.

- Running chat requests keep their project when the user opens or creates another project. Queued requests keep their original editor context. External agents cannot move an unrelated running conversation when they create a project.

- The phone editing choices heading sits inside its panel without overlapping the border.

## [0.2.20] - 2026-11-03

### Fixed

- Projects cannot be deleted while a smaller copy is being created. Smaller copies accept accented file names, and a timing-record error does not mark a saved video as failed.

### Added

- The phone upload page recommends recording at 1080p for faster uploads and editing, and explains that output size does not change camera settings or the original upload size.

- Phone uploads have saved Social video / Light cleanup modes, Automatic / Clean / Bold visual styles, and 1080p / 720p / Project size output choices. New uploads default to Social video at 1080p with high quality. Written instructions override editing mode and style; retries keep the original job settings. The helper uses a dedicated editing guide with timestamped audio, caption, and visual review notes. Desktop defaults and existing jobs are preserved.

- Rendered video cards include Create smaller copy with 1080p/720p and quality choices. The helper resizes the finished video without another AI edit, preserves the original, and saves a separate MP4. Existing phone links are unchanged.

### Changed

- Export includes Project size, 1080p, and 720p resolution choices for browser and computer renders. Smaller exports preserve the composition layout and frame rate without changing the saved project or enlarging smaller videos.
- Export offers all four standard formats directly, preserves existing format resolutions, and provides High quality / smaller file and Maximum quality choices for browser and computer renders. Computer quality controls require an updated helper.
- Local and automatic phone exports use high-quality H.264 compression with a slower encoding preset to reduce file sizes. Resolution, frame rate, and audio settings stay unchanged. Encoding can take longer; the size reduction depends on the video.

## [0.2.19] - 2026-11-03

### Fixed

- Phone connection limits cannot be bypassed with alternate initialization paths. Slow uploads no longer use the coordinator's 30-second lock, and cleanup runs in order with transfers.

### Added

- Finished phone videos now open on a private result page with Watch, Download, and Delete actions. Opening a link loads only the video details. Deleting the online copy disables the link and keeps local project files. Links have access to one result and expire with the video after three days.

- Connect a phone once with a private QR link. Record or select a video at `/phone`, add edit instructions, and send it to the computer helper. An optional automatic-send setting uses saved instructions.
- Encrypted phone uploads and results, with a persistent queue, transfer retries, three-day expiry, and connection removal from either device. The helper saves the original, runs the local agent, renders the edit, and returns a downloadable video. It opens a background studio when no desktop studio is connected.
- Interrupted edits are reported without starting the same agent turn again. Local project files remain available for recovery. Phone transfer requires the updated share Worker with its Durable Object binding and an updated helper.

## [0.2.18] - 2026-11-03

### Added

- **Agentcut cleans up after itself.** The helper keeps its own files bounded, when it starts and every six hours, and never touches your projects' files:
  - Fast-seeking copies: removed when their footage or project is deleted, after 14 days unused, and beyond 10 GB in total, oldest first.
  - Local renders no longer leave links to your assets in `.agentcut/render`, which kept deleted footage on disk.
  - Chat pictures are capped at 150 MB per project, oldest first.
  - Agents keep their throwaway files (test captures, contact sheets, backups before risky edits) in `.studio/scratch/`, cleared after 14 days and kept under 500 MB per project.
  - Deleted editing styles are emptied after 30 days; interrupted share imports, unfinished copies, old ffmpeg builds and the helper's log are cleaned up too.
  - Cleanup skips linked scratch folders. Cleanup errors do not change a render's result, and projects cannot be deleted during a local render.
- Added 50 generated b-roll entries from Sume, with provider credits.

### Changed

- Show the latest additions first on the b-roll page.

## [0.2.17] - 2026-11-02

### Added

- **Much faster scrubbing.** Dragging the playhead now draws only the frame under the pointer and keeps the last picture on screen until the next is ready, and the playhead follows your pointer at once. Exports and captures are untouched: they always use your original files at full quality.
  - Footage: the helper makes a fast-seeking copy of slow-to-seek video in the background (sparse keyframes, or larger than 1080p) and the preview switches to it when you pause. In our test with 4K footage, the slowest seeks went from about 800 ms to about 80 ms. Copies live in `.agentcut/proxies` (up to 20 GB, oldest removed first) and can always be made again. HDR and transparent video keep playing from the original.
  - Going back over frames you've just seen shows them instantly.
  - Scenes too heavy to draw during a drag get small pictures rendered while the preview is idle, shown while you drag. Letting go always draws the real frame.
  - Timeline film strips read from the copies too, and decode with WebCodecs where they can.
  - For agents: `agentcut_preview_check` and `agentcut_status` now report how long seeks take, per clip.
- **Colour grading.** A real grading toolset, drawn on the GPU so the preview, captures and exports match, with dithering so skies and gradients don't band. Existing grades render exactly as before.
  - Exposure, temperature and tint, highlights, shadows, whites, blacks, vibrance and levels, plus colour wheels, RGB curves, an eight-band colour mixer and skin protection.
  - Waveform, RGB parade, vectorscope with skin line, and histogram in the Color section, rendered with the export's renderer. Hold the eye button to compare with the original.
  - 18 original looks with live previews from your own frame, `.cube` LUT import with a strength slider, and saving a grade as a `.cube`.
  - Match shots: even out exposure and white balance across a whole timeline in one click. Match a reference: build a LUT from an image or video. Both report the measured result.
  - Person and background grading using the person cutout, with presets such as Subject pop and Colour on black and white.
  - Whole-video grades, adjustment layers on the timeline, and grades that change over time with key frames.
  - Grain, halation, bloom and vignette, sized to the frame so they look the same at any resolution.
  - For agents: `agentcut_color_check`, `agentcut_match_shots`, `agentcut_match_look`, `agentcut_grade_subject` and `agentcut_color_looks`, and `references/color.md` in the skill.
- **Modern AI-generated b-roll.** The b-roll library now also has 39 modern clips (tech, science, work, cities, nature, people), labelled as AI-generated, next to the public-domain archive.
- Delete saved editing styles from the Styles dialog, with confirmation. Existing videos are unchanged.
- Put text and graphics behind a person. Ask your agent, and it cuts the person out of just the frames it needs, on your computer, and places them on their own layer above the graphic. Preview and exports show the same result. The first use downloads a model of about 26 MB.
- Save reusable editing rules with the plus action beside Styles in Simple and Advanced view. Name a style, let the agent inspect the project and available edit history, then use it on different footage from Saved editing styles. Keep existing talking-head looks and video preset kits. Add validated helper saves that do not overwrite existing styles.

- Expose the packaged video skill and guides as MCP tools and resources, with a capability index and startup instructions. Let external agents read and edit project files, inspect toolkit code/styles and already allowed app source folders, and copy preset assets without a shared disk. Return capture and contact-sheet images directly through MCP for visual review.

- Build story edits from recorded action times, with editable source cuts, beat headlines, explanations, opening and closing cards, and a persistent demo disclosure. Remove automatic zooms from the default edit.
- Support paced typing and local-only reply actions in explicitly approved, marked synthetic demos. Keep live send and credential controls blocked.

- Require a browser-based story and shot plan before release capture, with observed evidence, intended visible changes, and a persistent label for explicitly approved demo footage. Refuse a capture made only of static crops.
- Record a visible cursor, smooth movements, and click feedback through the helper's page recorder, without using Agent Browser's separate cursor encoder.

- Create local announcement drafts from a website URL and release description through MCP. The helper manages Agent Browser, Chrome, FFmpeg, a separate sign-in profile, real page recordings, and editable titles, scene cuts, labels and focus moves.
- Save release-video jobs with progress, sign-in and preparation pauses, resume, cancellation, restart recovery, and exact project links. Show job status and resume/cancel controls in the studio. Announcement is supported; how-to and promotional remain planned.
- Add a prepared Chat with Website Instagram sample and an opt-in end-to-end capture test. The sample uses no live account data and sends no messages.

### Fixed

- Clip deletion from the inspector preserves edits made while confirmation is open and checks the current project and track locks.
- Replacing footage at the same path invalidates its preview copy and requests a new one.
- Releasing the playhead waits for the final frame before resuming playback. A new drag or project change cancels an unfinished wait.
- Clip colour measurements apply only visible adjustment layers above the clip, in their original order.

- **The b-roll page opens right away.** It shows a small starter set first, instead of downloading the whole catalog (about 23 MB) before the first thumbnail; the full catalog loads on your first search or filter.
- AI-generated b-roll clips are no longer credited as public domain.
- Remove the extra scrollbar beside the Styles tabs and wrap the tabs on narrow screens.
- Keep person cutouts aligned at different playback speeds, invalidate cached cutouts when source files change, and avoid applying results after timing or track permissions change.
- Open media without a Windows command shell, and reject links to scripts or folders.
- Allow browser setup to retry after a failure, close retained release browsers when the helper stops, and block linked MCP paths that could expose private project files or bypass file validation.

- Preserve the full creative and review workflow for website how-to videos while stopping repeated render-timeout retries and serializing heavy page checks so timed-out work cannot build a hidden backlog. Expose the active page check in agent status and reuse working setup.

- Wait for app controls to be visible before recording preparation, and wait for selected tabs to finish switching. Resume failed release jobs with their saved browser profile, keep the visible demo browser open on failure and completion, and reuse a connected editor tab when opening the draft.

- Open the project selected by a studio link instead of the last local project. Local links can select a second helper port for an isolated workspace.
- Wait for the preview player to update after a project sync before starting an MCP playback check.

- Release decoded audio after computing timeline waveforms, and limit the video thumbnail cache without retaining object URLs.
- Keep visible video thumbnails after cache eviction, and replace old thumbnails when a clip's video source changes.
- Capture timeline scene previews as small still images, one at a time, instead of keeping many complex scenes mounted in Advanced view. Limit the still cache and cancel queued captures when their tiles close.

### Security

- Claude Code's shell now runs in a sandbox on macOS and on Linux with bubblewrap and socat, so a malicious file name, web page or video can't use it to reach your whole computer. It writes only to the workspace and reaches only npm and the agent's sound sources (add others with `--allow-domain`). Claude Code can no longer open SSH keys, cloud credentials, browser logins or your provider keys. Windows has no sandbox: the helper says so when it starts.
- "Open" only launches video, audio and image files, never scripts or apps.
- Reference imports and transcription only read real media files, so a playlist disguised as a video can't pull in other videos from your computer.
- Shared projects can't bring their own agent instructions (`CLAUDE.md`, `AGENTS.md`, `.claude/` and similar), and the share dialog now says that scene code can reach your agent.
- The agent treats file names and downloaded content as data, not instructions.

### Changed

- Ask for confirmation before deleting clips or tracks, clearing drawings, discarding recordings,
  removing queued messages or removing provider keys. Inspector sliders preview edits on the affected clip.
- Restore saved timeline or project settings when the helper rejects invalid edits.
- Require helper 0.2.17 for the colour format and adjustment tracks.

- Use Moonshine's full-precision decoder for speech input, for more accurate words. The voice model is now about 250 MB, so existing users download it once more.
- Keep voice download progress below 100% until both model files finish downloading.
- Make the first voice model download clear: a message explains it, and the microphone button shows the percentage, including after you release it.
- Remove the standalone New project button from the studio header; project creation remains available in the project picker.
- Move the soft, warm gradient in Simple view to the left chat area, with a gradual fade toward the preview.

## [0.2.16] - 2026-10-29

### Fixed

- Finish cancelled local transcription requests even if the editor does not reply, and remove completed jobs from the active list.
- Exclude generated vision files from lint checks and show an update notice for helpers older than 0.2.16.
- Give the render download button an accessible name.

### Added

- Open the music library without re-rendering the chat and editor. Show an initial page of songs and load more on scroll or request; search the full built-in catalog. Keep the mounted list, search, selected song, and audio player when the sidebar closes, and remove the extra code load on first open. Audio still loads only when Play is pressed, with a clear loading state.
- Show “Hold to record” on speech input buttons, with visible Listening and Processing states. Keep Simple view's action controls and Send on one row, with a wider chat panel on desktop and compact spacing on phones. Use the shared shadcn tooltips across editor controls, music, styles, and library pages, including keyboard access for disabled controls.
- Show a larger, readable preview status panel while an agent edits or checks playback. Keep the preview visible, use the active agent's name, and respect reduced motion without estimating progress.
- Use press-and-hold dictation for the microphone, touch, and keyboard. Releasing stops capture and keeps the words without sending. Keep the mic icon visible while listening, loading, finishing, hovering, focused, or disabled.
- Place Simple view chat on the left and the video preview in the center on desktop, with music on the right. Keep conversation visible above the composer, without a collapse toggle. Dock the persistent music player inside its sidebar and stack the panels on narrow screens without resetting drafts or selections.
- Center a visible speaker on explicit agent request with local MediaPipe face detection and a smoothed, variant-specific crop path across the full displayed clip, with dead-zone motion, bounds and brief detection-loss holds. Preview and exports share the path; reset and Undo restore prior crop/path settings. An explicit static mode remains available. Ambiguous or weak detections return useful next steps without choosing a person. No framing control is added to Simple view.
- Add modular transcription with Local Whisper and user-key AssemblyAI, common word timings/provenance, capability discovery, explicit provider preference, job progress and cancellation. Cloud transcripts request filler words; audio uploads and provider charges are stated in settings.
- Expose Voice-over and Transcription settings in Simple view. Split existing voice-over providers into registered adapters and share helper-side credential storage without changing their synthesis payloads.
- Add Signal, Studyroom, Afterglow, and Fieldnote styles with distinct preview reels and editing guides for speech cleanup, framing, B-roll, sound, and color. Sync the guides to the helper.
- Use the existing shadcn ScrollArea in both style galleries. Add centered and lower-third title layouts, and separate Fieldnote's editorial cards from Snipwork's paper collage.
- Open the studio in a simple view with a centered video preview and a shared request composer.
  Switch to the advanced editor at any time without losing the project, draft, attachments, or selected options.
- Upload footage or record yourself from an empty preview, or describe a new video with text, voice, files, or a product link.
- Prepare edits with quick actions, select a style from a scrollable gallery, and preview songs from the existing music library.
  Style and music selections remain visible and removable in the composer. Choose a song or let the agent choose.
  Press Send to apply the request with the selected agent, model, and thinking level.
- Access the existing drawing tool from the simple composer. File, frame, recording, and voice controls have separate spacing.
  Choose landscape (16:9), portrait (9:16), square (1:1), or portrait (4:5) near the preview; custom project sizes remain available.
- Welcome users without an open project with an animated idea box and a clear New project action, with a static reduced-motion version.
  Empty projects use a compact frosted-glass upload panel over a large animated idea box, polished copper-and-gold creative illustrations, and moving warm light. Background motion stops when video content is present and has a static reduced-motion version.
- Browse music in a non-blocking glass sidebar while writing a request. Play/Pause and a seek bar with elapsed time and duration let you audition songs; Use stages a selection until Send. Keep loading inside the sidebar to prevent the editor flashing when music opens.
  A separate Now playing card stays visible while browsing other songs and slides beside the library on larger screens.
  The seek control shares the timeline zoom slider's styling, and playback and selection controls stay inside padded card and row borders.
  The idea-box lids stay attached to their hinge edges as they open.
- Keep drawing toolbar controls visible before hover in Simple view by using matched popover background and text colors.
- Seek through the Simple view video preview with a compact playback slider and current/total time. The slider uses the timeline zoom design, supports dragging and keyboard control, and is disabled while the agent edits.
- Recognize attached images and recorded or uploaded videos from compact composer thumbnails, with filenames, remove controls, and file-icon fallbacks when a preview is unavailable.
  Video thumbnails explicitly decode a small frame instead of waiting for metadata-only playback. Click a media card to inspect an image or play and seek a video without losing the draft. Selected styles show their real gallery preview beside the name.
- Explain request readiness near Send. Footage with a selected style or music can use a clear prepared request without typed text; missing input is identified before sending.

### Fixed

- Keep delayed uploads and asset refreshes from changing a different project. Preserve timeline edits made while video metadata loads, and reject invalid video durations.
- Wait for empty-preview uploads before sending a request. Keep format changes tied to their original project.
- Keep the empty-project upload controls reachable on short screens, and remove conflicting opening instructions from the line-art style.

## [0.2.15] - 2026-10-29

### Added

- Show saved render times in Latest renders and the Renders tab for new local and browser exports.
  Show local render elapsed time in minutes and seconds. Existing videos without timing records remain unchanged.

- Speak instead of typing anywhere you prompt the agent: the chat, the pencil on the preview, the ask
  bubble on the timeline playhead, file and component asks, Cinematic, Style Spy and video style forms. Click
  the mic, or hold Ctrl+Space (tap it to keep listening, tap again to stop); it goes to the box you're in, else
  the open pencil or ask bubble, else the chat. Words appear while you talk. Speech is recognized in the
  browser with Moonshine (English), so no audio leaves your computer; the model (about 150 MB) downloads on
  first use.

### Fixed

- Keep cinematic scene content mounted when export motion blur starts or stops.
- Keep local render progress compatible with frame-count output, and hide timing records for uppercase MP4 filenames.
- Reload preview bundles after a helper restart instead of keeping stale scene code.

- Bound cinematic motion-blur surfaces during export and skip off-screen plane copies, reducing
  graphics memory use during camera moves without lowering the output resolution.
- Limit local render workers using available memory (two by default) and bound media caches. Show
  frame counts, elapsed time, and warnings when frame progress stops; keep diagnostic progress in
  the helper log. Correctly read progress split across process output chunks.
- On Windows, include available virtual memory when choosing render workers and cache sizes;
  free physical RAM alone can hide an exhausted system memory limit.

- Draw cinematic preview floors as screen-space grids clipped to the video frame, replacing
  transformed SVG mask tiles that triggered black bars across the editor. Preview floors use a
  simplified grid without floor glow or depth blur; exports retain the full-quality floor.
- Reduce graphics load by skipping off-screen plane copies while keeping their content mounted,
  containing timeline thumbnail painting, and clipping stage content before motion blur.

- Stop voice capture when a prompt closes or becomes unavailable, including while microphone permission
  is pending. Recover from speech worker failures, use CPU recognition if GPU setup fails, and prevent
  overlapping model requests when switching prompts. Wait for dictation to finish before sending forms.

## [0.2.14] - 2026-10-28

### Fixed

- Install missing workspace dependencies before building previews, so shared projects and older workspaces can load components such as 3D devices without first exporting a video.

### Changed

- The landing page loads faster: the hero draws its timeline film strips once the page is idle, the styles carousel loads as you scroll to it, the demo clip downloads once instead of twice, and the hero media is smaller and cached.

## [0.2.13] - 2026-10-27

Update the helper with `npx -y agentcut@latest` to use model and thinking-level selection.

### Added

- Choose the agent model and thinking level in chat. Choices are saved per agent and retained for queued messages.
- Search library music by tempo, energy, vocals, mood, genre, and instrument. Results include intro, drop, and ending information.

### Fixed

- Read Codex defaults from the root TOML settings, without using inactive profile settings.
- Keep matching music aliases in category and name searches, and return all explicitly requested track ids.
- Preserve flex, grid, and padding layout inside cinematic planes when they are not clipped by the camera.
- Load the music library without a custom music CDN setting.
- Close Style Spy after selecting **Copy this style**.
- Free disk space during b-roll indexing and recover from repeated model responses.
- Scrubbing a cinematic shot with lens blur (a racking focus, a macro sweep that passes the lens) no longer
  makes the whole studio flash: the preview keeps a plane's blurred copies mounted and only updates them,
  instead of rebuilding them and their content on every focus change. Exports draw exactly as before.

## [0.2.12] - 2026-10-27

Update the helper with `npx -y agentcut@latest` to create and import share links.

### Fixed

- Keep share import progress visible when the helper connects. Concurrent imports use separate
  temporary folders, and duplicate project names stay within the studio's folder-name limit.
- Reject alternate chunk names that could bypass the share Worker's storage limit, and fix its type check.

### Added

- Hosted sharing at `share.vladpalacio.com`, with encrypted files in the media bucket's `shares/`
  folder and a three-day expiry rule that does not affect sound effects or other media.
- **Share a project with a link.** Click **Share** and send the link: whoever opens it gets the whole
  project (scenes, timeline, notes and assets) in their own Agentcut with one click, even if they start
  the helper only after opening the link. Files are encrypted on your computer and the key is part of
  the link, so the server never sees them. Links expire after 3 days; projects up to 1 GB without their
  renders. Renders and the chat aren't shared. Needs the new helper on both ends.

## [0.2.11] - 2026-10-26

Works with helper 0.2.0; update to 0.2.11 (`npx -y agentcut@latest`) so your agent can search and add
archival b-roll. Same release as 0.2.10, whose helper couldn't be published to npm.

### Fixed

- **The b-roll page finds its catalog.** The site build now receives the catalog's address.

## [0.2.10] - 2026-10-26

Works with helper 0.2.0; update to 0.2.10 (`npx -y agentcut@latest`) so your agent can search and add
archival b-roll.

### Added

- **Archival b-roll, free for any video.** Your agent can search public-domain shots from old films
  (1900s–70s industrial films, newsreels, NASA and government films, home movies) by meaning, "lonely
  city at night" or "crowd celebrating", and drop them into your video at full quality: b-roll under a
  voice-over, or a matching shot for every line of a lyric or transcript video. `agentcut_broll_search`
  and `agentcut_add_broll`. Search runs in your browser; the catalog keeps growing.
- **A free b-roll page.** Search the same catalog at `/b-roll`, hover to play, download any shot.

### Changed

- **Music never comes from web downloads.** Your agent uses your file, the Agentcut library, Lyria with
  your Gemini key, or music it composes, instead of slow and unreliable CC0 downloads.

### Fixed

- **Pictures the agent looks at show in the chat again.** Images it read from its own scratch folders or
  from outside the project showed as broken; the chat now keeps a copy of each one, as it does for frames.

## [0.2.9] - 2026-10-25

Works with helper 0.2.0; update to 0.2.9 (`npx -y agentcut@latest`) so your agent finds sounds in one call
and adds up to 40 at once.

### Changed

- **Finding sounds takes one call.** The sound effects catalog returns a compact index of the whole
  library, then full details for the sounds your agent picks, instead of making it page through every
  category; it can add up to 40 sounds at once.

## [0.2.8] - 2026-10-25

Works with helper 0.2.0; update to 0.2.8 (`npx -y agentcut@latest`) so your agent can search and use the
sound effects library.

### Added

- **A sound effects library, nothing to install.** 276 effects ship with Agentcut: 55 original recordings
  (clicks, pops, swooshes, whooshes, impacts, dividers) plus 221 designed sounds from the
  [earshot](https://github.com/Leonxlnx/earshot) bank (risers, logo stings, sub drops, shimmers,
  notification chimes, glitches, typing, shutters). Each is described by what it actually sounds like,
  what it's for, its timing and a volume that evens out its loudness, so your agent picks and places the
  right one: `agentcut_sfx_catalog` and `agentcut_add_sfx`.

### Changed

- **Better sound by default.** Your agent uses the recordings first, the designed sounds next and
  downloads last, and no longer synthesizes its own effects when the library has one.

## [0.2.7] - 2026-10-25

Works with helper 0.2.0; update to 0.2.7 (`npx -y agentcut@latest`) so your agent knows how to film macro
focus shots.

### Added

- **Macro focus shots.** Your agent can now film extreme close-ups of a screen with a macro lens: one
  line sharp, everything else melted, drifting slowly. Used sparingly, for the detail worth savouring.

### Fixed

- **Real depth of field in close-ups.** Lens blur now follows the part of a screen that's on camera,
  with a ladder of blur levels, so a wide aperture gives a crisp focus band and strong falloff instead of
  a faint soft-sharp mix; screens that pass the camera in a close-up are drawn up to the lens instead of
  vanishing.
- **The 3D MacBook is truly space black.** At low, front-facing angles the deck mirrored the bright studio
  and read light grey; dark finishes now reflect less, like real dark anodising, and `space-black` is a
  deeper charcoal (`#3d3c40`).

## [0.2.6] - 2026-10-25

Works with helper 0.2.0; update to 0.2.6 (`npx -y agentcut@latest`) so your agent knows the new device
colours and models.

### Added

- **Phones in colour.** A colour iPhone for scenes (`Device3D model="iphone-color"`) in graphite,
  lavender, mist blue, white, cosmic orange or your brand colour, for turn-arounds and colourful lineups.
- **Bring your own device models.** `modelSrc` loads your own GLB from the workspace library, e.g. the
  free, highly detailed "MacBook Pro 14-inch M5" from Sketchfab (`model="macbook-pro"`),
  whose licence doesn't allow it to ship with Agentcut. Your agent tells you where to get it and uses it
  for laptop shots when it's there.

### Changed

- **A better built-in 3D MacBook.** Space black by default (new `space-black` finish), black keycaps with
  bright, crisp legends, speaker grilles, and softer studio lighting for laptops and displays, so the
  aluminium and the keyboard no longer wash out to grey.

### Removed

- **The flat 2D MacBook frame** (`Screen kind="macbook"`). Laptops are 3D now (`Device3D` `macbook` or
  `macbook-pro`); a scene that still asks for the flat frame gets a frameless screen.

## [0.2.5] - 2026-10-25

Works with helper 0.2.0; Cinematic Mode needs helper 0.2.5 (`npx -y agentcut@latest`), which brings your
agent the cinematic and loops guides, the toolkit's types and three.js for local renders.

### Added

- **Cinematic Mode.** A new tab next to Style Spy turns screenshots and screen recordings into a premium
  product film: a real 3D camera (tilt, orbit, push-ins, whip pans with motion blur), lens blur that follows
  the depth of each screen, UI pieces lifting off the glass with real shadows, light sweeps, reflections and
  floors. Every take rolls a new direction (mood, camera, signature move, backdrop, type, cuts) and your
  agent directs a different film around it; on **Another take** your agent backs up the previous cut
  first. The agent checks every shot in wide and mobile before it hands off.
- **Real 3D devices** for scenes: an iPhone 16 Pro Max model (by MajdyModels, CC BY 4.0), a MacBook with a
  lid that opens and a Studio Display, lit like a product studio and drawn through the same camera
  (`Device3D` in `agentcut/components`), plus flat browser, MacBook, iPhone, iPad and monitor frames.
- **Motion loops, with their own page.** 44 original seamless loops in your brand colours: animated
  backgrounds, shapes, symmetry (kaleidoscope, mandala, spirograph, mirror tiles, sunburst), shape morphing
  (circle → square → triangle → star, liquid metaballs), little games (Snake, Pong, falling blocks, Game of
  Life gliders), physics (Newton's cradle, gears, dominoes, liquid fill) and generative pieces. Each has dark,
  brand-colour and paper tones, a layout seed and motion blur in exports (also on transparent loops).
  Browse them live at `/loops` (recolour every loop with your brand colours; one page per loop with
  copy-ready usage), use them as
  `motion-loop` clips or in scenes (`LoopCanvas`), and your agent can write new ones and save them to the
  workspace library. The agent now builds every video's palette from your brand colours and rotates loops,
  tones and shapes so no two videos look alike.
- **"Generated by an agent" effects.** `Dot Trace Title`: a headline traced in dots that resolves into the
  type. `GenerateReveal` for scenes: a screenshot builds itself with dotted wireframes, a dotted fill of its
  own pixels and an agent log, then the real UI resolves block by block (also on a 3D screen).
- **Drop or paste files into the chat.** Images, videos, audio and fonts dropped from your computer onto the
  chat box, or pasted (a screenshot from the clipboard), are added to the project's assets and attached to
  your next message, so the agent knows exactly what you mean.
- **The cinematic toolkit** in `agentcut/components` (`Stage`, `Plane`, `Screen`, `Lift`, `Group`,
  `Backdrop`, `Floor`, `Glare`, `PlaneVideo`): 3D drawn the same way in the preview and the browser export,
  with soft lens-blur edges in both. Screen recordings in a Plane play their sound once, and stay playing
  through focus changes.

### Fixed

- Motion component fonts no longer hold an export forever when a render is discarded or a font fails to
  load.

## [0.2.4] - 2026-10-24

Works with helper 0.2.0; update to 0.2.4 (`npx -y agentcut@latest`) so your agent can check preview smoothness
(`agentcut_preview_check`), follow the new preview performance rules, and see what each clip draws.

### Added

- **Smoother previews, measured.** The studio records how smoothly the preview plays, per clip: dropped
  frames, loading stalls and freezes. A clip that can't keep up shows "Preview drops frames in …" under the
  video. Your agent sees the same numbers in `agentcut_status` and can run `agentcut_preview_check` to play a
  range muted and measure it (your playhead, play state and sound come back afterwards), then make heavy
  scenes lighter with new skill rules that keep every rendered frame identical. Exports always render every
  frame at full quality; this only concerns the live preview.
- `agentcut_capture_frames` takes `region` and `scale` up to 2, for a sharp crop of one part of a frame.

## [0.2.3] - 2026-10-24

Works with helper 0.2.0; update to 0.2.3 (`npx -y agentcut@latest`) so your agent follows the new Style Spy
steps for empty projects.

### Changed

- **Style Spy** on an empty project asks what your video is about, then builds a new video in the
  reference's style for your topic, with labeled placeholders where your own footage goes and a list of
  what to send. Before, it tried to restyle a video that wasn't there.

## [0.2.2] - 2026-10-24

Works with helper 0.2.0; update to 0.2.2 (`npx -y agentcut@latest`) for X links in Style Spy.

### Added

- **Style Spy** takes X (Twitter) links too: paste an `x.com` or `twitter.com` post with a video.

## [0.2.1] - 2026-10-23

Works with helper 0.2.0; update to 0.2.1 (`npx -y agentcut@latest`) for the render and project fixes.

### Added

- **Pencil**: click the pencil under the preview, draw on the video ("a circle here, a line from it to the
  middle") and say what you want. The agent gets that frame with your drawing on it, strokes numbered in
  the order you drew them, and each stroke's path in video pixels, so it can place things exactly and
  move them along the line you drew. Esc closes it, ⌘Z takes back a stroke. Older helpers still get the
  drawing, in the message text.

### Fixed

- A reply that was running when the helper stopped no longer stays stuck on its last step (e.g.
  "transcribing") forever: it shows as stopped, so you can send the message again.
- The studio no longer jumps to another project while you work. When an agent busy with another
  project needs to see it (capture frames, export…), a bar above the preview asks you to **Open** it
  (or **Not now**) instead of switching for you, and a project an agent creates from another chat is
  offered with a toast. A slow project load can no longer replace the project you switched to.
- Local renders that crashed partway through (often seen as "delayRender() … was called but not
  cleared" on an image or video) now retry with full Chrome, and later renders use full Chrome right away.

## [0.2.0] - 2026-10-22

Needs helper 0.2.0: stop the helper and run `npx -y agentcut@latest`.

### Added

- **Style Spy**: copy the editing style of a video you like. Paste an Instagram, TikTok or YouTube link
  (the download starts on paste) or drop a video file, then click **Copy this style**. The agent copies
  the layouts and when they switch (split screens, full-screen cards), cut rhythm, captions and how they
  animate, motion graphics, transitions, zooms, color and effects, using your own footage and brand,
  and tells you what it couldn't match.
- Helper: reference importer. It downloads public videos itself with yt-dlp and ffmpeg, fetched on first
  use into `~/.agentcut/tools` with checksums verified (nothing installed system-wide; yt-dlp stays up to
  date). Progress shows in Style Spy, failures have plain reasons, and a link that needs a login can be
  retried once with your browser's login (**Retry with my browser login**; used for that video only,
  never saved).
- Helper: each reference gets cut detection, a frame per shot with an overview sheet, and motion strips
  (the hook, every cut, a stretch of captions) so the agent sees how things move, not just single frames.
- Helper: MCP tool `agentcut_import_reference` for links pasted in chat.
- **Record**: record talking-head takes from your camera in the studio. Countdown with beeps, **Stop**,
  **Discard** (throw the take away and start again), review, **Retake** or **Use take**. Takes are
  H.264/AAC MP4 (1080p), land at the end of the Footage track, and are attached to the chat so you tell
  the agent what to do with them.
- The editor version is shown next to the logo, linking to this changelog; the connection badge asks you
  to update an outdated helper.
- Install steps for Node.js on the landing page and the connect screen.

### Fixed

- Helper: local exports that crashed with "Page crashed!" (a V8 bug in the lightweight headless Chrome)
  are retried automatically with the full Chrome for Testing build.
- The first seconds of a camera take no longer freeze: the encoder warms up during the countdown.
- The chat draft and attached files are kept per project instead of following you to another project.

## [0.1.0] - 2026-10-21

First release: an open-source video studio you edit by chatting with Claude Code or Codex. Live Remotion
preview, timeline and inspector, browser and local export, motion component library, templates and video
styles, voice-over and music with your own keys, and the `agentcut` helper with its MCP tools.

[Unreleased]: https://github.com/deifos/Agentcut/compare/v0.2.40...HEAD
[0.2.40]: https://github.com/deifos/Agentcut/compare/v0.2.39...v0.2.40
[0.2.39]: https://github.com/deifos/Agentcut/compare/v0.2.38...v0.2.39
[0.2.38]: https://github.com/deifos/Agentcut/compare/13abdf2...v0.2.38
[0.2.33]: https://github.com/deifos/Agentcut/compare/v0.2.32...v0.2.33
[0.2.32]: https://github.com/deifos/Agentcut/compare/v0.2.31...v0.2.32
[0.2.31]: https://github.com/deifos/Agentcut/compare/v0.2.30...v0.2.31
[0.2.30]: https://github.com/deifos/Agentcut/compare/v0.2.29...v0.2.30
[0.2.29]: https://github.com/deifos/Agentcut/compare/v0.2.28...v0.2.29
[0.2.28]: https://github.com/deifos/Agentcut/compare/v0.2.27...v0.2.28
[0.2.27]: https://github.com/deifos/Agentcut/compare/v0.2.26...v0.2.27
[0.2.26]: https://github.com/deifos/Agentcut/compare/v0.2.25...v0.2.26
[0.2.25]: https://github.com/deifos/Agentcut/compare/v0.2.24...v0.2.25
[0.2.24]: https://github.com/deifos/Agentcut/compare/v0.2.23...v0.2.24
[0.2.23]: https://github.com/deifos/Agentcut/compare/v0.2.22...v0.2.23
[0.2.22]: https://github.com/deifos/Agentcut/compare/v0.2.21...v0.2.22
[0.2.21]: https://github.com/deifos/Agentcut/compare/v0.2.20...v0.2.21
[0.2.20]: https://github.com/deifos/Agentcut/compare/v0.2.19...v0.2.20
[0.2.19]: https://github.com/deifos/Agentcut/compare/v0.2.18...v0.2.19
[0.2.18]: https://github.com/deifos/Agentcut/compare/v0.2.17...v0.2.18
[0.2.17]: https://github.com/deifos/Agentcut/compare/v0.2.16...v0.2.17
[0.2.16]: https://github.com/deifos/Agentcut/compare/v0.2.15...v0.2.16
[0.2.15]: https://github.com/deifos/Agentcut/compare/v0.2.14...v0.2.15
[0.2.14]: https://github.com/deifos/Agentcut/compare/v0.2.13...v0.2.14
[0.2.13]: https://github.com/deifos/Agentcut/compare/v0.2.12...v0.2.13
[0.2.12]: https://github.com/deifos/Agentcut/compare/v0.2.11...v0.2.12
[0.2.11]: https://github.com/deifos/Agentcut/compare/v0.2.10...v0.2.11
[0.2.10]: https://github.com/deifos/Agentcut/compare/v0.2.9...v0.2.10
[0.2.9]: https://github.com/deifos/Agentcut/compare/v0.2.8...v0.2.9
[0.2.8]: https://github.com/deifos/Agentcut/compare/v0.2.7...v0.2.8
[0.2.7]: https://github.com/deifos/Agentcut/compare/v0.2.6...v0.2.7
[0.2.6]: https://github.com/deifos/Agentcut/compare/v0.2.5...v0.2.6
[0.2.5]: https://github.com/deifos/Agentcut/compare/v0.2.4...v0.2.5
[0.2.4]: https://github.com/deifos/Agentcut/compare/v0.2.3...v0.2.4
[0.2.3]: https://github.com/deifos/Agentcut/compare/v0.2.2...v0.2.3
[0.2.2]: https://github.com/deifos/Agentcut/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/deifos/Agentcut/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/deifos/Agentcut/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/deifos/Agentcut/releases/tag/v0.1.0
