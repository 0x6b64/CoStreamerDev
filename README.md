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
| A viewer writes in chat | 3 seconds after it last finished speaking |
| Ordinary work | About every 2.5 minutes, only if it has something to say |
| A goal in front of the camera | About every 2.5 minutes, even if nothing happens on the computer |
| Nothing happens for 4 minutes | Once, then it stays quiet |
| Off goal for 10 minutes | One tease, then a question 5 minutes later |
| Recap | Every 30 minutes |

## What it records

| Source | Recorded | Not recorded |
|---|---|---|
| Terminal | Commands, whether they worked, how long they took | Output; any command you start with a space |
| VS Code | Files opened, lines changed, error counts, tasks, debugging | Keystrokes; `.env`, keys and other secret files |
| Chrome, Brave, Edge | Page titles | Addresses; private windows; ignored sites |
| Twitch chat | Viewer names and messages, while the pop-out tab is open | Anything in private windows |
| Camera page | Nothing. Pictures go to the model and are not kept | Pictures, unless a `camera:` goal is active |
| Coding agents | The task, and the result once you go back to it | How it got there |
| Everything else, including Obsidian | "another app" | Its name and contents |

Your Mac username, home folder, Git name and email, and common kinds of keys and passwords are removed when an event is recorded, and again before anything is said. No filter catches everything, so keep secrets off screen and know the pause shortcut.

The cleaned events are sent to the model you choose, and so are camera pictures while a `camera:` goal is active. The privacy filter can't clean pictures, so check what the camera shows. Everything else stays in `~/.stream-narrator`: goals, settings, a one-line summary of up to 20 past streams, and detailed logs that are deleted after 7 days.

Safari isn't supported, because it doesn't say whether a window is private.

## Change the model

Choose it in the control panel. Claude Code uses Haiku unless you name another model. For Groq, Gemini, Ollama or any server with an OpenAI-style chat API, choose "Groq, Gemini or a local server". API keys are read from an environment variable and never saved.

Claude Code runs with its tools turned off. Codex runs read-only with its shell turned off. Antigravity has no such switch, so it runs in plan mode in an empty folder.

## Goals in the real world

Start a goal with `camera:`, for example `camera: practice cursive`. The narrator then looks at your camera page, compares it with the last picture and comments on your progress.

1. Start your camera page on `http://localhost:8001`. Set `NARRATOR_CAMERA_URL` to use another address.
2. In the control panel, press **Adjust camera view**. Choose the camera, zoom and framing there. Settings made in Chrome don't carry over.
3. macOS asks for camera access the first time. Allow it.

The camera is opened for a few seconds per picture, then closed. Pausing the goal or the narrator stops it. If the page can't be seen, "Connections" in the control panel says why.

This works with Claude Code, Codex, and model servers whose model can read pictures. It doesn't work with Antigravity or "Another command".

## Twitch chat

Keep your chat pop-out (`https://www.twitch.tv/popout/YOUR_CHANNEL/chat`) open in Chrome, Brave or Edge, in a normal window. The narrator reads the newest message out loud, then answers it in one sentence. It waits 3 seconds after speaking before it starts on the next message, and messages that arrive in between are skipped. Close the tab or untick "Twitch chat" in the control panel to stop.

The tab only tells the narrator which channel to join. Messages come straight from Twitch, read-only and without your account. Bots, `!commands` and emoji-only messages are skipped, and the model is told to skip abusive ones. It can miss some, so keep Twitch's AutoMod on.

## Change the voice

Choose it in the control panel. For [Voicebox](https://github.com/jamiepine/voicebox), start the Voicebox app, choose "Voicebox" and enter a profile name. The profile is `vivian` and the address is `http://127.0.0.1:17493` unless you change them.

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
