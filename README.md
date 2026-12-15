<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/iliab1/pi-earpiece/main/assets/banner-dark.svg">
    <img src="https://raw.githubusercontent.com/iliab1/pi-earpiece/main/assets/banner-light.svg" alt="pi-earpiece" width="720">
  </picture>
</p>

# pi-earpiece

**Talk to the Pi or omp session you already have open.**

[![npm version](https://img.shields.io/npm/v/pi-earpiece)](https://www.npmjs.com/package/pi-earpiece)
[![license](https://img.shields.io/npm/l/pi-earpiece)](LICENSE)
![platform](https://img.shields.io/badge/platform-macOS-lightgrey)

`pi-earpiece` adds full-duplex voice to [Pi](https://github.com/earendil-works/pi) and omp. The microphone stays on: you speak, your session gets the request as if you had typed it, and a voice tells you when the run ends. You can talk over it.

```
 ● listening   alt+s mute · /voice off
 you    why is checkout slow?
 voice  Want me to have the session look?
```

Status: early. The link between the voice and the session is tested in both Pi and omp; spoken conversations through it have had only a little use.

## Why

- **Your session is the brain.** The voice is not a second agent. Requests about coding work go to the session you already have open, with its model, its tools and its context, in your own words.
- **Hands off the keyboard.** Start a run, walk away from the screen, and hear what it reported. If a run is already going, what you say steers it.
- **The two share context.** The session is given what was said by voice, both sides, so it can follow "yeah, do that". The voice is told what the session was doing, what you type, and what each run reported.
- **Failures are spoken too:** a run that ends in an error, or a session that can't take the message.

## Install

```bash
pi install npm:pi-earpiece
```

You need:

- macOS
- Node 24 or newer
- An OpenAI API key for the voice model. The voice model has no sign-in option; your session's own model and sign-in are whatever Pi or omp already use.

## Quick start

1. `/voice settings` and add your OpenAI key. It is saved to `~/.pi-earpiece/.env`, readable only by you, and the menu never shows it. omp hides it as you paste it; Pi doesn't. If `OPENAI_API_KEY` is already set where you start Pi or omp, that one is used.
2. `/voice` and start talking.

The first `/voice` downloads the [LiveKit CLI](https://docs.livekit.io/home/cli/) (`lk`, about 40 MB), which provides the microphone, speakers and echo cancellation. It comes from LiveKit's release on GitHub, is checked against that release's checksum, and goes into `~/.pi-earpiece/bin`. If you already have `lk` (`brew install livekit-cli`), that one is used and nothing is downloaded.

Things to try:

| Say                                  | What happens                                            |
| ------------------------------------ | ------------------------------------------------------- |
| "Why is checkout slow?"              | The voice offers to have the session look               |
| "Yeah, do that."                     | The session gets the request, with the conversation     |
| "And don't commit." (while it works) | The run that is going is steered                        |
| Nothing; wait for the run to end     | The voice tells you what the run reported, or its error |

## Commands

| Command           | What it does                                                          |
| ----------------- | --------------------------------------------------------------------- |
| `/voice`          | Turn voice on or off                                                  |
| `/voice mute`     | Stop listening; it can still talk                                     |
| `/voice unmute`   | Listen again                                                          |
| `/voice settings` | Choose the voice, model, microphone and speakers; add your OpenAI key |

Option+S mutes and unmutes the microphone without typing a command. If Option doesn't act as Alt in your terminal, or the key is taken, choose another under Mute key in `/voice settings`; it works from the next start of Pi or omp.

## What you see

While voice is on, a strip above the prompt shows what the voice is doing and the last thing each of you said. Its first line changes with what is happening: `listening`, `hearing you`, `speaking`, `session working`, and `muted` in red.

A message that starts with 🎤 is something you said that went to the session; small talk stays with the voice until the next run.

When a run starts, the session is given everything said by voice since the last one, both sides, as an "earpiece" message that is saved with the session. It shows as one line, `voice  2 lines of the conversation shared with the session`; expand tool output (Ctrl+O) to read it.

The voice is told what the session was doing when you turn voice on, what you type while it is on, and what each run reported (the first 1,000 characters of its last message).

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

## Configuration

`/voice settings` saves your choice of voice, model, microphone, speakers, mute key and permission questions to `~/.pi-earpiece/settings.json`. It applies the next time you turn voice on.

The microphone and speakers are the system's defaults unless you pick others; the menu lists what is connected. If a device you picked is unplugged, voice says so instead of starting on another one. Echo cancellation is on; turn it off only with headphones, or the voice hears itself.

Environment variables win over the settings file, including ones in `~/.pi-earpiece/.env` (the menu can't show a voice or model set there). The three audio variables only count where you start Pi or omp:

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

## How it works

```
you speak -> voice process (GPT-Live) -> the extension -> a 🎤 message in your session
run ends  -> the extension -> voice process -> you hear it at the next pause
```

There are two programs: the extension, which runs inside Pi or omp, and the voice process, which has the voice model, the microphone and the speakers. They talk over a local connection on your own machine; the voice model itself is OpenAI's.

## Limitations

- macOS only.
- While the session is working, everything you say is passed to it, a cough or an aside included: the voice can't yet tell an aside from "and don't commit". Mute with Option+S before talking to someone else.
- Installing with `omp plugin install` is untested. Running it in omp from a checkout works; see [CONTRIBUTING.md](CONTRIBUTING.md).
- Spoken permission answers need Pi and `@gotgenes/pi-permission-system`; omp's own approvals are not spoken yet.
- The voice model is paid for with your own OpenAI key; every conversation costs money.

## If something feels off

- Voice fails to start: the reason is in `~/.pi-earpiece/voice.log`.
- OpenAI refuses the voice session (no credit, a bad key): you see why, and voice turns off.
- The voice hears itself: turn echo cancellation back on, or use headphones.
- Option+S does nothing: your terminal isn't sending Option as Alt. Pick another key under Mute key in `/voice settings`.

## Documentation

| Document                           | What is in it                                             |
| ---------------------------------- | --------------------------------------------------------- |
| [ARCHITECTURE.md](ARCHITECTURE.md) | The parts, what happens when, and what each file does     |
| [CHANGELOG.md](CHANGELOG.md)       | What changed in each version                              |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Running from a checkout, the checks, and the three suites |

pi-earpiece grew out of [earpiece](https://github.com/iliab1/earpiece), a standalone voice harness for coding agents, where the benchmark and research notes live.
