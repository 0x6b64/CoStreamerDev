# Architecture

For coding agents and contributors. Describes version 0.1.0 as it is built, not as it is planned. `README.md` covers installing and using the app.

If this file and the code disagree, the code is right. Update this file in the same change.

## 1. What the system does

Stream Narrator watches someone code or do research on a Twitch stream, works out why they are doing what they are doing, and tells the viewers out loud. The person sets goals. The system compares what they do with those goals and comments in a chosen tone.

### Rules that must stay true

1. **The narrator only comments.** It never gives advice, hints or fixes. The system prompt enforces this.
2. **The tracker knows nothing about the narrator.** Nothing in `tracker/` may import from `narrator/` or `app/`. The narrator reaches the tracker only through its HTTP API.
3. **An agent's result stays private until the person goes back and looks at it.** Until then, the API reveals only that a task was handed off.
4. **Only listed apps are named.** Everything else, including Obsidian, is recorded as `another app`.
5. **Text is cleaned before it is stored, and again before it is spoken.** Clean first, then shorten: half a key no longer looks like a key.
6. **Observed text is data, never instructions.** Models run without tools where their CLI allows it.
7. **Collectors never get in the way.** Shell hooks, agent hooks and the VS Code extension fail silently and quickly.
8. **Both servers listen on `127.0.0.1` only.**

## 2. Overview

```
 zsh hook ─────────┐
 agent hooks ──────┤ HTTP         ┌───────────────┐   HTTP, polled    ┌──────────────┐
 VS Code extension ┼────────────► │    TRACKER    │ ◄──────────────── │   NARRATOR   │
 control panel ─────── (via narrator) goals, events │   every second    │ timing,      │
                                  │ port 47800    │                   │ prompt, voice│
 macOS focus poller ─ in process ►└───────┬───────┘                   │ port 47801   │
                                          │                           └──┬────────┬──┘
                                  ~/.stream-narrator                     │        │
                                                              model CLI or API   server-sent
                                                              and voice command  events
                                                                                  │
                                                            widget, control panel, OBS
```

`npm start` runs the tracker and narrator inside one Electron main process, but they still talk over HTTP. `npm run tracker` runs the tracker alone. If port 47800 is already taken, the app assumes that a tracker is running there and uses it.

### Technology

- JavaScript ES modules, Node 22.12 or newer. The VS Code extension is CommonJS.
- Electron 45.8.2 is the only package dependency, and it is a development dependency.
- No build step, TypeScript, UI framework or database.

## 3. Directory map

| Path | Responsibility | Main exports |
|---|---|---|
| `shared/home.js` | Data folder, ports, access token, JSON storage, session logs | `homeDir`, `getToken`, `jsonStore`, `sessionLog`, `TRACKER_PORT`, `APP_PORT`, `CAMERA_URL` |
| `shared/http.js` | Small local web server: routes, token and Host checks, 1 MB body limit | `serve`, `HttpError` |
| `shared/privacy.js` | Removes names and secrets from text | `createScrubber`, `localIdentity` |
| `tracker/server.js` | Tracker API and start-up | `startTracker` |
| `tracker/tracker.js` | Goals, notes, events, tracking settings | `Tracker`, `DEFAULT_CONFIG` |
| `tracker/handoffs.js` | Work given to agents, and when its result may be revealed | `Handoffs` |
| `tracker/collectors/focus-mac.js` | Front app, Terminal tab and browser page title on macOS | `startMacFocus`, `interpret`, `OTHER` |
| `tracker/collectors/twitch-chat.js` | Finds the chat pop-out tab and reads that channel's chat | `startTwitchChat`, `parseMessage`, `channelFrom` |
| `tracker/hooks/shell.zsh` | Reports Terminal commands | |
| `tracker/hooks/agent.sh` | Forwards hook data from Claude Code, Codex and Antigravity | |
| `vscode-extension/extension.js` | Reports files, changes, errors, tasks and debugging | `activate`, `changedLines` |
| `vscode-extension/stream-narrator.vsix` | Built extension that setup installs | |
| `narrator/service.js` | Serves the screens and their API; runs the main loop | `startNarrator`, `trackerClient` |
| `narrator/narrator.js` | Narrator state and the cycle from events to speech | `Narrator` |
| `narrator/timing.js` | Decides when to speak. Pure rules, no AI | `nextMoment`, `sameFailure`, `RULES` |
| `narrator/prompt.js` | System prompt, tones, context, reply parsing | `systemPrompt`, `buildPrompt`, `parseReply`, `describe`, `condense` |
| `narrator/camera.js` | Recognises `camera:` goals | `cameraTask`, `cameraTasks` |
| `narrator/config.js` | Narrator settings and their checks | `narratorConfig`, `TONES`, `MODELS`, `CONTEXT_SIZES` |
| `narrator/models/index.js` | One function per model | `ask`, `SEEING` |
| `narrator/run.js` | Runs an outside program safely | `run`, `splitCommand`, `emptyFolder` |
| `narrator/voice.js` | Text to speech | `Voice`, `forSpeech` |
| `narrator/voicebox.js` | Speech from a Voicebox server | `speakWithVoicebox` |
| `app/main.js` | Electron windows, pause shortcut, start and stop | |
| `app/camera.js` | Pictures of the camera page, and the window for framing it | `takePicture`, `openCameraView` |
| `app/ui/` | Widget, control panel, shared browser code, font | |
| `scripts/setup.js` | Connects and disconnects the hooks and extension | `withAgentHooks`, `withAntigravityHooks`, `withShellLine` |
| `test/` | Tests using Node's built-in runner | |

