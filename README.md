# Dotfiles

This repository contains dotfiles managed using
[chezmoi](https://www.chezmoi.io/).

Setting up a new machine? Follow the runbook in [SETUP.md](SETUP.md).

## Layout

Each profile has its own self-contained chezmoi source directory at the top of
this repository. Nothing applies from the repository root.

The profiles that exist today:

| Profile            | Source directory    |
|--------------------|---------------------|
| `personal-mac`     | `personal-mac/`     |
| `work-mac`         | `work-mac/`         |
| `personal-fedora`  | `personal-fedora/`  |
| `personal-bazzite` | `personal-bazzite/` |

Adding one is just another top-level directory plus a machine pointed at it.

A profile directory holds its own `.chezmoiignore`, `.chezmoidata/`,
`.chezmoiexternal.toml`, and `.chezmoiscripts/`, and contains no profile
conditionals — the directory *is* the condition. Files shared by more than one
profile (`claude-home/`, `zed_settings.json`, the Docker build contexts) stay at
the repository root and are reached from a profile directory with
`{{ .chezmoi.sourceDir | dir }}` in templates, or
`$(dirname $(chezmoi source-path))` in scripts.

Reference material about the configuration — specifications and style guides
that inform it but are never applied — lives in
[`resources`](resources/README.md), also at the repository root.

Because chezmoi's default source directory is the repository root, root
`.chezmoiignore` fails with an explanatory error rather than letting a machine
with no `sourceDir` apply every profile directory into `$HOME` as literal
directories.

## Config

Create `~/.config/chezmoi/chezmoi.toml` to configure machine-specific values.
`sourceDir` selects the profile directory:

```toml
sourceDir = "~/.local/share/chezmoi/work-mac"

[data]
    profile = "work-mac"

[data.git]
    name = "Your Name"
    email = "you@example.com"
```

| Key               | Required | Default      | Description                                                    |
|-------------------|----------|--------------|----------------------------------------------------------------|
| `sourceDir`       | yes      | -            | profile source directory; must match `profile`                 |
| `profile`         | yes      | -            | dotfile profile; the name of the `sourceDir` directory         |
| `git.name`        | yes      | -            | git username                                                   |
| `git.email`       | yes      | -            | git email                                                      |
| `git.signingkey`  | no       | -            | SSH public key string for commit signing; enables signing when set |

## MarkEdit preview extension

The [MarkEdit-preview](https://github.com/MarkEdit-app/MarkEdit-preview)
extension is managed by chezmoi on the `personal-mac` and `work-mac` profiles
(MarkEdit itself is installed by the package list there):

- **Version** is pinned in the profile's `.chezmoidata.toml`
  (`markeditPreview.version`).
  To upgrade, pick a tag from the
  [releases](https://github.com/MarkEdit-app/MarkEdit-preview/tags), bump the
  value, and run `chezmoi apply` — the profile's `.chezmoiexternal.toml` embeds
  the version in the download URL, so changing it re-downloads the script.
- **Settings** live under the `extension.markeditPreview` node in MarkEdit's
  managed `settings.json`
  (`~/Library/Containers/app.cyan.markedit/Data/Documents/settings.json`).
  The extension's self-update check is set to `never` since chezmoi owns the
  version.

Restart MarkEdit after applying for changes to take effect.

## Pi agent configuration

[Pi](https://github.com/earendil-works/pi) is the coding-agent harness. Its
agent directory is `~/.pi/agent`, and chezmoi manages a curated subset of it
per profile under `dot_pi/agent/` — each profile owns its own copy, so work and
personal configuration never leak into each other.

Tracked on both `personal-mac` and `work-mac`:

- **`AGENTS.md`** — user-level instructions (tooling, code, markdown, and
  writing-style rules). Pi loads it across every working directory.
- **`simplified-technical-english.md`** — the STE writing reference (see
  [`resources`](resources/README.md)).
- **`extensions/ste-guard.ts`** — scores assistant prose against the STE
  directives and requests a rewrite when it drifts too far. It reads
  `AGENTS.md` and `simplified-technical-english.md` from `~/.pi/agent`, so Pi's
  STE setup is self-contained and does not depend on `~/.claude`.
- **`settings.json`** — managed by a
  [`modify_` template](https://www.chezmoi.io/user-guide/manage-different-types-of-file/#manage-part-but-not-all-of-a-file)
  (`modify_settings.json`), not a whole-file copy. It enforces the keys we care
  about (`defaultProvider`, `defaultModel`, `hideThinkingBlock`) while passing
  through the machine-specific keys Pi writes itself — notably `deviceId` and
  `lastChangelogVersion` — which are read from the current file and never
  overwritten. Edit the enforced values per profile in that template.

Tracked on `work-mac` only:

- **`mcp.json`** — the Slack MCP server. Its OAuth tokens live in the untracked
  `~/.pi/agent/mcp-auth.json`, not here.

Not tracked (machine-specific or secret, left untouched by chezmoi because
`dot_pi/agent/` is a plain, non-`exact_` directory): `auth.json`,
`mcp-auth.json`, `models-store.json`, `sessions/`, and `trust.json`.

## Node.js (nvm + yarn)

Node tooling is managed by chezmoi on the `personal-mac` and `work-mac`
profiles (it lives outside the package list because nvm is unsupported under
Homebrew and brew's `yarn` would drag in brew's own `node`):

- **nvm** is installed as an archive checkout of the pinned release
  (`nvm.version` in the profile's `.chezmoidata.toml`) via its
  `.chezmoiexternal.toml` — not
  with nvm's `install.sh`, which would edit the chezmoi-managed shell
  profile. To upgrade, pick a tag from the
  [releases](https://github.com/nvm-sh/nvm/releases), bump the value, and
  run `chezmoi apply`.
- **node** is installed by `.chezmoiscripts/run_onchange_after_install-node.py`,
  pinned as `node.version` in the profile's `.chezmoidata.toml`. Bump the value and run
  `chezmoi apply` to install the new version and make it the nvm default
  (old versions are kept; remove them with `nvm uninstall <version>`).
- **yarn** comes from Corepack (bundled with node), enabled by the same
  script — there is no separate yarn install.
- **Global npm packages** are listed as `node.globals` in the profile's
  `.chezmoidata.toml` and installed by the same script (`work-mac` only;
  the key is optional and a profile without it installs nothing). nvm scopes
  globals to one Node.js version, so the list is rendered into the script:
  bumping `node.version` changes the rendering, re-runs the script, and
  reinstalls the packages into the new version. `work-mac` uses this for
  `typescript` and `typescript-language-server`, which back the `ts_ls`
  language server in Neovim.

## Go tools

A few programs ship only as a Go module — no Homebrew formula or cask, and no
`curl | sh` installer either. Those are managed on `work-mac` the same way
packages are, a declarative list plus one converging script, except that
`go install` builds each one from source at the pinned version:

- **The list** is `work-mac/.chezmoidata/go-tools.toml`. Each `go.tools` entry
  is the module path to install and the version to pin. Pin a concrete version
  rather than `latest`: the binary is stamped with whatever `latest` resolved
  to, which never equals the literal string, so a `latest` entry rebuilds every
  time the script runs.
- **The runner** is
  `work-mac/.chezmoiscripts/run_onchange_after_install-go-tools.py`. It builds
  into `$(go env GOBIN)`, or `$(go env GOPATH)/bin` when `GOBIN` is unset,
  which `.zprofile` puts on `PATH`. It runs in the `after_` phase so the `go`
  formula it needs is already installed.
- **Adding or bumping** a tool changes the rendering and re-runs the script on
  the next apply. Each tool is checked separately against the version stamped
  into its installed binary (read with `go version -m`, which is correct even
  though a `go install` build carries no `-ldflags` version), so bumping one
  tool does not rebuild the others.

Converges only: a tool is built when it is missing or stamped with a different
version, and a tool removed from the list is **not** uninstalled — drop it with
`rm $(go env GOPATH)/bin/<name>`. Unlike the Homebrew script this does not
audit the bin directory, so a binary installed there by hand is invisible
rather than reported.

Currently managed this way:

| Profile    | Tool                                                                         | Purpose                                |
|------------|------------------------------------------------------------------------------|----------------------------------------|
| `work-mac` | [jsonnet-language-server](https://github.com/grafana/jsonnet-language-server) | `jsonnet_ls` language server in Neovim |

## Installer scripts

Some tools ship no Homebrew formula or cask, only a `curl … | sh` installer.
Those are managed on both Mac profiles the same way packages are — a
declarative list plus one script that applies it — but with the installer
itself vendored into the repository instead of fetched at apply time:

- **The scripts** live in `<profile>/.installers/<tool>/`. Source entries
  beginning with `.` are invisible to chezmoi, so nothing there is written into
  `$HOME`; the copies exist to be read and diffed before they run. See
  `<profile>/.installers/README.md` for how to add or refresh one.
- **The list** is `<profile>/.chezmoidata/installers.toml`. Each entry names the
  vendored script, its upstream URL, the commands that must already be on
  `PATH` (`requires`), commands that must succeed (`preflight`, e.g.
  `gh auth status`), and environment variables to set for the installer
  process (`env`).
- **The runner** is `<profile>/.chezmoiscripts/run_after_run-installers.py`,
  identical in both profiles. It puts the nvm default node on `PATH` (so `node`
  resolves), checks each installer's prerequisites, and runs the ones whose
  prerequisites are met. A profile that declares no installers renders an empty
  list and the runner does nothing.

An installer with unmet prerequisites is **skipped with a warning, not a
failure** — a fresh machine can finish applying and pick the installer up on a
later run, once (for example) `gh auth login` has happened. That retry is why
the runner is a
plain `run_` script: it runs on every apply and decides for itself whether there
is work to do, using a stamp under
`~/.local/state/chezmoi/installers/<name>`. The stamp covers the vendored
script's contents plus the entry's `requires` and `env`, so changing any of
them re-runs the installer; `rm ~/.local/state/chezmoi/installers/<name>`
forces a re-run.

Currently managed this way:

| Profile        | Tool                                              | Prerequisites                                                                        |
|----------------|---------------------------------------------------|--------------------------------------------------------------------------------------|
| `work-mac`     | [Graft](https://github.com/grafana/plugin-graft)  | `curl`, `gh`, `git`, `node`, `unzip`, an authenticated `gh`, and a supported browser |
| `personal-mac` | none yet                                          | -                                                                                    |

Graft keeps itself up to date after install (`graft-update`), so the vendored
script only needs refreshing when the installer itself changes.

## Keychain secrets

Secrets are never stored in this repository. Scripts read them from the
macOS Keychain at runtime. This table is the authoritative list — when
adding a script that reads a new Keychain item, add it here.

| Keychain item             | Contents                                              | Used by                                     |
|---------------------------|-------------------------------------------------------|---------------------------------------------|
| `Claude Code-credentials` | Claude OAuth + MCP OAuth tokens (managed by Claude Code) | `sandbox` — passed as `CLAUDE_CREDENTIALS`  |
| `gcx-sandbox`             | Grafana service-account token (`glsa_...`)            | `sandbox` — passed as `GRAFANA_TOKEN`       |

The `sandbox` script also forwards a GitHub token, but that is managed by
the `gh` CLI (rotate with `gh auth login`), not the Keychain.

### Rotating `Claude Code-credentials`

This item holds the Claude Code OAuth tokens (enterprise login) plus OAuth
tokens for plugin MCP servers (currently Slack), and is created and updated
by Claude Code itself. To refresh the Claude login, run `claude` and
re-authenticate (`/login`); revoke old sessions from your claude.ai account
settings. To refresh MCP tokens, run `/mcp` inside Claude Code and
re-authenticate the Slack server; revoke old grants from the Slack
workspace's app settings.

### Rotating `gcx-sandbox`

1. In the Grafana instance, create a new token for the service account
   (Administration → Users and access → Service accounts), then revoke the
   old token.
2. Update the Keychain item — the `-w` flag with no value prompts for the
   token interactively so it stays out of shell history:

   ```sh
   security add-generic-password -a "$USER" -s "gcx-sandbox" -U -w
   ```
