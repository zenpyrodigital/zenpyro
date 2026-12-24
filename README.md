# Zenpyro installer

Installs the Zenpyro website redesign skill for Claude Code, Codex, Antigravity and Hermes, sets up the tools it runs, and connects it to your CRM.

```sh
npx github:zenpyrodigital/zenpyro
```

It asks for your CRM's address, opens it in your browser for you to approve this computer, then downloads the skill from there. You need an account on a Zenpyro CRM with access to Onboarding. The skill isn't in this repository.

Needs Node.js 22 or newer, Git, and about 650 MB for the tools (once).

| Command | What it does |
|---|---|
| `npx github:zenpyrodigital/zenpyro` | Install, step by step |
| `npx github:zenpyrodigital/zenpyro update` | Get the latest skill |
| `npx github:zenpyrodigital/zenpyro doctor` | Check the install and the connection |
| `npx github:zenpyrodigital/zenpyro remove` | Uninstall and disconnect this computer |

| Option | |
|---|---|
| `--crm <url>` | Your CRM's address |
| `--yes`, `-y` | Don't ask: install for every agent found, with the tools |
| `--skill-only` | Skip the tools |
| `--with-cutouts` | Also install rembg, to cut products out of photos (Python 3.10+) |
| `--paste-token` | Paste a token from the CRM instead of approving in a browser |

© Zenpyro Technologies Inc.
