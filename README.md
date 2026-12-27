# Stream Narrator

A funny, goal-aware narrator for people who stream coding and research. You tell it what you're trying to do. It watches what you do, works out why, and tells your viewers. It never helps; it only comments.

## Start it on a Mac

You need Node 22.12 or newer, and Claude Code, Codex or Antigravity signed in.

```sh
cd stream-narrator
npm install
npm run setup     # connects Terminal, VS Code and your agents; asks before each change
npm start         # run this from Terminal
```

1. After setup, open a new Terminal tab, reload VS Code and restart any running agents. In Codex, run `/hooks` once and trust the new hooks.
2. macOS asks whether Terminal may control Terminal, your browser or both. Allow it. This is how the narrator reads tab names.
3. In the control panel, press **Test voice**, then add a goal.

**Control + Option + M** pauses everything at once: the voice stops, the widget goes blank, and what you do while paused is never mentioned.

### Add it to OBS

Add a browser source with the address `http://127.0.0.1:47801/widget`, 400 wide and 440 high. If OBS captures your whole screen, the floating widget already shows, so you don't need both. Include your Mac's audio so viewers hear the voice.

## When it speaks

| Moment | Timing |
|---|---|
| You add a goal or tell it something | Within seconds |
| You return to an agent and see its result | After at least a minute of quiet |
| The same command fails three times | After at least a minute of quiet |
| Ordinary work | About every 2.5 minutes, only if it has something to say |
| Nothing happens for 4 minutes | Once, then it stays quiet |
| Off goal for 10 minutes | One tease, then a question 5 minutes later |
| Recap | Every 30 minutes |

## What it records

| Source | Recorded | Not recorded |
|---|---|---|
| Terminal | Commands, whether they worked, how long they took | Output; any command you start with a space |
| VS Code | Files opened, lines changed, error counts, tasks, debugging | Keystrokes; `.env`, keys and other secret files |
| Chrome, Brave, Edge | Page titles | Addresses; private windows; ignored sites |
| Coding agents | The task, and the result once you go back to it | How it got there |
| Everything else, including Obsidian | "another app" | Its name and contents |

Your Mac username, home folder, Git name and email, and common kinds of keys and passwords are removed when an event is recorded, and again before anything is said. No filter catches everything, so keep secrets off screen and know the pause shortcut.

The cleaned events are sent to the model you choose. Everything else stays in `~/.stream-narrator`: goals, settings, a one-line summary of up to 20 past streams, and detailed logs that are deleted after 7 days.

Safari isn't supported, because it doesn't say whether a window is private.

## Change the model

Choose it in the control panel. Claude Code uses Haiku unless you name another model. For Groq, Gemini, Ollama or any server with an OpenAI-style chat API, choose "Groq, Gemini or a local server". API keys are read from an environment variable and never saved.

Claude Code runs with its tools turned off. Codex runs read-only with its shell turned off. Antigravity has no such switch, so it runs in plan mode in an empty folder.

## How it's built

```
tracker/            What you intend (goals) and what you do (events). Runs alone.
  collectors/       Which app is in front (macOS)
  hooks/            Terminal and coding agents
vscode-extension/   VS Code
narrator/           Reads the tracker's API, decides when to speak, writes and speaks
  models/           One small function per model
app/                Desktop windows, widget and control panel
shared/             Storage, privacy filter, local web server
```

The tracker knows nothing about the narrator. Run it alone with `npm run tracker` and build something else on it:

| Request | Purpose |
|---|---|
| `GET /v1/state` | Goals, current app, open hand-offs |
| `GET /v1/events?after=0` | Everything recorded in this run |
| `POST /v1/goals`, `PATCH` or `DELETE /v1/goals/:id` | Manage goals |
| `POST /v1/notes` | Tell it something |

It listens on `http://127.0.0.1:47800`. Every request needs the header stored in `~/.stream-narrator/auth-header`, for example `curl -H @$HOME/.stream-narrator/auth-header http://127.0.0.1:47800/v1/state`.

## Not here yet

- Twitch chat. Answer the narrator in the control panel for now.
- App switching on Windows and Linux. The rest is written to be portable, but only macOS is supported so far.
- Replaying a session through other models. The logs in `~/.stream-narrator/remarks` already hold every prompt and reply for it.
- A full avatar.

## Remove it

```sh
npm run setup -- --remove
rm -r ~/.stream-narrator
```

## Develop

`npm test` runs the tests. `npm run build:extension` rebuilds the VS Code extension. The code is under the MIT license; the Bricolage Grotesque font has its own license in `app/ui/fonts`.
