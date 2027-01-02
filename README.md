# HAProxy Config — VS Code Extension

[![VS Code Marketplace](https://img.shields.io/visual-studio-marketplace/v/gmm.gmm-haproxy-vscode?label=VS%20Code%20Marketplace&logo=visualstudiocode&logoColor=white&color=0078d4)](https://marketplace.visualstudio.com/items?itemName=gmm.gmm-haproxy-vscode)
[![Installs](https://img.shields.io/visual-studio-marketplace/i/gmm.gmm-haproxy-vscode?label=Installs&color=0078d4)](https://marketplace.visualstudio.com/items?itemName=gmm.gmm-haproxy-vscode)
[![Open VSX downloads](https://img.shields.io/open-vsx/dt/gmm/gmm-haproxy-vscode?label=Open%20VSX%20downloads&color=c160ef)](https://open-vsx.org/extension/gmm/gmm-haproxy-vscode)
[![Rating](https://img.shields.io/visual-studio-marketplace/stars/gmm.gmm-haproxy-vscode?label=Rating&color=0078d4)](https://marketplace.visualstudio.com/items?itemName=gmm.gmm-haproxy-vscode)
[![Star on GitHub](https://img.shields.io/github/stars/JuanTorchia/gmm-haproxy-vscode?style=social&label=Star%20on%20GitHub)](https://github.com/JuanTorchia/gmm-haproxy-vscode)
[![CI](https://github.com/JuanTorchia/gmm-haproxy-vscode/actions/workflows/ci.yml/badge.svg)](https://github.com/JuanTorchia/gmm-haproxy-vscode/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

**Install:** [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=gmm.gmm-haproxy-vscode) · [Open VSX](https://open-vsx.org/extension/gmm/gmm-haproxy-vscode) · **[Star on GitHub](https://github.com/JuanTorchia/gmm-haproxy-vscode)**

Open source on [GitHub](https://github.com/JuanTorchia/gmm-haproxy-vscode). If it helps you, a star helps others find it.

**Version-aware HAProxy language support for VS Code.** Stop memorizing directive names, guessing valid options, and discovering config errors only when HAProxy refuses to start.

> Full language support for HAProxy configuration files — recognized by name or by their section headers — with version-aware validation, intelligent autocompletion, and inline documentation right inside VS Code.

Built and maintained by [Juan Torchia](https://github.com/JuanTorchia) as part of [GMM Software Solutions](https://gmmhub.net/?utm_source=extension-readme&utm_medium=listing&utm_campaign=listing-links-202611&utm_content=haproxy-vscode-product).

---

## Quality evidence and release cadence

Changes accumulate on [`main`](https://github.com/JuanTorchia/gmm-haproxy-vscode/commits/main) and remain listed under [Unreleased](CHANGELOG.md#unreleased) until promotion. Every pull request runs the [CI workflow](.github/workflows/ci.yml) across Linux, Windows, and macOS, including lint, generated-doc checks, type-checking, dependency audits, [unit tests](test/), a real-world HAProxy corpus, VS Code integration tests, a production build, and VSIX content inspection. [CodeQL](.github/workflows/codeql.yml) and [dependency review](.github/workflows/dependency-review.yml) provide separate security checks. A [weekly catalog drift check](.github/workflows/catalog-drift.yml) compares the committed keyword index with the official manuals for every supported HAProxy branch.

Stable releases are limited to one per week, on Monday. A candidate must first spend at least 72 continuous hours as opt-in pre-releases in both the VS Code Marketplace and Open VSX, with the same functional code, green CI, and no known regressions. A change to code, dependencies, build, or packaging restarts the window. Only an urgent fix for a disclosed CVE or a critical crash may bypass the cadence or window, and the release record must identify the exception and completed checks.

See the [release and promotion policy](docs/release.md) for required evidence and reproducible commands, [Installation](#installation) for beta opt-in, the [release history](https://github.com/JuanTorchia/gmm-haproxy-vscode/releases), [CONTRIBUTING.md](CONTRIBUTING.md) for review expectations, and [SECURITY.md](SECURITY.md) for private vulnerability reporting.

---

## Why DevOps and SRE teams use it

- **Catch mistakes before reloads** — unknown directives, wrong sections, undefined backends, deprecated options, and version mismatches show up while editing.
- **Edit against the HAProxy version you run** — validate configs for HAProxy 2.4 through 3.5 per workspace. The keyword catalog is checked weekly against the official configuration manual of every supported branch, so new keywords such as native ACME (`acme`, `ssl-f-use`), `healthcheck` and `http-hardening` sections are known with the version that introduced them.
- **Keep context in VS Code** — completions, hover docs, snippets, formatting, folding, quick fixes, safe backend rename, find all references, and Outline navigation reduce trips to the manual.

How it compares to the other HAProxy extensions: see [Why this extension / How it compares](#why-this-extension--how-it-compares).

---

## Features

### HAProxy Kubernetes Ingress Controller

YAML and Helm files get focused intelligence for the official
[`haproxytech/kubernetes-ingress`](https://github.com/haproxytech/kubernetes-ingress) controller without replacing your YAML tooling. The language server activates only for an `Ingress` that selects the `haproxy` class or uses `haproxy.org/*`, a controller ConfigMap identified by name or known keys, or a matching Helm `ingress` block.

- Completion and hover for the controller 3.4 `haproxy.org/*` annotations and ConfigMap keys.
- Diagnostics for unknown or misspelled keys, invalid values, deprecated aliases and removed options.
- Embedded HAProxy validation for `backend-config-snippet` and `frontend-config-snippet`, including section and directive rules from the selected HAProxy version.
- A reproducible catalog generated from a pinned official controller commit with `npm run ingress:generate`; CI can verify it with `npm run ingress:check`.

The extension does not run `kubectl`, contact a cluster, format YAML, or claim unrelated Kubernetes resources.

---

### Syntax Highlighting
Every token in your HAProxy config gets meaningful color — section headers, directives, ACL names, backend references, IP addresses, ports, and timeouts.

![Syntax highlighting](https://raw.githubusercontent.com/JuanTorchia/gmm-haproxy-vscode-assets/main/01-syntax-highlighting.png)

---

### Intelligent Autocompletion
Context-aware suggestions that know which directives are valid in each section. No more guessing whether `use_backend` belongs in a `backend` or a `frontend`.

- Filters by section type (`frontend`, `backend`, `global`, etc.)
- Respects `mode http` vs `mode tcp` — only shows relevant options
- Deprecated directives shown with strikethrough
- Every suggestion includes signature and documentation

![Autocompletion demo](https://raw.githubusercontent.com/JuanTorchia/gmm-haproxy-vscode-assets/main/02-completion.gif)

---

### Version-Aware Validation
Select your HAProxy version and get real-time diagnostics tailored to it. Directives HAProxy no longer accepts, like `reqrep`? Flagged as errors. Options deprecated in 3.0? Flagged as warnings — with the exact migration path.

- **Errors** — unknown directives, wrong section, removed features, syntax issues
- **Warnings** — deprecated directives with upgrade hints
- **Names HAProxy refuses** — a frontend and a backend with the same name (a warning in HAProxy 3.1 and 3.2, an error from 3.3 on), repeated backends or servers, and conditions that use an ACL the section does not declare
- **Old syntax HAProxy refuses** — an address in a `listen` or `frontend` header, headers inside `option httpchk` (from 2.8 on), and server ports with a path such as `app1:8443/auth` (from 3.0 on)
- **Unknown options** — a typo such as `chek` or `verfy` on a `bind`, `server`, `server-template` or `default-server` line, and options the selected version removed (`bind … process`) or does not have yet
- **Cross-references** — `use_backend` pointing to an undefined backend. Configs split across files (`haproxy -f conf.d/`) resolve `from`, backends and caches against the other `*.cfg` files of the workspace folder
- **Missing sections HAProxy needs to start** — `resolvers` and `track` on a server, `stick-table … peers`, `email-alert mailers`, `http_auth()`, stick tables (`track-sc0 … table`, `table_*()`, `sc_*()`, `src_*()`) and `errorfiles`, when nothing defines the name. Names set by variables are not checked, and neither are files without a `global` or `defaults` section. When a file is open without its folder and there are other configs next to it, nothing is reported, because they may define the name
- **Routing logic** — catches the rule-order mistakes that HAProxy accepts silently (see below)

![Validation diagnostics demo](https://raw.githubusercontent.com/JuanTorchia/gmm-haproxy-vscode-assets/main/03-validation.gif)

Focused demo config: [`docs/demo-configs/09-undefined-backend.cfg`](docs/demo-configs/09-undefined-backend.cfg)

![Undefined backend diagnostic screenshot](https://raw.githubusercontent.com/JuanTorchia/gmm-haproxy-vscode-assets/main/09-undefined-backend.gif)

---

### Routing Logic Lint
HAProxy loads these configs without errors, yet they do not route the way they read. Each check is conservative — when in doubt it stays quiet — and can be turned off on its own (see [Configuration](#configuration)).

| Check | Severity | Example |
|---|---|---|
| Rule written after a rule HAProxy evaluates later | Warning | `http-request set-header` below `redirect` or `use_backend` still runs first — HAProxy evaluates `tcp-request` → `http-request` → `redirect` → `use_backend` → `use-server`, not line order |
| Unreachable routing | Warning / Information | `use_backend api if is_api` below an unconditional `use_backend app` never matches, and `default_backend` is never used |
| Unused ACL | Information (faded) | `acl is_legacy ...` never referenced in its section |
| Missing timeouts | Warning | a `frontend` without `timeout client`, or a `backend` with servers and no `timeout connect` / `timeout server`, neither locally nor through `defaults` / `from` |
| Missing ACL or map file | Information | `acl blocked src -f /etc/haproxy/blocklist.acl` when the file is not next to the config or in the workspace |

---

### TLS Lint (Mozilla Profiles)
Checks `bind`/`server` TLS options and the global `ssl-default-*` settings against the Mozilla Server Side TLS guidelines (guideline 6.0, pinned). Pick the `intermediate` (default) or `modern` profile with `haproxy.tls.profile`. A config generated by the [TLSRef Configurator](https://configurator.tlsref.org/) for that profile reports nothing.

| Rule ID | Severity | Example | Quick fix |
|---|---|---|---|
| `tls-weak-protocol` | Warning | `ssl-min-ver TLSv1.0`, `force-tlsv11` | Use the profile minimum |
| `tls-protocol-not-in-profile` | Information | TLSv1.2 (explicit or HAProxy's default) under `modern` | Use / add `ssl-min-ver TLSv1.3` |
| `tls-weak-cipher` | Warning | RC4, 3DES/DES, EXPORT, NULL, MD5 or CBC-SHA1 suites in `ciphers` / `ssl-default-bind-ciphers` | — |
| `tls-cipher-not-in-profile` | Information | A cipher or TLS 1.3 ciphersuite the profile does not list | — |
| `tls-hsts-missing` | Information | A `mode http` frontend with `bind … ssl` and no `Strict-Transport-Security` header | — |
| `tls-hsts-short-max-age` | Information | `max-age=31536000`, below the profile's 63072000 | Set the profile value |
| `tls-prefer-server-ciphers` | Information | Listeners without `prefer-client-ciphers` | Add the option |
| `tls-weak-dhparam` | Warning | `tune.ssl.default-dh-param 1024`, or a 1024-bit `ssl-dh-param-file` in the workspace | — |
| `tls-session-tickets` | Information | Listeners without `no-tls-tickets` (and no `tls-ticket-keys`) | Add the option |

A protocol quick fix is not offered when another option, such as a lower `ssl-max-ver`, would leave HAProxy unable to start; the message names the option to change first.

Turn the lint off with `haproxy.tls.lint.enable`, drop single rules with `haproxy.tls.lint.disabledRules`, or silence one line:

```haproxy
    # gmm-lint-disable-next-line tls-weak-protocol
    bind :8443 ssl crt /etc/haproxy/legacy.pem ssl-min-ver TLSv1.0
    bind :443 ssl crt /etc/haproxy/site.pem  # gmm-lint-disable-line tls-session-tickets
```

The same rule IDs, settings and comments are used by the [NGINX Config](https://github.com/JuanTorchia/gmm-nginx-vscode) extension. Details: [docs/tls-lint.md](docs/tls-lint.md).

---

### Certificate Insights
Hover a `crt`, `crt-list` or `ca-file` path to see what is behind it: subject, SANs, issuer, validity, days left, the chain and whether the private key in the PEM (or its `.key` sidecar) matches — never the key itself. Press `F12` to open the file, or use the **Open in CertView** CodeLens when the [CertView](https://marketplace.visualstudio.com/items?itemName=gmm.certview) extension is installed.

| Rule ID | Severity | Example |
|---|---|---|
| `cert-expired` / `cert-expiring` | Warning | A certificate (leaf or chain) expired, or expires within `haproxy.certificates.expiryWarningDays` (30) days |
| `cert-key-mismatch` | Error | The private key does not belong to the served certificate — HAProxy refuses to start |
| `cert-key-unverifiable` | Information | The private key is encrypted, so it cannot be checked |
| `cert-name-mismatch` | Warning | A `crt-list` SNI filter not covered by the certificate's SANs |
| `cert-chain-order` / `cert-chain-incomplete` | Information | Intermediate written before the leaf, or missing (unless `issuers-chain-path` is set) |

Only files inside the workspace are read (symlinks included); certificates that live only on the load balancer are skipped silently. Opt in to reading local paths outside the workspace with `haproxy.certificates.allowOutsideWorkspace`. Details: [docs/certificates.md](docs/certificates.md).

---

### Hover Documentation
Hover over any directive for instant reference: signature, description, valid sections, version availability, and a direct link to the HAProxy docs.

![Hover documentation demo](https://raw.githubusercontent.com/JuanTorchia/gmm-haproxy-vscode-assets/main/04-hover.gif)

---

### Go-to-Definition
Press `F12` (or `Ctrl+Click`) on any backend name in a `use_backend` or `default_backend` directive to jump directly to its definition.

![Go-to-definition](https://raw.githubusercontent.com/JuanTorchia/gmm-haproxy-vscode-assets/main/05-definition.gif)

---

### Rename Backend, Find All References, and Outline

Navigate and refactor named HAProxy objects without hunting through the file by hand. Everything below works on the parsed config, not on text search, so a backend called `api` never matches `api-v1` or a path like `/api`.

#### Rename a backend safely (`F2`)

Put the cursor on a backend name — in its `backend` header or anywhere it is used — and press `F2`. The new name is applied to the definition and every reference in one edit: `use_backend` and `default_backend`, stick tables (`track-sc0 … table`, `sc_http_req_rate(0,<table>)`, `stick on … table`), `track <backend>/<server>`, sample fetches such as `nbsrv(<backend>)`, `log backend@<backend>` and the `use-backend` line of an SPOE agent. Names are case-sensitive, as in HAProxy: renaming `api` leaves `API` alone.

In a split config (`haproxy -f conf.d/`) the edit covers the other `*.cfg` files of the workspace folder. A file that defines the same name itself is another config and is left alone, and a reference belongs to the nearest file that defines it. The rename is refused, with the reason, when the new name is already taken or invalid, or when a reference could belong to two configs.

Rename also works for frontends, ACLs, servers, named `defaults`, caches, userlists, resolvers, and peers. Negated ACL references such as `!is_api` keep the `!`. Press `Ctrl+Enter` in the rename box to preview the edit before applying it.

![Renaming a backend with F2 updates the backend header, both use_backend lines and default_backend](https://raw.githubusercontent.com/JuanTorchia/gmm-haproxy-vscode-assets/main/10-rename.gif)

Focused demo config: [`docs/demo-configs/10-rename.cfg`](docs/demo-configs/10-rename.cfg)

#### Find all references and highlight occurrences (`Shift+F12`)

Press `Shift+F12` on a backend, ACL, or server name to peek every place it is defined and used, or `Shift+Alt+F12` to list them in the References panel. Placing the cursor on a name also highlights its definition and all of its references in the editor, so you can see at a glance which frontends route to a backend before you change or remove it.

![Find all references on a backend shows its definition, two use_backend lines and a default_backend line](https://raw.githubusercontent.com/JuanTorchia/gmm-haproxy-vscode-assets/main/11-references.png)

#### Outline and Go to Symbol (`Ctrl+Shift+O`)

The Outline view and breadcrumbs list every section — `global`, `defaults`, `frontend`, `backend`, `listen`, `userlist`, and the rest — with their `bind`, `acl`, and `server` lines nested underneath. Press `Ctrl+Shift+O` (`Cmd+Shift+O` on macOS) to jump to any section or server by name in a large config.

![Outline view listing frontends, backends, binds, ACLs and servers of an HAProxy config](https://raw.githubusercontent.com/JuanTorchia/gmm-haproxy-vscode-assets/main/12-outline.png)

References, highlights, and symbols stay inside the current configuration file. Names built at runtime (`use_backend be_%[…]`) are never renamed. Review the resulting diff before reloading production HAProxy.

---

### Section Folding
Collapse and expand individual HAProxy sections to focus on what matters.

![Section folding](https://raw.githubusercontent.com/JuanTorchia/gmm-haproxy-vscode-assets/main/06-folding.png)

---

### Quick Fix — Removed Directives
A lightbulb quick fix replaces a directive HAProxy no longer loads when the new spelling does the same:

| Directive | Removed in | Replaced with |
|---|---|---|
| `option forceclose` | 2.5 (deprecated before) | `option httpclose` |
| `redispatch`, `redisp` | 2.1 | `option redispatch` |

Other removed or deprecated directives, such as `reqrep`, need a rewrite: the diagnostic names what to use instead. TLS findings have their own [quick fixes](#tls-lint-mozilla-profiles).

---

### Snippets
Start typing a section name and get a fully-formed boilerplate with tabstops. No more blank-page paralysis.

| Prefix | Inserts |
|---|---|
| `global` | Global block with logging, threads, stats socket |
| `defaults` | Defaults with all common timeouts |
| `frontend` | HTTP frontend |
| `frontend-ssl` | HTTPS frontend with SSL termination |
| `backend` | HTTP backend with health check |
| `backend-ssl` | HTTPS backend |
| `listen` | HAProxy stats listener |
| `acl` | ACL definition |
| `use_backend` | Conditional backend routing |
| `server` | Server line with health check params |
| `httpchk` | HTTP health check option |

---

### Document Formatting
One keypress (`Shift+Alt+F`) normalizes your entire config: section headers at column 0, directives indented consistently, blank lines cleaned up — without touching your comments or string values.

The parser follows HAProxy's [quoting and escaping rules](https://docs.haproxy.org/3.5/configuration.html#2.2).
For example, `log-format foo\#bar` keeps the hash in the value, and `log-format "one "'two'` passes
one argument. Format Document keeps a trailing space or tab protected by a backslash.
HAProxy does not continue a line after a trailing `\`, so a directive split that way is an error.

---

## Try the examples

The [`examples/`](examples/) workspace maps the main features to commented,
realistic configs that CI opens in VS Code on every pull request.

| Feature | Example |
| --- | --- |
| Completion, hover, formatting, Outline, references, and rename | [`production-ready.cfg`](examples/production-ready.cfg) |
| Native ACME and other HAProxy 3.2 keywords, version gating | [`acme-haproxy-3.2.cfg`](examples/acme-haproxy-3.2.cfg) |
| Removed directives, version validation, routing, timeout, and ACL diagnostics | [`diagnostics.cfg`](examples/diagnostics.cfg) |
| Mozilla TLS profile lint and quick fixes | [`tls-security.cfg`](examples/tls-security.cfg) |
| Certificate hover, navigation, expiry, and key matching | [`certificate-checks.cfg`](examples/certificate-checks.cfg) |

See the [examples guide](examples/README.md) for what to try and what each
file is expected to report.

---

## Multi-Version HAProxy Support

Validate your config against the exact HAProxy version running in production. Switch versions per workspace — no global settings that affect other projects.

| Version | Type | Status |
|---|---|---|
| **3.5** | Stable | ✅ Latest stable |
| **3.4** | LTS | ✅ Latest LTS |
| **3.3** | Stable | ✅ Supported |
| **3.2** | LTS | ✅ Recommended — default |
| **3.1** | Stable | ⚠️ End of life |
| **3.0** | LTS | ✅ Supported |
| **2.8** | LTS | ✅ Critical fixes only |
| **2.6** | LTS | ✅ Critical fixes only |
| **2.4** | LTS | ⚠️ End of life |

The status bar shows your active version at all times. Click it to switch instantly.

Selecting a version that has reached end of life adds a warning diagnostic to the file, so an unsupported target is visible while editing rather than at upgrade time.

---

## Installation

| Channel | Install |
| --- | --- |
| VS Code Marketplace | [Install HAProxy Config](https://marketplace.visualstudio.com/items?itemName=gmm.gmm-haproxy-vscode) or search for `HAProxy Config` in Extensions |
| Open VSX (VSCodium, Gitpod, Eclipse Theia) | [Install from Open VSX](https://open-vsx.org/extension/gmm/gmm-haproxy-vscode) |
| JetBrains Marketplace | [Install the sibling HAProxy Language Support plugin](https://plugins.jetbrains.com/plugin/35273-haproxy-language-support) for IntelliJ IDEA, PyCharm, and compatible IDEs |
| GMM Hub | [Product page, support boundaries, and editor links](https://gmmhub.net/products/haproxy-config-vscode?utm_source=extension-readme&utm_medium=listing&utm_campaign=listing-links-202611&utm_content=haproxy-vscode-product) |

**From the command line:**
```bash
code --install-extension gmm.gmm-haproxy-vscode
```

**Opt into beta builds:** open the extension's page in your editor, use the
Install button dropdown (or the extension gear after installation), and choose
**Install Pre-Release Version** / **Switch to Pre-Release Version**. This works
with VS Code Marketplace and with Open VSX clients that expose VS Code's
pre-release control. Choose **Switch to Release Version** to return to stable.
Beta builds use the same extension ID and settings; they are published only for
changes that need early feedback, so a beta may not always be available.

The JetBrains plugin runs this extension's language server, so validation and
documentation stay aligned across both editors. It requires a compatible
Node.js installation. Source: [gmm-haproxy-jetbrains](https://github.com/JuanTorchia/gmm-haproxy-jetbrains).

The extension recognizes `haproxy.cfg`, `haproxy.conf`, `haproxy*.cfg` and files under a `haproxy/` directory automatically. Other `.cfg` and `.conf` files switch to HAProxy only when they contain an HAProxy section header (`global`, `defaults`, `frontend`, `backend`, `listen`, …) at the start of a line; nginx, Samba, `setup.cfg` and other formats keep their own language. If another extension (nginx, Apache) already claims `.conf` files, that language takes priority. A language you pick manually is kept for the session. To force HAProxy for a file, add it to `files.associations`:

```json
"files.associations": { "**/lb/*.conf": "haproxy" }
```

How to check an HAProxy config before reload, version by version: [gmmhub.net/haproxy-config-check](https://gmmhub.net/haproxy-config-check?utm_source=extension-readme&utm_medium=listing&utm_campaign=listing-links-202611&utm_content=haproxy-vscode-guide)

Need help with this in your team's workflow? [See how to work with GMM](https://gmmhub.net/work-with-gmm?utm_source=extension-readme&utm_medium=listing&utm_campaign=listing-links-202611&utm_content=haproxy-vscode-work).

---

## Configuration

All settings are available under `File → Preferences → Settings → HAProxy`.

![Settings panel](https://raw.githubusercontent.com/JuanTorchia/gmm-haproxy-vscode-assets/main/settings.png)

<!-- settings-table:start -->
| Setting | Default | Description |
| --- | --- | --- |
| `haproxy.version` | `3.2` | HAProxy version to validate configuration against. Allowed: `2.4`, `2.6`, `2.8`, `3.0`, `3.1`, `3.2`, `3.3`, `3.4`, `3.5`. |
| `haproxy.validate.enable` | `true` | Enable or disable live configuration validation. |
| `haproxy.validate.ruleOrder` | `true` | Warn when a rule is written after a rule HAProxy evaluates later. |
| `haproxy.validate.unreachableBackends` | `true` | Warn about use_backend/default_backend rules shadowed by an unconditional use_backend. |
| `haproxy.validate.unusedAcls` | `true` | Report ACLs that are defined but never used in their section. |
| `haproxy.validate.missingTimeouts` | `true` | Warn about frontends, backends and listen sections without client/connect/server timeouts. |
| `haproxy.validate.missingFiles` | `true` | Report acl -f and map() files that cannot be found next to the config or in the workspace. |
| `haproxy.tls.lint.enable` | `true` | Check TLS settings against the Mozilla Server Side TLS guidelines. |
| `haproxy.tls.profile` | `intermediate` | Mozilla TLS profile the TLS lint checks against. Allowed: `intermediate`, `modern`. |
| `haproxy.tls.lint.disabledRules` | `[]` | TLS lint rule IDs that are never reported. |
| `haproxy.certificates.diagnostics` | `true` | Inspect the certificates and keys that crt and crt-list point to. |
| `haproxy.certificates.expiryWarningDays` | `30` | Warn when a certificate expires within this many days. |
| `haproxy.certificates.allowOutsideWorkspace` | `false` | Also read certificate and key files outside the workspace folders. |
| `haproxy.certView.codeLens` | `true` | Show an Open in CertView CodeLens above crt and ca-file paths. |
| `haproxy.completion.enable` | `true` | Enable or disable autocompletion. |
| `haproxy.trace.server` | `off` | Language server trace level for debugging. Allowed: `off`, `messages`, `verbose`. |
| `haproxy.ratingPrompt.enabled` | `true` | Occasionally ask for a rating or a GitHub star after regular use. |
<!-- settings-table:end -->

**Per-workspace version** — open `.vscode/settings.json` and add:
```json
{
  "haproxy.version": "2.8"
}
```

This overrides the global setting for that workspace only, so different projects can validate against different HAProxy versions simultaneously.

---

## Commands

| Command | Description |
|---|---|
| `HAProxy: Select Version` | Change validation version via QuickPick |
| `HAProxy: Restart Language Server` | Restart if the server gets into a bad state |
| `HAProxy Config: Star on GitHub / Report an Issue` | Open the repository to star it, report an issue, or ask in Discussions |

---

## Why this extension / How it compares

HAProxy is one of the most widely deployed load balancers in the world. But editing its config has always been a text-editor experience — no hints, no validation, no documentation. You either memorize the manual or keep a browser tab open.

This extension brings the config editing experience up to the same level as editing code:

- **Catch errors before deployment** — not when HAProxy refuses to reload
- **Stay on the right version** — avoid deploying directives that don't exist in your production binary
- **Onboard faster** — new team members get inline docs without needing to read the full manual
- **Move faster** — snippets and completion eliminate the boilerplate

Other HAProxy extensions on the VS Code Marketplace, as of December 2026 (versions and dates from each Marketplace listing and repository):

| Extension | Latest release | What it provides | HAProxy versions |
|---|---|---|---|
| **HAProxy Config** (this extension, [`gmm.gmm-haproxy-vscode`](https://marketplace.visualstudio.com/items?itemName=gmm.gmm-haproxy-vscode)) | 0.13.0, 2026-12-13 | Highlighting, completion, hover, version-aware validation, quick fixes, formatting, rename and references, cross-file validation of split configs, routing lint, TLS lint against Mozilla profiles, certificate checks, Kubernetes Ingress controller annotations. Also on Open VSX; a [JetBrains sibling](https://plugins.jetbrains.com/plugin/35273-haproxy-language-support) reuses the same language server. | 2.4, 2.6, 2.8, 3.0, 3.1, 3.2, 3.3, 3.4, 3.5 |
| [HAProxy Language Support](https://marketplace.visualstudio.com/items?itemName=Exymat.haproxy-config) ([`Exymat/haproxy-vscode`](https://github.com/Exymat/haproxy-vscode)) | 0.23.2, 2026-12-11 — actively maintained | Highlighting, completion, hover from the HAProxy manual, schema-based diagnostics, log-format support, formatting, rename, go to definition and references across workspace files, outline and folding. Also on Open VSX. | 2.6, 2.8, 3.0, 3.2, 3.4, plus HAProxy Enterprise (HAPEE) editions of those LTS branches |
| [HAProxy](https://marketplace.visualstudio.com/items?itemName=bmarkovic.haproxy) ([`bmarkovic/vscode-haproxy-syntax`](https://github.com/bmarkovic/vscode-haproxy-syntax)) | 0.1.2, 2019-03-27 | Syntax highlighting and snippets for common blocks. The most-installed HAProxy extension; its repository points to [`haproxytech/vscode-haproxy-syntax`](https://github.com/haproxytech/vscode-haproxy-syntax), last changed in 2019. | Not version-specific |
| [HAProxy Syntax](https://marketplace.visualstudio.com/items?itemName=lischetzke.haproxy-syntax) ([`lischetzke/vscode-haproxy`](https://github.com/lischetzke/vscode-haproxy)) | 0.1.0, 2026-10-15 | Syntax highlighting only: a pure TextMate grammar with no runtime code. | Not version-specific |

If you run HAProxy Enterprise or want log-format completion, HAProxy Language Support covers that. If you only want colors, a grammar-only extension is the lightest choice. This extension focuses on validating against the exact community version you run, including the non-LTS 3.1, 3.3 and 3.5 branches, and on TLS and certificate checks.

---

## Requirements

- VS Code `1.110.0` or newer
- Node.js is **not** required on the target machine — the language server is bundled

The JetBrains sibling supports IDE builds declared in its Marketplace listing
and requires Node.js because it launches this repository's language server.

---

## FAQ and troubleshooting

**Why did my `.conf` file not switch to HAProxy?** The extension avoids taking
over nginx, Samba, and other formats. Use the `files.associations` example in
[Installation](#installation) when a file has a non-standard name and no
recognizable HAProxy section header.

**Why are there no diagnostics?** Check `haproxy.validate.enable`, confirm the
status bar says `HAProxy: <version>`, and run **HAProxy: Restart Language
Server**. Set `haproxy.trace.server` to `messages` only while collecting a
sanitized bug report.

**Why is a certificate or map file reported missing?** Paths are resolved next
to the config and inside the workspace. Files that exist only on a load
balancer are intentionally not read. Turn off the relevant diagnostic, or use
`haproxy.certificates.allowOutsideWorkspace` only when you trust the local path.

**Which HAProxy version should I select?** Match the binary that loads the
configuration. The default is HAProxy 3.2 LTS; the support table above explains
older and newer choices.

For anything else, read [Support](SUPPORT.md) or ask in [GitHub
Discussions](https://github.com/JuanTorchia/gmm-haproxy-vscode/discussions/categories/q-a).

---

## Contributing

Issues and pull requests are welcome at [github.com/JuanTorchia/gmm-haproxy-vscode](https://github.com/JuanTorchia/gmm-haproxy-vscode).

The most useful contributions are small and specific: missing directive metadata, sanitized real-world fixtures, version-specific validation tests, snippet improvements, and documentation that helps operators trust the extension.

Useful starting points:

- [Roadmap](ROADMAP.md) — what is planned for v1.0 and later
- [Discussions](https://github.com/JuanTorchia/gmm-haproxy-vscode/discussions) — share HAProxy editing pain points and help shape future milestones
- [v0.3.0 milestone](https://github.com/JuanTorchia/gmm-haproxy-vscode/milestone/1) — current candidate work
- [Good first issues](GOOD_FIRST_ISSUES.md) — small, useful starter tasks
- [Contributing guide](CONTRIBUTING.md) — setup, tests, project layout, PR expectations
- [Support](SUPPORT.md) — where to report bugs, request features, or ask questions
- [Security policy](SECURITY.md) — how to report vulnerabilities privately

**To run locally:**
```bash
git clone https://github.com/JuanTorchia/gmm-haproxy-vscode
cd gmm-haproxy-vscode
npm ci
npm ci --legacy-peer-deps --prefix client
npm ci --legacy-peer-deps --prefix server
npm run compile
```

Then press `F5` in VS Code to open an Extension Development Host with the extension loaded.

**Before submitting a PR:**
- `npm run lint` must pass
- `npm run compile` must pass
- `npm run test:unit` must pass for most changes
- `npm test` must pass before larger runtime or integration changes

If you use the Marketplace extension and notice missing HAProxy behavior, open an issue with a sanitized config snippet. Those reports directly improve completion, hover docs, and validation accuracy.

**Rate / report issues** — if the extension helps you, leave a review on the [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=gmm.gmm-haproxy-vscode&ssr=false#review-details) or [Open VSX](https://open-vsx.org/extension/gmm/gmm-haproxy-vscode/reviews); bugs and gaps go to [GitHub issues](https://github.com/JuanTorchia/gmm-haproxy-vscode/issues).

---

## Changelog

See [CHANGELOG.md](CHANGELOG.md).

---

## License

[MIT](LICENSE) © Juan Torchia
