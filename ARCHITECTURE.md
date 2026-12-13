# Architecture

pi-earpiece lets you talk to the Pi or omp session you already have open. This page says what the parts are, why they are split the way they are, and where to look to change something.

## Two programs

```
┌─ Pi or omp (your terminal) ───────────┐        ┌─ voice process ───────────────────┐
│                                       │        │  started by `lk agent console`    │
│  your coding session                  │        │                                   │
│        ▲                              │ events │  GPT-Live (OpenAI's voice model)  │
│        │ messages                     │◀───────│  microphone, speakers,            │
│  the extension                        │───────▶│  echo cancellation (LiveKit)      │
│  src/index.ts, src/extension/         │  API   │  src/voice/                       │
└───────────────────────────────────────┘        └───────────────────────────────────┘
              both read src/shared/: the API, the events, paths, settings
```

- **The extension** runs inside Pi's (Node) or omp's (Bun) own process. Code there can't bring dependencies, so it imports none; Pi's types are imported as types only.
- **The voice process** needs LiveKit and has to run under the LiveKit CLI (`lk`), which owns the microphone and speakers. `/voice` starts it as a child process and stops it again. It is the only code that imports LiveKit.
- **`src/shared/`** is what the two agree on. It has no dependencies, because the extension loads it too.

They talk over a local API on 127.0.0.1, protected by a token. While voice is on, the voice process writes its port and token to `~/.pi-earpiece/voice.json`, which is how the extension finds it.

## What happens when

| When                           | What happens                                                                                                                                                              | Where                                                            |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| You type `/voice`              | The extension starts the voice process and follows its event stream.                                                                                                      | `extension/command.ts`, `index.ts`, `extension/voice-process.ts` |
| Voice starts                   | The voice is told the project and the session's last few messages.                                                                                                        | `sessionBrief` in `extension/context.ts`                         |
| Anyone speaks                  | `turn.partial` and `turn` events; the words appear above the prompt.                                                                                                      | `extension/voice-strip.ts`                                       |
| You ask for coding work        | GPT-Live hands your words over. The voice process sends a `host.request` event and waits up to 4 s for an answer.                                                         | `voice/agent.ts`, `voice/host-bridge.ts`                         |
|                                | The extension sends your words to the session as a 🎤 message and answers with what the voice should say.                                                                 | `extension/requests.ts`                                          |
| A run starts (spoken or typed) | The session is given everything said by voice since its last run, both sides. The voice is told what you typed.                                                           | `Conversation` in `extension/context.ts`, `index.ts`             |
| A run ends                     | The extension posts the session's last message to `/announce`; the voice tells you at the next pause.                                                                     | `runOutcome` in `extension/context.ts`, `voice/announcer.ts`     |
| You press Option+S             | The microphone is muted or unmuted.                                                                                                                                       | `extension/command.ts`, `index.ts`                               |
| The session needs permission   | With `@gotgenes/pi-permission-system`: the voice asks (`POST /ask`); a spoken yes or no comes back as `permission.answer`. No clear answer in 30 s: the prompt on screen. | `extension/permissions.ts`, `voice/permission-questions.ts`      |
| OpenAI refuses the session     | A `voice.error` event; you see the reason, and voice turns off if retrying can't help.                                                                                    | `voice/agent.ts`, `index.ts`                                     |
| Pi or omp dies                 | The voice process notices and shuts itself and `lk` down.                                                                                                                 | `voice/watchdog.ts`                                              |

## Files

