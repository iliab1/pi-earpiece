# pi-earpiece

Talk to the [Pi](https://github.com/earendil-works/pi) or omp session you already
have open. The microphone stays on: you speak, your session gets the request as
if you had typed it, and a voice tells you when the run ends. You can talk over it.

Status: early. The link between the voice and the session is tested in both Pi and
omp; spoken conversations through it have had only a first try.

## Requirements

- macOS
- Node 24 or newer
- An OpenAI API key for the voice model. The voice model has no sign-in option; your session's own model and sign-in are whatever Pi or omp already use.

Add the key with `/voice settings` once the extension is running (below). It is saved to `~/.pi-earpiece/.env`, readable only by you, and the menu never shows it. omp hides it as you paste it; Pi doesn't. If `OPENAI_API_KEY` is already set where you start Pi or omp, that one is used.

## Install

```bash
pi install npm:pi-earpiece
```

Then `/voice settings` to add your OpenAI key, and `/voice` to talk.

The first `/voice` downloads the [LiveKit CLI](https://docs.livekit.io/home/cli/) (`lk`, about 40 MB), which provides the microphone, speakers and echo cancellation. It comes from LiveKit's release on GitHub, is checked against that release's checksum, and goes into `~/.pi-earpiece/bin`. If you already have `lk` (`brew install livekit-cli`), that one is used and nothing is downloaded.

## Run it from a checkout

```bash
pnpm install
omp -e /path/to/pi-earpiece/src/index.ts
# or: pi -e /path/to/pi-earpiece/src/index.ts
```

Then in the session:

| Command           | What it does                                                          |
| ----------------- | --------------------------------------------------------------------- |
| `/voice`          | Turn voice on or off                                                  |
| `/voice mute`     | Stop listening; it can still talk                                     |
| `/voice unmute`   | Listen again                                                          |
| `/voice settings` | Choose the voice, model, microphone and speakers; add your OpenAI key |

Option+S mutes and unmutes the microphone without typing a command. If Option doesn't act as Alt in your terminal, or the key is taken, choose another under Mute key in `/voice settings`; it works from the next start of Pi or omp.

While voice is on, a strip above the prompt shows what the voice is doing and the last thing each of you said:

```
 ● listening   alt+s mute · /voice off
 you    why is checkout slow?
 voice  Want me to have the session look?
```

The first line changes with what is happening: `hearing you`, `speaking`, `session working`, and `muted` in red.

The spoken conversation the session is given shows as one line, `voice  2 lines of the conversation shared with the session`; expand tool output (Ctrl+O) to read it. A message that starts with 🎤 is something you said that went to the session; small talk stays with the voice until the next run.

The two share context. When a run starts, the session is given everything said by voice since the last one, both sides, as an "earpiece" message that is saved with the session. The voice is told what the session was doing when you turn voice on, what you type while it is on, and what each run reported (the first 1,000 characters of its last message).

If voice fails to start, the reason is in `~/.pi-earpiece/voice.log`.

## How it works

```
you speak -> voice process (GPT-Live) -> the extension -> a 🎤 message in your session
run ends  -> the extension -> voice process -> you hear it at the next pause
```

There are two programs: the extension, which runs inside Pi or omp, and the voice process, which has the voice model, the microphone and the speakers. [ARCHITECTURE.md](ARCHITECTURE.md) explains the parts, what happens when, and what each file does.

- **Your session is the brain.** Requests about coding work go to it in your own words. If a run is already going, they steer it.
- **Failures are spoken too:** a run that ends in an error, or a session that can't take the message.

## Permissions by voice

This needs [`@gotgenes/pi-permission-system`](https://www.npmjs.com/package/@gotgenes/pi-permission-system), which is for Pi only. With it installed and voice on, the voice tells you when the session is waiting for your permission, and the strip above the prompt shows what for. You answer on screen.

To answer aloud, open `/voice settings` and set Permission questions to `answer`. The permission extension takes another extension's answer only if its own config, `~/.pi/agent/extensions/pi-permission-system/config.json`, names it, so the menu offers to add this for you:

```json
{ "authorizerChain": ["earpiece"] }
```

If that file has comments, the menu leaves it alone and you add the line yourself. `off` in the same menu stops the voice from mentioning permission questions at all.

Then the voice asks, for example, "May the session run git push?", and you say yes or no.

- A spoken answer counts once, for that one action. "Always allow" is only on screen.
- Only a short, plain answer counts: "yes", "go ahead", "no", "don't". If you say both, it is a no. Anything else, or half a minute of silence, puts the question on screen as usual.
- While the microphone is muted, questions go straight to the screen.
- Questions about files outside the project are always answered on screen; the permission extension doesn't take another extension's yes for those.
- The answer is read from the transcript of your words by plain matching, not by the model. A transcript can be wrong, so keep on-screen answers for anything you would not want run by mistake: set Permission questions back to `say`, or have your rules `deny` it.

## Settings

`/voice settings` saves your choice of voice, model, microphone, speakers, mute key and permission questions to `~/.pi-earpiece/settings.json`. It applies the next time you turn voice on.

The microphone and speakers are the system's defaults unless you pick others; the menu lists what is connected. If a device you picked is unplugged, voice says so instead of starting on another one. Echo cancellation is on; turn it off only with headphones, or the voice hears itself.

Environment variables win over it, including ones in `~/.pi-earpiece/.env` (the menu can't show a voice or model set there). The three audio variables only count where you start Pi or omp:

| Variable                        | Default          | What it sets                                 |
| ------------------------------- | ---------------- | -------------------------------------------- |
| `OPENAI_API_KEY`                | none             | Key for the voice model                      |
| `PI_EARPIECE_VOICE_MODEL`       | `gpt-live-1.1`   | The realtime voice model                     |
| `PI_EARPIECE_VOICE`             | `marin`          | The speaking voice                           |
| `PI_EARPIECE_INPUT_DEVICE`      | system default   | The microphone, by name                      |
| `PI_EARPIECE_OUTPUT_DEVICE`     | system default   | The speakers, by name                        |
| `PI_EARPIECE_ECHO_CANCELLATION` | `on`             | `off` turns echo cancellation off            |
| `PI_EARPIECE_MUTE_KEY`          | `alt+s`          | The key that mutes and unmutes               |
| `PI_EARPIECE_PERMISSIONS`       | `say`            | Permission questions: `say`, `answer`, `off` |
| `PI_EARPIECE_HOME`              | `~/.pi-earpiece` | Where the logs, settings and `.env` live     |

## Not done yet

- While the session is working, everything you say is passed to it, a cough or an aside included: the voice can't yet tell an aside from "and don't commit".
- Installing with `omp plugin install` is untested.
- macOS only.

## Development

```bash
pnpm install  # also sets up the git hooks
pnpm check    # typecheck, lint, format check, tests
pnpm format   # fix formatting
pnpm test:e2e # the real Pi and omp in a terminal, about a minute; needs tmux
```

- Commits follow [Conventional Commits](https://www.conventionalcommits.org) (`feat: …`, `fix: …`), with no `Co-Authored-By:` or "Generated with" lines. A git hook checks the message and runs `pnpm check` before each commit; CI checks both again.
- The lint rules also enforce the boundaries in [ARCHITECTURE.md](ARCHITECTURE.md): the extension imports no dependency, and the extension and the voice process don't import each other.
- `pnpm test:e2e` runs a whole voice conversation in the real Pi, and in omp if it is installed: what the strip shows, a spoken request reaching the model, the mute key, the settings menu, and the voice process starting and stopping. The model, the voice and `lk` are stand-ins, so it costs nothing.
- `pnpm test:live` is a real voice conversation: macOS speaks into the virtual microphone [BlackHole 2ch](https://github.com/ExistentialAudio/BlackHole), and the real voice answers permission questions. It needs your OpenAI key in `~/.pi-earpiece/.env`, costs money on every run, and is heard on the speakers, so it is not part of CI.

pi-earpiece grew out of [earpiece](https://github.com/iliab1/earpiece), a standalone voice harness for coding agents, where the benchmark and research notes live.
