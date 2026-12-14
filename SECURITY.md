# Security

## Reporting a vulnerability

Report it privately through GitHub: the repository's **Security** tab → **Report a vulnerability**.
Do not open a public issue for something exploitable.

Say what you did, what happened and which version you ran (`/healthz` answers with it). A proof of
concept helps more than a description.

## What AugDeck is, from a security point of view

AugDeck runs Claude Code sessions on your machine and gives them a UI. That makes its local daemon
a way to run commands as you, so the boundary that matters is who can reach it.

- The daemon binds to `127.0.0.1` only.
- Every HTTP route and the WebSocket refuse a request whose `Origin` or `Host` is not loopback, so
  a web page in your browser cannot drive it and DNS rebinding does not reach it.
- Any process running as your user can reach it. That is by design: such a process can already
  run commands as you.
- HTML that an agent puts in a panel runs in a sandboxed iframe with no network access and no
  access to the page around it.
- AugDeck has no telemetry. What can leave the machine does so by your choice:
  - a feedback report the model writes about AugDeck itself stays local until you open it as a
    GitHub issue and submit the form yourself; its text carries no host name, project name or
    session id;
  - the update check of a signed desktop build asks GitHub for the latest release. It sends
    nothing about you;
  - an unsigned desktop build asks GitHub's public API for the project's release list shortly
    after start and every 6 hours, to tell you a newer release exists. The request carries the client name
    `AugDeck` and nothing about you or your machine.
- Claude Code's permission prompts are left as they are. Only `AUGDECK_SKIP_PERMISSIONS=1`, or
  the desktop app started with `--skip-permissions`, starts sessions with
  `--dangerously-skip-permissions`.

## In scope

Anything that lets a web page, another machine or sandboxed panel content reach the daemon, read
session output, send input to a session, or run a command.

## Out of scope

What Claude Code itself does inside a session, and anything that needs a process already running
as your user.