```
src/
  index.ts              the extension's entry: turns voice on and off, sends each event to the right piece

  extension/            runs inside Pi or omp; imports no dependency
    command.ts          /voice, its options and the mute key: what the user can type or press
    settings-menu.ts    /voice settings: voice, model, audio devices, mute key, permission questions, OpenAI key
    audio-devices.ts    which microphones and speakers are connected, and which are chosen
    lk.ts               finds LiveKit's `lk`, and downloads it on the first /voice if there is none
    voice-process.ts    starts and stops the voice process, follows its events, calls its API
    requests.ts         a spoken request -> a message to the session, and the answer back
    context.ts          what each side is told about the other
    voice-strip.ts      the strip above the prompt: what the voice is doing, and the last words
    transcript.ts       the last thing each side said
    session-message.ts  the spoken conversation as a message in the session, and how it is shown
    permissions.ts      permission questions by voice, with @gotgenes/pi-permission-system if it is there
    permission-config.ts  adds `earpiece` to that extension's `authorizerChain`, when the user says so

  voice/                the voice process; the only code that imports LiveKit
    main.ts             entry run by `lk`: starts the voice session, the API and the watchdog
    agent.ts            the GPT-Live persona, hand-overs to the session, live transcript
    announcer.ts        holds news until there is a pause in the conversation
    leftover-speech.ts  words GPT-Live heard but did not hand over
    permission-questions.ts  whether what the user said is a yes or a no to a permission question
    spoken-words.ts     takes sounds like "[cry]" out of the transcript
    host-bridge.ts      sends a request to the extension and waits for its answer
    api-server.ts       the local API
    event-log.ts        the record of one voice conversation: a file, and the /events stream
    watchdog.ts         shuts down if Pi or omp dies
    env.ts              loads the OpenAI key from ~/.pi-earpiece/.env

  shared/               what both sides agree on; no dependencies
    protocol.ts         the API routes and every event, with its fields
    paths.ts            where files live
    settings.ts         voice, model, audio devices and the OpenAI key: reading and saving

test/                   vitest; laid out like src/, one file per module
  helpers/fake-host.ts  the extension loaded into a stand-in Pi or omp, with the real voice API
                        and a voice that only records what it is asked to do
  helpers/home.ts       an empty ~/.pi-earpiece for a test
  helpers/fake-lk.ts    a stand-in `lk` that lists audio devices
  e2e/                  `pnpm test:e2e`: the real Pi and omp in a terminal (tmux), not part of `pnpm test`
    world.ts            the setup: the host with the extension, a model and a voice that are stand-ins
    voice.e2e.ts        one voice conversation, as seen on screen, by the voice and by the model
    permissions.e2e.ts  permission questions answered aloud and on screen, with the real permission extension (Pi)
    start.e2e.ts        the extension starting and stopping the voice process through a stand-in `lk`
    standin-voice.ts    the voice process that stand-in `lk` runs
  live/                 `pnpm test:live`: the real voice and OpenAI, spoken to through a virtual microphone; costs money
    permissions.live.ts a spoken request, the permission question aloud, and a spoken yes and no
```

## Words used here

- **Session:** your coding session in Pi or omp. It does the coding work.
- **Voice:** GPT-Live, the model you talk to. It handles the conversation and hands coding work to the session.
- **Voice process:** the program in `src/voice/` that runs the voice.
- **Request:** something you said that the voice handed to the session. It shows in the session as a message starting with 🎤.
- **Event:** something the voice process reports, such as a finished sentence (`turn`). All of them are listed in `src/shared/protocol.ts`.
- **Run:** one stretch of work by the session, from a message to its final answer.

## Files on your machine

Everything is in `~/.pi-earpiece/` (or `PI_EARPIECE_HOME`):

| File            | What it is                                                                  |
| --------------- | --------------------------------------------------------------------------- |
| `.env`          | Your OpenAI key, readable only by you                                       |
| `settings.json` | The voice, model, microphone and speakers you chose                         |
| `voice.json`    | The running voice process's port and token; removed when voice turns off    |
| `bin/lk`        | LiveKit's `lk`, if it had to be downloaded                                  |
| `voice.log`     | Everything the voice process and `lk` print; look here if voice won't start |
| `sessions/`     | One event log per voice conversation, both sides, as plain text             |

## Rules that keep it working

- Nothing in `src/index.ts`, `src/extension/` or `src/shared/` imports a dependency.
- Only `src/voice/` imports LiveKit.
- The published package carries the voice process built to JavaScript in `dist/` (`pnpm build`, run by `npm pack`), because Node does not run TypeScript from inside `node_modules`. A checkout runs `src/` directly. The extension always ships as source; Pi and omp run TypeScript themselves.
- A new event or API route goes in `src/shared/protocol.ts` first, so both sides are typed against it.
- The voice process waits 4 s for an answer to a request, so the extension answers within 2 s and reports how the run went later. If neither the host nor a run has taken the message by then, the voice says it was sent, not that work has started.
- A stopped `VoiceProcess` delivers no events and sends no commands, so nothing downstream has to ask which process an event came from.
- Which spoken words the session already has is recorded in one place, `voice/leftover-speech.ts`, and named on the way out (`turn.delegated`, `host.request.covers`). The extension leaves out exactly those, instead of matching the text again.
- A live voice conversation costs money. Test the extension against the real API with a stand-in voice (`test/helpers/fake-host.ts`).