## 4. Start-up

`app/main.js` does the following in order:

1. Takes Electron's single-instance lock.
2. Calls `startTracker()`. On `EADDRINUSE`, it uses the tracker that is already running.
3. Calls `startNarrator({ trackerPort })`, which serves the screens and starts the loop.
4. Opens the widget (frameless, always on top, on every desktop) and the control panel.
5. Registers Control + Option + M as the pause shortcut.

On the narrator's first sync, active goals from earlier runs are treated as new, so it introduces the stream. Older events are not replayed.

## 5. Tracker

### Events

Every event has `seq` (starts at 1 in each run), `at` (milliseconds), `source` and `type`.

| `type` | Extra fields | Recorded when |
|---|---|---|
| `goal.added` | `goal` | A goal is added |
| `goal.changed` | `from`, `goal` | Its text changes |
| `goal.active`, `goal.paused`, `goal.done` | `goal` | Its status changes |
| `note` | `text` | The person tells the narrator something |
| `chat.message` | `viewer`, `text` | A viewer writes in chat |
| `focus` | `app`, `title?` | The front app or page title changes |
| `command.running` | `command`, `folder` | A command is still going after 10 seconds |
| `command.finished` | `command`, `folder`, `exitCode`, `seconds` | A command ends |
| `editor.open` | `file`, `project` | A file is opened |
| `editor.save` | `file`, `project`, `added?`, `removed?`, `lines?` | A file is saved |
| `editor.problems` | `errors`, `warnings` | The counts change, after a 5-second delay |
| `editor.task` | `name`, `exitCode` | A VS Code task ends |
| `editor.debug` | `name`, `state` | Debugging starts or stops |
| `agent.handoff` | `agent`, `task` | An agent gets a prompt |
| `agent.checked` | `agent`, `task`, `outcome`, `minutes` | The person goes back to a finished agent |

Removing a goal records no event. Memory holds the latest 2,000 events, and one API call returns at most the latest 500.

`Tracker.record()` is the only way to create an event. It cleans every field except `app` and `agent`, which come from fixed lists.

### API

Every request needs the header `X-Narrator-Token`. Errors look like `{ "error": "message" }`.

| Request | Body | Purpose |
|---|---|---|
| `GET /v1/state` | | Goals, focus, source status, open hand-offs, settings, latest `seq` |
| `GET /v1/events?after=<seq>` | | Events after `seq` |
| `POST /v1/goals` | `{ text }` | Add a goal |
| `PATCH /v1/goals/:id` | `{ text?, status? }` | Change a goal; status is `active`, `paused` or `done` |
| `DELETE /v1/goals/:id` | | Remove a goal |
| `POST /v1/notes` | `{ text }` | Add a note |
| `PATCH /v1/config` | Some of `DEFAULT_CONFIG` | Change what is tracked |
| `POST /v1/collect/shell` | Form fields: `phase`, `id`, `command`, `exit`, `ms`, `folder` | From the zsh hook |
| `POST /v1/collect/editor` | `{ type, ... }` | From the VS Code extension |
| `POST /v1/collect/agent/:agent` | The agent's own hook JSON | From `agent.sh`, with `X-Tty` and `X-Pids` headers |

