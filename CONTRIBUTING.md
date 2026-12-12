# Contributing

## Before you write code

Open an issue first for anything larger than a bug fix. Features here start as a spec in
`docs/features/`, and a pull request that arrives without one is hard to review.

Read [docs/02-CONVENTIONS.md](docs/02-CONVENTIONS.md). The short version:

- TypeScript strict, pure ESM. Protocol types come only from `@augdeck/shared`.
- Everything that crosses a process is validated with zod on the way in.
- Comments are rare and say what the code cannot. No history, no notes to the reviewer.
- English everywhere: code, comments, commits, docs.

## Contracts

`docs/contracts/` defines the protocol between the daemon, the UI and the plugin. A change that
needs a different message, tool or table **says so in the issue** instead of editing a contract
inside the pull request: contracts carry a version and a changelog, and a test pins both to the
code.

## Running it

Node 22 (see `.nvmrc`) and pnpm 9.

```bash
pnpm i
pnpm -w build && pnpm -w typecheck && pnpm -w test
pnpm dev                                  # daemon on :7777, UI on :5173
```

Use another home and port when a daemon of your own is already running, so a test run cannot touch
your sessions:

```bash
AUGDECK_HOME=/tmp/augdeck-dev AUGDECK_PORT=47000 pnpm dev
```

## Pull requests

- Conventional commits, subject of 60 characters or fewer.
- A bug fix comes with a test that failed before it.
- A test that needs a clock, a real browser or a human says so; it does not pretend otherwise.
- CI runs build, typecheck, tests and a secret scan of the history.
- End-to-end scenarios (`pnpm e2e`) run locally with a logged-in `claude`: run the tags your change
  touches before asking for a merge ([docs/03-TESTING.md](docs/03-TESTING.md)).

## Security

Do not open a public issue for a vulnerability. See [SECURITY.md](SECURITY.md).

## License

By contributing you agree that your contribution is licensed under the [MIT License](LICENSE).
