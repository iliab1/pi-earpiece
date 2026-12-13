# pi-earpiece: agent instructions

- Commits use Conventional Commits. **Never** add `Co-Authored-By:` or "Generated with …" attribution lines to commits or PRs.
- Before committing: `pnpm check` (typecheck, lint, format check, tests). `pnpm format` fixes formatting. A git hook runs it, and checks the commit message, on every commit; don't skip the hooks.
- Layout ([ARCHITECTURE.md](ARCHITECTURE.md) has the full picture; keep it up to date when you move or add a file):
  - `src/index.ts` and `src/extension/`: the extension. It runs inside Pi (Node) and omp (Bun), so it must not import any dependency; Pi's types are imported as types only.
  - `src/voice/`: the voice process, the only code that may import LiveKit.
  - `src/shared/`: the API, the events, paths and settings used by both sides. No dependencies.
  - `test/`: vitest.
- User-visible changes get a line in `CHANGELOG.md` under the version in `package.json`; Pi shows it after an update.
- Voice runs use the OpenAI realtime API and cost money: ask before starting one. Test the extension against a stand-in voice process instead.
- `pnpm test:e2e` drives the real Pi (and omp, if installed) in tmux with a stand-in model and voice; it costs nothing. Run it after a change to what the user sees or to how voice starts, and add a scenario for a new feature. It takes over a minute, so it is not part of `pnpm check`.
- `pnpm test:live` is a real voice conversation: macOS speaks into the virtual microphone BlackHole 2ch and the real voice (OpenAI) answers. Each run costs money and is heard on the speakers, so ask before running it. It is not part of CI.
- Never print or commit the OpenAI key.