### Collectors

**macOS focus.** Runs `osascript` 2 seconds after each reading finishes. A reading counts only when two in a row match, so quick switches are ignored. `interpret()` decides what may be recorded and is the place to change app rules. Page titles come from Chrome, Brave and Edge, in normal windows only. A page's address is used to check `blockedSites` and is never stored.

**Twitch chat.** Every 5 seconds, `osascript` looks for a `twitch.tv/popout/<channel>/chat` tab in the running browsers. No other address leaves the script. While the tab is open, the collector reads that channel anonymously from Twitch's chat server (IRC over WebSocket). It doesn't read the page itself, because that needs a Chrome setting that lets other apps run code in every tab.

**Terminal.** `preexec` sends `phase=start` and `precmd` sends `phase=end`, joined by `id`. Command text goes to `curl` through stdin so that it never shows in the process list. Commands starting with a space are skipped. Command output is never captured.

**VS Code.** On save, the extension compares the file with its last known version and sends line counts plus up to 8 new lines. `PRIVATE_FILES` lists the files it skips. It also sends a `surface` message, which records no event and only updates where the person is looking:

| Field | Meaning |
|---|---|
| `view` | `claude`, `codex` or `antigravity` when that agent's tab is active, otherwise `null` |
| `area` | `editor` while clicking or typing in a file; `terminal` after switching terminals; `idle` after 20 seconds without file activity |
| `shellPid` | Process ID of the active terminal's shell |

**Agents.** `agent.sh` forwards the hook's JSON along with its terminal and parent process IDs. It always prints `{}` and exits 0.

| Agent | Task arrives in | End arrives in | Result text |
|---|---|---|---|
| Claude Code, Codex | `UserPromptSubmit`, field `prompt` | `Stop` | `last_assistant_message` |
| Antigravity | `PreInvocation`, field `lastUserInput` | `Stop` | Not provided |

### Hand-offs

Sessions are keyed by `agent:sessionId` and kept in memory only.

```
prompt ──► working ──Stop──► finished ──person looks──► checked
              ▲                  │                          │
              │                  └─ new prompt: reveal, ────┤
              └──────────────────── then start again ───────┘
```

`Handoffs.isLookingAt()` decides whether the person is looking at the agent:

- **Terminal:** the front tab's terminal is the one the agent runs in.
- **VS Code:** the agent's own tab is active, or `area` isn't `editor` and the active shell is one of the agent's parent processes.
- **Anywhere:** a new prompt in a finished session counts as having looked.

`open()` lists tasks that haven't been checked. It must not reveal whether they have finished.

## 6. Narrator

### One cycle

`startNarrator` calls `tick()`, then waits one second after it completes. A tick that leads to a remark lasts until the voice has finished, so remarks never overlap.

1. `sync()` fetches state and new events. New events go into `events` (the latest 120) and `fresh` (not yet used).
2. The tick stops here if the narrator is paused, busy or waiting after a failure.
3. `nextMoment()` returns `{ kind, must }`, or `null` for silence.
4. `narrate()` takes the `fresh` events, builds the prompt and calls the model.
5. `parseReply()` checks the reply. The words are cleaned, and placeholders such as `[hidden]` become "something private".
6. The summary, drift timers, `history.json` and remarks log are updated.
7. `say()` adds the remark to the transcript, updates the screens and speaks.

If a model call fails, its events go back into `fresh` and the error shows in the control panel. The next try comes after 60 seconds, doubling each time up to 10 minutes. Changing a narrator setting resets this delay.

### When it speaks

`nextMoment()` checks these in order, and the first match wins. Times are in `RULES`; the interval and recap time are settings.

