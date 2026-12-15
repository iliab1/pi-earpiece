# Contributing

## Run it from a checkout

```bash
pnpm install  # also sets up the git hooks
omp -e /path/to/pi-earpiece/src/index.ts
# or: pi -e /path/to/pi-earpiece/src/index.ts
```

Then `/voice settings` to add your OpenAI key, and `/voice` to talk.

## Checks

```bash
pnpm check    # typecheck, lint, format check, tests
pnpm format   # fix formatting
pnpm test:e2e # the real Pi and omp in a terminal, about a minute; needs tmux
```

- Commits follow [Conventional Commits](https://www.conventionalcommits.org) (`feat: …`, `fix: …`), with no `Co-Authored-By:` or "Generated with" lines. A git hook checks the message and runs `pnpm check` before each commit; CI checks both again.
- The lint rules also enforce the boundaries in [ARCHITECTURE.md](ARCHITECTURE.md): the extension imports no dependency, and the extension and the voice process don't import each other.
- User-visible changes get a line in [CHANGELOG.md](CHANGELOG.md) under the version in `package.json`.

## The three test suites

- `pnpm test` is the unit tests, part of `pnpm check`.
- `pnpm test:e2e` runs a whole voice conversation in the real Pi, and in omp if it is installed: what the strip shows, a spoken request reaching the model, the mute key, the settings menu, permission questions, and the voice process starting and stopping. The model, the voice and `lk` are stand-ins, so it costs nothing.
- `pnpm test:live` is a real voice conversation: macOS speaks into the virtual microphone [BlackHole 2ch](https://github.com/ExistentialAudio/BlackHole), and the real voice answers permission questions. It needs your OpenAI key in `~/.pi-earpiece/.env`, costs money on every run, and is heard on the speakers, so it is not part of CI.