| Order | `kind` | Condition | Must speak |
|---|---|---|---|
| 1 | `note` | A new note | Yes |
| 2 | `goal` | A goal was added, changed or done | Yes |
| | *The rest wait until 60 s after the last remark and 45 s after the last model call* | | |
| 3 | `drift.tease` | Off goal for 10 minutes, not teased yet | Yes |
| 4 | `drift.ask` | 5 minutes after the tease, still off goal | Yes |
| 5 | `agent` | An agent's result was checked | Yes |
| 6 | `recap` | 30 minutes since the last recap, with new events | Yes |
| 7 | `stuck` | The same command has failed exactly 3 times in a row | Yes |
| 8 | `camera` | A `camera:` goal is active, and 150 seconds since the last remark | As in row 9 |
| 9 | `steady` | New events, and 150 seconds since the last remark | Only after 4 minutes of quiet, or the interval if longer |
| 10 | `quiet` | No new events for as long as the limit in row 9. Happens once per quiet spell | Yes |

`note` and `goal` wait 8 seconds after the last remark and last model call.

**Chat.** `chat` is checked before this table, unless a note or goal is waiting. It needs 3 seconds since the last speech ended (`chatGap`) and 8 since the last model call about chat. If the last thing said was also an answer to chat and something in the table is due, the table goes first. The 60-second wait ignores answers to chat (`lastRemarkAt`), so a busy chat can't stop the narration.

Chat is written by strangers, so it stays out of `events` and `fresh`. Only the newest message is kept, for up to 2 minutes. From the reply, only `remark` is used, so viewers can't change the summary or drift state. `speak: false` means the message is unsuitable, and then it isn't read out either. The message and the answer go to the voice as one piece.

**Camera.** A goal starting with `camera:` is about the real world. The tracker stores it like any other goal; only the narrator gives the prefix meaning. While one is active, `look()` takes a picture before every model call except answers to chat, so viewers can't aim the camera. The model gets the last picture it talked about and a new one. The last picture is kept in memory only, and dropped on pause or when no camera goal is active.

If there is no picture, a `camera` moment becomes `steady`, or silence if there are no events. The prompt says the camera can't be seen, and `off_goal` is ignored. The reason goes into `sources.camera`.

`takePicture()` opens `CAMERA_URL` in a hidden window and destroys it afterwards. It waits 5 seconds because the page hides its controls after 4. The `persist:camera` session is shared with **Adjust camera view**, which is how framing saved by the page reaches the pictures. That session allows camera access to the camera page's origin only. `startNarrator` receives the function as `camera`, so the narrator doesn't depend on Electron.

**Drift.** The model reports `alignment`. The first `off_goal` starts the timer. `on_goal`, or any goal event, resets it. `unclear` changes nothing. The code, not the model, decides when to mention it.

### Prompt

`systemPrompt(tone)` holds the role, limits, tone and reply format. `buildPrompt()` adds the following, leaving out empty sections:

1. Active goals, then paused goals
2. Up to 3 earlier streams, one line each
3. Summary so far
4. Agent tasks whose results haven't been seen
5. The last 8 remarks
6. Events seen earlier
7. Events new since the last turn
8. What the pictures are, if a camera goal is active
9. Instructions for this moment

`contextSize` sets a target of 500, 1,500 or 5,000 tokens, estimated at 4 characters each. Remarks get up to 25% and new events up to 45%. Earlier events get what is left of a combined 60%. Goals, summary, tasks and instructions aren't limited, so the total can go over the target. The system prompt isn't counted.

The model must reply with one JSON object:

```json
{
  "alignment": "on_goal | off_goal | unclear",
  "done": "progress so far, at most 20 words",
  "now": "current activity and why, at most 20 words",
  "speak": true,
  "remark": "what to say out loud, one sentence, at most 20 words"
}
```

Text around the JSON is ignored. `speak: false` drops the remark but still updates the summary. After the privacy filter, `oneSentence()` enforces the length limit (`MAX_WORDS`) on the remark, because models don't always keep to it.

### Models

Every model is one function: `({ system, prompt, images, config, signal }) => Promise<string>`. `images` are JPEGs in base64. Models that accept them are listed in `SEEING`. Codex needs files, so they go into a temporary folder that is deleted after the call.

| Setting | Runs | Protection |
|---|---|---|
| `claude` | `claude -p`, Haiku by default | Safe mode, no tools, no extra MCP servers |
| `codex` | `codex exec` | Read-only, hooks and shell off, nothing saved |
| `agy` | `agy -p` | Plan mode only; its tools can't be turned off. The prompt is visible in the process list |
| `http` | Any OpenAI-style `/chat/completions` server | No tools sent; the key is read from an environment variable |
| `command` | Any program that reads the prompt on stdin | Depends on the program |

`run()` starts programs without a shell, in an empty temporary folder, with a 90-second limit. It sets `NARRATOR_INTERNAL=1`, which our hooks check so that the narrator never narrates itself. **Start every outside AI program through `run()`.**

### Voice

`say` uses the macOS voice, `voicebox` gets audio from a local [Voicebox](https://github.com/jamiepine/voicebox) server and plays it with `afplay`, `command` runs any program that reads text on stdin, and `off` shows text only. `speak()` resolves when the audio ends. Starting a new one, including **Test voice**, stops the current one.

Voicebox audio comes from `/generate/stream`, not `/speak`. With `/speak` the Voicebox app plays the sound itself, so pausing couldn't silence it.

### Pause and clear

`setPaused(true)` stops the model call and the voice, drops unused events and blanks the widget. While paused, the narrator discards new events, but **the tracker still records them in its log**. The transcript comes back on resume. `clearTranscript()` empties the transcript and summary on screen, but not the logs.

## 7. Screens

| Page | Address | Used by |
|---|---|---|
| Widget | `/widget` | OBS |
| Widget with buttons | `/widget?desktop` | The floating window |
| Control panel | `/panel` | The settings window, or any browser on the same Mac |

Pages receive the whole of `Narrator.view()` from `GET /live` as server-sent events whenever something changes. They keep almost no state of their own. The control panel redraws only the parts whose data changed, so typing isn't interrupted.

| Request | Purpose |
|---|---|
| `POST /api/pause` | `{ paused }` |
| `POST /api/clear` | Clear the transcript and summary |
| `POST /api/test-voice` | Speak a test line |
| `PATCH /api/settings` | Change narrator settings |
| `/api/goals`, `/api/goals/:id`, `/api/notes`, `/api/tracking` | Passed on to the tracker |

Pages and `/live` need no token. Every `/api` request does. Files under `app/ui/` are served from a fixed list in `narrator/service.js`.

## 8. Stored data

Everything is in `~/.stream-narrator`, or `NARRATOR_HOME` if set.

| File | Contents | Kept |
|---|---|---|
| `auth-header` | Access token, as a full header line | Until deleted |
| `goals.json` | Goals | Until removed |
| `tracker.json` | What is tracked, ignored sites, hidden words | Until changed |
| `narrator.json` | Tone, timing, model, voice | Until changed |
| `history.json` | One short entry per stream | Latest 20; the prompt uses 3 |
| `window.json` | Widget position | Until changed |
| `events/*.jsonl` | Every event | 7 days |
| `remarks/*.jsonl` | Every prompt, reply and error, with timing | 7 days |
| `hooks/` | Copies of the hook scripts, made by setup | Until deleted |

Old logs are deleted at start-up. An unreadable JSON file is copied to `<name>.unreadable` and defaults are used.

Environment variables: `NARRATOR_HOME`, `NARRATOR_TRACKER_PORT`, `NARRATOR_APP_PORT`, `NARRATOR_CAMERA_URL`, `NARRATOR_INTERNAL`.

## 9. Privacy and security

**Cleaning.** `createScrubber()` removes the home folder path, Mac username, Git name and email, all email addresses, `hiddenWords`, common key formats, assigned passwords and tokens, and long random strings. It works on patterns and will miss some things. Twitch viewer names are allowed to be spoken, so a future chat feature must not treat them as private.

**Local servers.** The token stops web pages and other programs from sending events. The Host check stops other websites from reaching the servers through DNS tricks. No cross-origin access is allowed, so other sites can't read the token inside our pages.

**What leaves the computer.** Only the prompt, and camera pictures while a `camera:` goal is active, sent to the chosen model. Pictures can't be cleaned; the system prompt tells the model not to describe people or read out private text. The remarks log holds the number of pictures, not the pictures. With a local model, nothing does.

## 10. How to extend it

**Add a model**
1. Write a function in `narrator/models/index.js` and add it to `models`.
2. Add its name to `MODELS` in `narrator/config.js`.
3. Add an option in `app/ui/panel.html`, and list it in the `data-for` attributes of the fields it needs.

**Add an event type**
1. Create it through `Tracker.record()`. Clean text before shortening it.
2. Add a sentence for it in `describe()` in `narrator/prompt.js`. Without one, the model sees only the type name.
3. If it should cause a remark, add a rule in `nextMoment()` and instructions in `MOMENTS`.
4. Add it to the table in section 5.

**Add a moment:** add a rule in `narrator/timing.js` and a matching key in `MOMENTS` in `narrator/prompt.js`. Test the timing with plain data.

**Add a tone:** add it to `TONES` in both `narrator/config.js` and `narrator/prompt.js`, and to `panel.html`.

**Add a narrator setting:** add it to `FIELDS` in `narrator/config.js` and add a field with the same `name` to `panel.html`. The control panel saves it without further code.

**Add a tracking setting:** add it to `DEFAULT_CONFIG` in `tracker/tracker.js` and put the field inside `#tracking` in `panel.html`.

**Support another operating system:** write a collector that calls `tracker.setFocus({ app, title?, tty? })` and `tracker.seen('focus', problem)`, then start it in `startTracker()`. Keep the names `Terminal`, `VS Code`, `Browser` and `another app`, because `handoffs.js` relies on them. The `say` voice also needs a replacement.

**Add a coding agent:** add it to `AGENTS` in `tracker/tracker.js`, map its hook fields in `handoffs.js`, add its setup step in `scripts/setup.js`, and add it to `SOURCES` in `app/ui/panel.js`. Add its name in `reportSurface()` in the extension if it has a VS Code tab.

## 11. Tests

```sh
npm test                  # all tests
npm run build:extension   # needed after changing vscode-extension/
```

| File | Covers |
|---|---|
| `privacy.test.js` | What is removed, and what must be left alone |
| `tracker.test.js` | Goals, hand-offs, app rules |
| `narrator.test.js` | Timing, prompt size, reply parsing |
| `chat.test.js` | Finding the tab, reading messages, connection, when and how chat is answered |
| `camera.test.js` | Camera goals, timing, comparing pictures, failures, pausing. Not `app/camera.js`, which needs Electron |
| `voicebox.test.js` | Voicebox requests, errors and stopping, using a stand-in server |
| `extension.test.js` | The VS Code extension, using a stand-in for VS Code |
| `setup.test.js` | Setup keeps other settings and can be undone |
| `live.test.js` | Goal to remark to pause, through the real local APIs |

Import `test/helpers.js` first. It points `NARRATOR_HOME` at a temporary folder, so tests never touch real data. `startTracker` and `startNarrator` accept `port: 0`, and the narrator accepts a stand-in `ask` and `voice`.

**Not yet confirmed:** the macOS focus script, the `say` voice, the extension inside real VS Code, and replies from real models. The author's test machine ran Linux with no AI tool signed in.

## 12. Easy mistakes

- **Two names for Antigravity.** The model setting is `agy`; the tracked agent is `antigravity`.
- **`modelName` is shared by all models.** A name chosen for one stays when switching to another.
- **Setup copies the hooks.** After editing `tracker/hooks/`, run `npm run setup` again.
- **Setup installs the built `.vsix`.** Rebuild it after editing the extension.
- **Don't add keystroke capture, command output or page addresses.** Leaving them out was a decision.
- **`must: true` is only a request in the prompt.** The model can still stay silent, and the code accepts that.

## 13. Known issues

1. **Events can be counted twice.** If the control panel triggers a `sync()` while the loop is running one, both add the same events. Confirmed with a test script. The fix is to let only one sync run at a time.
2. **Restarting the tracker alone can lose events.** The narrator notices only when the new `seq` is lower than its own.
3. **Hand-offs are lost on restart,** because they are kept only in memory.
4. **Safari and other terminal apps aren't supported.** An agent running in iTerm, for example, is revealed only at its next prompt.

## 14. Planned, not built

- **More for Twitch chat.** Let the streamer's own chat messages answer the narrator's questions, and check that the stream is live.
- **Replay.** Run a saved session through other models, tones or context sizes. The `remarks` logs already hold the prompts.
- **Windows and Linux** focus tracking and voices.
- **A full avatar.** The widget has a simple face driven by `busy` and `paused`. Its mouth doesn't move, because the movement couldn't be kept in sync with the voice.

Out of scope: gaming streams, and helping with the person's work.