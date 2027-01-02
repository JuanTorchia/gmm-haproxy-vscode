# Changelog

All notable changes to HAProxy Config extension will be documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Versioning follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
Release notes for GitHub and VS Code Marketplace must be derived from this file.
See [docs/release.md](docs/release.md) for changelog and release-note rules.

## [Unreleased]

### Added
- Names HAProxy refuses to load are reported, with a link to the first definition:
  - A `frontend`, `backend`, `listen` or `defaults` section that shares its name with another kind of section, such as `frontend app` and `backend app`: a warning for HAProxy 3.1 and 3.2, an error from 3.3 on, nothing before.
  - Two sections of the same kind with the same name, and a `listen` that repeats the name of a `frontend` or `backend`: an error. A `listen` after a `backend` is only an error from 3.1 on.
  - `from <name>` when two `defaults` sections have that name, and, from 3.1 on, a `defaults` that replaces one already used through `from`.
  - Two servers with the same name in one section, including the names `server-template` generates. With an explicit `id` on one of them, it is a warning in 3.1 and 3.2 and an error from 3.3 on.
- Conditions that use an ACL the section does not declare are an error, such as `use_backend api if is_api` without `acl is_api`. The message says when the ACL is declared further down, differs only in case, or is an `and`, which HAProxy does not have. Predefined ACLs such as `TRUE` and `METH_GET` are accepted.
- Lines inside `.if` blocks, names set by a variable and templates with branches are left out of these checks, because the loaded config may differ.
- Syntax from older releases that keeps HAProxy from starting is an error, from the version that refuses it:
  - An address in the section header, such as `listen stats *:1936`. The message gives the `bind` line to write. HAProxy 2.4 still accepts it when the section is empty.
  - Headers after the HTTP version in `option httpchk`, such as `HTTP/1.1\r\nHost:\ app`, from 2.8 on. Use `http-check send` instead.
  - A server port followed by a path or other text, such as `app1:8443/auth`, from 3.0 on. A port range, `http` or `https` as the port, and `http://app1` are errors in every version.
  - Placeholders such as `IP_ADDRESS:PORT` or `app1:{{ port }}` are not reported.
- Options HAProxy does not accept on `bind`, `server`, `server-template` and `default-server` lines are an error:
  - Typos such as `chek`, `sslx` or `verfy`, with the closest option as a suggestion.
  - `bind … process`, which HAProxy removed in 2.7, and options newer than the selected version, such as `http-hardening` before 3.5.
  - Placeholders, lines inside `.if` blocks, templates with branches, and words after a variable that may be empty are not reported.
- References to names nothing defines, which keep HAProxy from starting, are a warning:
  - `resolvers` on a server, `stick-table … peers`, `email-alert mailers`, `http_auth()` and `http_auth_group()`, and `errorfiles`, also in `http-request return` and `deny`.
  - Stick tables in `track-sc0 … table`, `stick on … table`, `table_*()`, `in_table()`, `sc_*()` and `src_*()`. The message says when the proxy exists but has no `stick-table`.
  - `track <backend>/<server>`. It is an error when the backend is in the same file.
  - The name is looked up in the other configs of the workspace folder, `*.conf` files and templates next to the config included. Nothing is reported for names set by a variable, lines inside `.if` blocks, disabled proxies, files with neither `global` nor `defaults`, or when a nearby config cannot be read.

### Fixed
- A time value with text after the unit, such as `timeout http-request 5sec`, is a warning instead of an error. HAProxy reads it as `5s` and loads the config.
- Completion no longer offers `no-verifyhost` on server lines. The manual describes it, but no supported version accepts it.
- Rename and go to definition find the stick table in `sc1_clr_gpc(0,<table>)`, where the first argument is an index.
- The `backend` snippet no longer writes `HTTP/1.1\r\nHost:` in `option httpchk`, which HAProxy refuses since 2.8. It sets the `Host` header with `http-check send`. The production example is fixed too.
- A line that ends in `\` is an error. HAProxy does not continue lines, so `bind :443 ssl \` followed by `crt site.pem` does not load, but the extension joined both lines and reported nothing. When the backslash is part of a value HAProxy accepts, such as `set-header X a\`, it is a warning.
- The TLS protocol quick fixes no longer leave a config HAProxy refuses to start ("all SSL/TLS versions are disabled") when a lower `ssl-max-ver` applies to the line, the global defaults or a `default-server`, nor turn TLS 1.3 back on where `no-tlsv13` disabled it. The fix is left out and the message names the option to change first.
- The quick fix for `option forceclose` appears with the default HAProxy version. It was only offered when validating against 2.4, because later versions report the directive as removed instead of deprecated. `redispatch` and `redisp` have a quick fix too, and `no option forceclose` keeps its `no`.
- `tune.vars.check-max-size` in `global` is no longer reported as an unknown directive. HAProxy has accepted it since 2.2, but its manual does not mention it.

## [0.15.8] - 2026-12-28

### Added
- Rename (`F2`) works on frontends and on servers created by `server-template`.
- Rename edits the other `*.cfg` files of the workspace folder that refer to the name, for configs loaded with `haproxy -f conf.d/`. Files that define the same name themselves are treated as separate configs and left alone.

### Changed
- Rename is refused, with the reason, when the new name is invalid or already taken, when a reference could belong to two configs, or when nothing defines the name (a predefined ACL such as `TRUE`).
- A frontend directive in a `backend`, or a backend directive in a `frontend`, is a warning instead of an error when HAProxy ignores it and loads the config. Examples: `option httplog`, `timeout client`, `bind` or `use_backend` in a backend, and `balance` or `timeout server` in a frontend. Directives HAProxy refuses are still errors: `server` in a frontend, `bind` in `defaults` and, from HAProxy 3.2 on, on/off options such as `option dontlognull` in a backend.
- `tcp-request content capture` in a backend is now an error, because HAProxy does not load it.

### Fixed
- Rename no longer leaves behind references that stop HAProxy from loading the config. It now updates:
  - stick tables: `track-sc0 ... table`, `sc_http_req_rate(0,<table>)`, `stick on ... table`, `write-to` and `<peers>/<table>`
  - backends and servers: `track <backend>/<server>`, sample fetches such as `nbsrv(<backend>)`, and the `use-backend` line of SPOE agents
  - other sections: `http_auth(<userlist>)`, `do-resolve(...,<resolvers>)`, `default-server ... resolvers` and `filter cache`
- Rename, Go to Definition, Find References and highlights are case-sensitive, as HAProxy is. Renaming `api` no longer renames `API` too.
- Words inside an anonymous ACL, such as `is_api` in `{ path_beg is_api }`, are no longer taken for ACL names.
- `no log` no longer reports "'log' requires an address or 'global'". A `log` line without a target is still an error.
- `unique-id-header` in a backend is no longer reported, because HAProxy accepts it.

## [0.15.5] — 2026-12-21

### Fixed
- The extension no longer turns off in Restricted Mode. VS Code disabled it entirely in an untrusted workspace because it did not declare Workspace Trust support, so a repository opened without trusting it lost syntax highlighting, diagnostics, hovers and completion. The extension runs no programs and opens no connections, so it now declares full support for untrusted workspaces and works the same there.

### Tests
- The manifest declares Workspace Trust support, and a test fails if the extension or its language server starts running programs or opening connections, so that support is reviewed again.

## [0.15.4] — 2026-12-20

### Fixed
- The language server no longer stops when a config references an ACL or map file below a directory the user cannot read (`acl blocked src -f /etc/haproxy/private/blocked.lst`), or when the workspace holds configs it can list but not open (a workspace rooted at `/` or `/etc`). Such files are treated as not found, and diagnostics keep coming for every open file.

## [0.15.3] — 2026-12-20

### Fixed
- Keywords HAProxy refuses to load are now errors that name the release that removed them and what to use instead, on every version from that release on: `option forceclose`, `option http-tunnel`, `option http_proxy`, `nbproc` and `tune.chksize` (2.5), `bind-process` (2.7), `monitor-net` (2.3), the proxy-level `grace` (2.5) and the rest of HAProxy's own removed-keyword list (`block`, `redispatch`, `reqallow`, `rspdeny`, `appsession`, …). They used to be only "deprecated" warnings or a bare "Unknown directive".
- The `loggers` section of HAProxy 3.5 is recognized instead of reporting "Unknown directive".
- `track-sc3` and higher are accepted when `tune.stick-counters` allocates them; a counter above that limit is an error that names the setting to raise.
- `http-after-response del-acl` is accepted from HAProxy 2.8, where HAProxy accepts it.
- An HTTP-only `option` such as `option httpclose` in a TCP section is a warning instead of an error: HAProxy ignores it and loads the config.

## [0.15.2] — 2026-12-19

### Fixed
- Unit-less timeouts of 100 or more (such as `timeout client 50000` in Debian's default `haproxy.cfg` and the upstream examples) are valid millisecond values and no longer get a warning that suggested `50000s`, about 14 hours. Values below 100, such as `timeout connect 5`, still warn and now offer both `5s` and `5ms`.
- `option httpclose`, `errorloc`, `tune.ssl.default-dh-param` and the `npn` server option are no longer reported as deprecated: the HAProxy manuals document them as current. The `option forceclose` quick fix now replaces it with `option httpclose`, its documented successor, instead of `option http-server-close`.
- `option accept-invalid-http-request` / `-response` are reported as deprecated since HAProxy 3.1 in favour of `option accept-unsafe-violations-in-http-request` / `-response`, instead of "no longer documented". `compression direction` is reported as deprecated from HAProxy 3.4, as the manual marks it.
- `# region` / `# endregion` comment pairs fold, nested pairs included.

## [0.15.1] — 2026-12-18

### Fixed
- A proxy now takes its mode from the `defaults` section it actually inherits: the last one above it (named or not) or the one named with `from`, following `defaults child from base` chains. A config with an HTTP `defaults` and frontend followed by a TCP `defaults` and frontend no longer reports a false "requires HTTP mode" error, and completion, hover "Current mode" and the HSTS check use the same mode.

## [0.15.0] — 2026-12-17

### Added
- Warning when a named `defaults` section is used both through `from` and implicitly in the same file, as HAProxy 2.6+ reports at startup.

### Fixed
- A named `defaults` section that a following `frontend`, `backend` or `listen` inherits implicitly is no longer reported as never referenced, including across split configs.
- `trace` inside a `traces` section (HAProxy 3.1+) is no longer marked as deprecated in diagnostics, hover and completion. Keywords that a special section shares with `global` or a proxy now use that section's own definition.

## [0.14.2] — 2026-12-16

### Fixed
- Prefixed and mixed-quote dynamic backend and server names (such as `use_backend be_%[req.hdr(host),lower]`, `use_backend be_"${APP_ENV}"`, `default_backend be_"${APP_ENV}"`, and `use-server srv_%[var(txn.slot)]`) no longer trigger false undefined-reference diagnostics or offer invalid symbol renames.
- Dynamic `table` and cross-backend `track` targets (such as `table st_"${APP_ENV}"` and `track app_"${APP_ENV}"/s1`) are treated as dynamic backend references so defined backends are not falsely flagged as never referenced.

## [0.14.1] — 2026-12-14

### Fixed
- Escaped hashes and literal backslashes in `log-format` no longer hide the next backend from Outline and Go to Definition. Adjacent quoted and unquoted fragments now form a single argument with its original source range.
- Format Document preserves escaped trailing spaces and tabs. Quoted or escaped hashes in values no longer start lint suppression comments.

## [0.14.0] — 2026-12-13

### Added
- `HAProxy Config: Star on GitHub / Report an Issue` command: a quick pick that opens the repository, the issue chooser or GitHub Discussions.
- The occasional rating prompt offers `Star on GitHub` next to `Rate`, `Later` and `Don't ask again`, with the same timing (at most twice, never in the first session, only after several days of use).
- README: a GitHub stars badge and install links on the first screen, and a dated comparison with the other HAProxy extensions on the VS Code Marketplace.

### Changed
- The rating prompt now also appears in VS Code-based editors other than Microsoft VS Code (VSCodium, Cursor, Windsurf, …); there `Rate` opens the Open VSX reviews instead of the VS Code Marketplace. `haproxy.ratingPrompt.enabled` still turns it off.

## [0.13.0] — 2026-12-13

### Added
- Configs split across files (`haproxy -f /etc/haproxy/conf.d/`) are validated together: `from`, `use_backend`/`default_backend` and cache references resolve against the other `*.cfg` files of the workspace folder, with size and file-count limits. Unsaved edits in open files are taken into account.

### Fixed
- A `conf.d` layout (`00-global.cfg` with `defaults web`, `10-frontend.cfg`, `20-backends.cfg`) no longer shows false "no defaults section named 'web'" and "no backend … named 'api'" warnings, nor "never referenced" information.
- Backends are no longer reported as never referenced when they are used by `table` (`track-sc0 … table st`, `stick on … table`), `server … track app/srv`, or sample fetches and converters such as `sc_http_req_rate(0,st)`, `table_*()`, `src_*()`, `nbsrv()`, `be_conn()`, `queue()`, `connslots()` and `srv_is_up()`, `stats scope`, `log backend@…` and reverse HTTP `bind rhttp@…`.
- No backend is reported as never referenced when `use_backend` is dynamic (`%[…]`), since any backend may be selected.
- SPOE agent backends are recognized from the `use-backend` line of the agent config referenced by `filter spoe … config`, whatever their name, instead of by a name containing "spoe".

## [0.12.0] — 2026-12-10

### Added
- HAProxy 3.5 (released 2026-12-02) is a selectable `haproxy.version`.
- Every keyword documented by the HAProxy 2.4–3.5 configuration manuals is now known, with the version that introduced it: the native `acme` section and `acme.scheduler`, `ssl-f-use`, `cpu-policy`, `cpu-set`, `dns-accept-family`, `http-request`/`http-response pause` (3.2), the `healthcheck` section, `tune.bufsize.large`/`.small`, `option use-small-buffers` and the `*-headers-bin` actions (3.4), the `http-hardening` section, `decompression`, `filter-config`/`-enable`/`-disable` and `do-ocsp-request` (3.5). Keywords the hand-written catalog lacked get completion and hover from the manual, including server options such as `idle-ping`, `check-reuse-pool`, `strict-maxconn` and `healthcheck`.
- The `crt-store`, `traces`, `fcgi-app`, `healthcheck` and `http-hardening` sections are recognized, highlighted and shown in the Outline.
- The keyword index is generated from `doc/configuration.txt` of every supported branch (`npm run catalog:generate`). A unit test fails when a hand-written entry contradicts the manual, and a weekly `catalog-drift` workflow fails when upstream documents keywords the index lacks.
- The real-world corpus now also runs the 460 configurations embedded in the HAProxy 3.5.0 reg-tests against 3.5, with zero errors.
- A new `acme-haproxy-3.2.cfg` example shows native ACME validated against the default version.

### Changed
- Removed in 3.5 and reported as errors with a migration hint: `dispatch`, `transparent`, `option transparent`, `master-worker` and the `tune.quic.*` settings renamed in 3.3. `no-quic` is reported as removed in 3.3.
- Rule actions are now version-gated: `http-request pause` on HAProxy 3.1 is reported with the version that added it.
- Corrected the version tags of about 40 keywords against the manuals (for example `ssl-security-level` is 3.0, `ssl-provider` 2.6, `hash-preserve-affinity` 3.2).

### Fixed
- Valid HAProxy 3.2+ configurations no longer show false "Unknown directive" errors for ACME, `ssl-f-use`, `cpu-policy`, `tune.bufsize.large`, `healthcheck` or `http-request pause`.
- `no option …`/`default option …`, three-word keywords such as `capture request header`, and `http-check set-var(…)` are no longer reported as unknown.
- HTTP health checks (`option httpchk`, `http-check …`), `retry-on`, `unique-id-format` and `option prefer-last-server` are no longer rejected in TCP mode, which HAProxy accepts. HTTP rules after `tcp-request content switch-mode http` and HTTP settings in a TCP `defaults` section are no longer reported either.

## [0.11.2] — 2026-12-09

### Added
- Added four realistic, commented examples for production editing, actionable diagnostics, TLS lint, and certificate checks. VS Code integration tests open every example and assert the documented findings.
- Added a Code of Conduct and a direct GitHub Discussions route for support questions.

### Changed
- Installation documentation now links every distribution channel and the settings reference is generated from `package.json`, with a CI freshness check.

## [0.11.1] — 2026-12-09

### Changed
- CI now runs a pinned 126-file real-world corpus from HAProxy 3.4, the official HAProxy container images and HAProxy Kubernetes Ingress manifests. It also exercises a derived configuration above 5,000 lines and tests the bundled language server in both the minimum supported VS Code 1.110.0 and the latest stable release.
- Links to the retired Mozilla SSL Configuration Generator now point to the TLSRef Configurator; the pinned Mozilla guideline 6.0 JSON remains the lint data source.

### Fixed
- Removed false unknown-directive errors for common HAProxy configuration including `default-path`, `zero-warning`, `strict-limits`, `external-check`, `option socket-stats`, `stats show-modules`, `hash-preserve-affinity`, WURFL settings, TLS key logging, ring `size` and Lua boolean conversion. Configuration preprocessor statements, Lua actions and `log-profile` sections are now accepted, and a bare `balance` remains valid as HAProxy permits.
- Certificate diagnostics and hovers no longer stop working on VS Code 1.110.0 when its Node 22 runtime returns invalid `X509Certificate` date objects. Extension integration tests now load Mocha correctly on both the minimum and latest VS Code runtimes.

### Security
- Updated the language-server stack and development tooling to the reviewed versions from Dependabot PRs #173 and #174. Root, client and server audits report no vulnerabilities.

## [0.11.0] — 2026-12-07

### Added
- Kubernetes YAML and Helm support for the official HAProxy Kubernetes Ingress Controller. Recognized `Ingress` resources with class `haproxy`, controller ConfigMaps and Helm ingress blocks now get completion, hover and diagnostics from a versioned controller 3.4 catalog generated reproducibly from the official `haproxytech/kubernetes-ingress` documentation. Unknown, misspelled, invalid, deprecated and removed keys are reported, while `backend-config-snippet` and `frontend-config-snippet` values are validated with the HAProxy parser. Unrelated YAML remains untouched.

## [0.10.0] — 2026-12-03

### Added
- HAProxy Enterprise Update module (`hapee-lb-update.so`): every keyword of the `update` line in a `dynamic-update` section (`id`, `url`, `delay`, `xdelay`, `timeout`, `retries`, `modified`, `xmodified`, `checksum`, `source`, `log`, `dontlog-normal`, `map`, `purge`, `tls-ticket-keys` and the TLS parameters such as `ssl verify none`) now has completion and hover docs. Validation reports a missing `id` or `url` and a keyword without its value (error), and an undocumented keyword or conflicting keywords such as `delay` with `xdelay` (warning) (#159).

### Changed
- README links to GMM Hub carry campaign tags, and the README points to how to work with GMM (#158).

## [0.9.0] — 2026-12-03

### Added
- TLS lint against the Mozilla Server Side TLS guidelines (guideline 6.0, pinned and generated by `npm run tls:generate`). Checks `ssl-default-*` settings and `bind`/`server` lines with `ssl` for insecure protocols and weak ciphers (warning), protocols, ciphers and ciphersuites outside the selected profile, missing or short HSTS, missing `prefer-client-ciphers` and session tickets without `no-tls-tickets` (information), and DH parameters below 2048 bits (warning). Choose the `intermediate` (default) or `modern` profile with `haproxy.tls.profile`; turn the lint off with `haproxy.tls.lint.enable` or single rules with `haproxy.tls.lint.disabledRules`. Quick fixes set the profile's minimum version, add the missing options and raise the HSTS `max-age`. Rule IDs and settings match the NGINX Config extension (#169).
- Certificate insights for `crt`, `crt-list` and `ca-file`: hover with subject, SANs, issuer, validity, days left, chain and whether the private key matches (never the key itself); Go to Definition opens the file; an **Open in CertView** CodeLens when CertView is installed (`haproxy.certView.codeLens`). Diagnostics: expired or expiring certificates (`haproxy.certificates.expiryWarningDays`, default 30), a private key that does not match (error), an encrypted key that cannot be checked, `crt-list` SNI filters outside the SANs, and chains out of order or without the intermediate. Only files inside the workspace are read unless `haproxy.certificates.allowOutsideWorkspace` is on; `haproxy.certificates.diagnostics` turns the diagnostics off. Rule IDs and settings match the NGINX Config extension (#170).
- `# gmm-lint-disable-line [rule-ids]` and `# gmm-lint-disable-next-line [rule-ids]` comments silence diagnostics on one line; without IDs they silence every diagnostic on it (#169).

## [0.8.0] — 2026-12-02

### Added
- HAProxy Enterprise `dynamic-update` section support, including the `update` directive, syntax highlighting, completion, formatting and outline symbols. Thanks to @pentekl for the contribution (#162).
- Routing logic lint. New diagnostics for configs HAProxy loads but that do not route the way they read: a rule written after one HAProxy evaluates later, such as `http-request` below `redirect` or `use_backend` (warning); a `use_backend` that can never match because an earlier `use_backend` has no condition, and the `default_backend` it leaves unused; frontends, backends and listen sections without client/connect/server timeouts, counting what they inherit from `defaults` (warning); and `acl -f` / `map()` files that are not found next to the config or in the workspace (information). Each check can be turned off with its own `haproxy.validate.*` setting (#167).

### Changed
- The unused-ACL hint is now limited to frontend, backend and listen sections, recognises ACL names with `:` and usage through the `acl()` fetch, is shown faded, and can be turned off with `haproxy.validate.unusedAcls` (#167).

### Security
- Updated the bundled LSP client to vscode-languageclient 12.0.0, which runs on minimatch 11, and pinned minimatch to 11.0.10 across root and client. This resolves GHSA-g3hv-75wg-m249, GHSA-cf2h-pxjq-68xw, GHSA-c859-jr93-m5j4, GHSA-hqmv-qgp3-jx75 and GHSA-3924-r96c-gp9w, and retires the temporary minimatch 10.2.6 source backport (#149).
- Updated development-only glob to 14.0.6 (GHSA-qxr8-q827-836c) and cross-spawn to 7.1.2 (GHSA-ghv9-86vm-4v8m) (#166).

## [0.7.2] — 2026-11-02

### Security
- Updated development-only qs, serialize-javascript and glob to patched releases. Glob uses its own minimatch 11 matcher; legacy tooling and the LSP client retain the verified API-compatible backport. Unpatched deepmerge remains limited to trusted Jest configuration (#150).
- Backported the upstream minimatch preprocessing limits for GHSA-g3hv-75wg-m249 while retaining the `makeRe()` API used by the LSP client. Installation and packaging verify source hashes; raw dependency audits still report the unrecognized backport (#149).
- Updated the publishing toolchain's Azure Identity dependency to 4.14.1 and MSAL Node to 7.1.2, resolving GHSA-xcx6-jx8p-x3h5 in development dependencies. The Marketplace authentication check now verifies the locked local publisher instead of downloading an unpinned version; extension runtime bundles are unaffected (#145).

## [0.7.1] — 2026-10-23

### Changed
- The README and Marketplace page link the JetBrains version of this extension, [HAProxy Language Support](https://plugins.jetbrains.com/plugin/35273-haproxy-language-support), which runs the same language server (#137).
- The extension page shows a Sponsor link to GitHub Sponsors, and the README links the Open VSX review page alongside the VS Code Marketplace one (#140).

## [0.7.0] — 2026-10-18

### Added
- Missing-argument validation: `bind`, `server`, `server-template`, `balance`, `use_backend`, `default_backend`, `use-server`, `acl`, `cookie`, `log`, `errorfile`, `mode`, `retries`, `maxconn`, `fullconn` and `stats uri` are reported as errors when a required argument is missing, naming what is missing (e.g. `'server' requires a name and an address; missing: an address`). Fixed-arity directives such as `mode` and `default_backend` also flag extra arguments. Lines that use environment variables are not checked, and other directives are never flagged (#79).

### Changed
- Removed directives such as `reqrep`, `rspadd` or `reqsetbe` are now reported as removed, with the HAProxy version that removed them and what to use instead — e.g. `'reqrep' was removed in HAProxy 2.1 and is not accepted by HAProxy 3.2. Use 'http-request replace-header', 'replace-path' or 'replace-uri' instead.`

### Fixed
- Unknown-directive errors no longer glue the first argument onto the directive name (`Unknown directive 'reqrep ^host:\'`); the two-word form is kept only for real combined names such as `option`.
- The `req*`/`rsp*` directive family is documented as removed in HAProxy 2.1, not 2.4.
- The language server cancels pending validations and releases its document state on shutdown, avoiding stray diagnostics after `HAProxy: Restart Language Server` (#75).

### Security
- The extension package shrank from 63 files / 4.7 MB to 10 files / 265 KB: no lockfiles, contributor docs, images, source maps or stale compiler output are shipped, and the pre-publish check now rejects any file outside an explicit allowlist or above file-count and size ceilings (#68, #69, #70).

## [0.6.1] — 2026-10-11

### Changed
- The README and Marketplace page now document renaming a backend with `F2`, Find All References with `Shift+F12`, occurrence highlighting, and the Outline view / Go to Symbol with `Ctrl+Shift+O`, with a rename demo and screenshots (#73).

### Security
- Updated the test tooling's `handlebars` to 4.7.10, resolving critical JavaScript-injection advisories in 4.7.9. `handlebars` is a development dependency of `ts-jest` and is not bundled in the extension.

## [0.6.0] — 2026-10-05

### Changed
- The extension no longer claims every `.cfg` and `.conf` file. It recognizes `haproxy.cfg`, `haproxy.conf`, `haproxy*.cfg` and files under `haproxy/` by name, and switches other `.cfg`/`.conf` files to HAProxy only when they contain an HAProxy section header. Documents without any HAProxy section no longer receive diagnostics. Use `files.associations` to force a file (#72).
- A language picked manually for a `.cfg`/`.conf` file is respected for the rest of the session, and the language server now starts only when an HAProxy file is opened.

## [0.5.0] — 2026-10-05

### Added
- After regular use (5 distinct days with an HAProxy config open, at least 14 days after first use), the extension may ask for a Marketplace rating in a non-modal notification. "Later" postpones it 30 days; "Rate" or "Don't ask again" stop it for good, and it is never shown more than twice. It only appears in Microsoft VS Code, makes no network calls, and can be turned off with `haproxy.ratingPrompt.enabled`.

## [0.4.0] — 2026-09-30

### Added
- Port numbers in `bind` and `server` addresses are now validated against the 1-65535 range. Port ranges (`bind :8080-8090`) and comma-separated address lists are each checked per address. Unix socket paths, `fd@`/`unix@`-style addresses, environment substitutions and bracket-less IPv6 literals are skipped rather than guessed at, and `server ... :0` is accepted because 0 means "inherit the incoming port" on a server line.
- Timeout values are now validated. A value written without a unit — `timeout connect 5`, which HAProxy reads as 5 milliseconds — is reported as a warning naming the real duration and the likely intent. A value HAProxy cannot parse at all, including a unit separated from its number by a space, is reported as an error. Covers the whole timeout family plus `stats timeout`, the `tune.*-timeout` settings and `tcp-request`/`tcp-response inspect-delay`.
- HAProxy 3.2, 3.3 and 3.4 are now selectable validation targets, with directive metadata for the global, server and special-section keywords they introduce.
- Selecting a HAProxy version that has reached end of life now reports a warning naming the EOL date and a supported upgrade target, so an unsupported validation target is visible while editing instead of at upgrade time.

### Changed
- The default validation version is now `3.2` (current recommended LTS), previously `3.1`.
- Version status descriptions in the `haproxy.version` setting and the README support table now distinguish LTS, critical-fixes-only, and end-of-life releases instead of labelling every version as supported.
- Marketplace metadata and README now advertise the shipped HAProxy 3.4 support, safe rename, references, highlights, Outline navigation, and quick fixes, with GMM Hub as the product homepage.

### Security
- Updated the bundled client dependency tree to `brace-expansion` 5.0.12, resolving the high-severity denial-of-service advisories affecting versions through 5.0.11. The same safe override is enforced in the root tooling tree.

## [0.3.0] — 2026-07-29

### Added
- Contributor and release documentation now require README and Marketplace demo GIFs/screenshots to stay current with editor-visible changes.
- Public roadmap discussions and a `v0.3.0` milestone now guide future work from user pain points to actionable issues.
- Focused undefined-backend diagnostic demo config and GIF source for README/Marketplace visual updates.
- Stick-table directive metadata coverage now includes documentation links for `stick on`, `stick match`, `stick store-request`, and `stick store-response`, plus focused validator coverage for stick-table usage.

### Changed
- Backend and `server` snippets now use production-ready health checks: HTTP/1.1 `option httpchk` with `Host` header, `default-server` check timings, and no misleading `weight 1` default.

### Security
- Resolved a high-severity denial-of-service advisory in the `brace-expansion` build dependency ([GHSA-mh99-v99m-4gvg](https://github.com/advisories/GHSA-mh99-v99m-4gvg)) across both the root and client dependency trees. Build tooling only; no code shipped in the extension was affected.
- The CI and publish security gates now audit the `client` and `server` manifests in addition to the root. `npm audit` only inspects the manifest it is pointed at, so a high-severity advisory previously reached `client/package-lock.json` without failing either gate.
- Fixed the package contents guard, which was reporting success without inspecting anything. It called `vsce ls` without `--no-dependencies`, so it received no usable file list and passed on zero files — meaning credentials, keys, source maps or test files bundled into the extension would not have been caught. It now inspects the full package file list.

## [0.2.1] — 2026-07-02

### Added
- Release and changelog policy documenting how GitHub Release notes and VS Code Marketplace notes must be derived from `CHANGELOG.md`.
- VS Code package contents guard that blocks publishing when local credentials, keys, source maps, tests, or generated junk would be bundled.
- Growth-oriented README and contributor guidance that explains the extension's value for DevOps/SRE users and points Marketplace users back to GitHub.

### Fixed
- Unit test script now targets unit suites explicitly after the Jest upgrade, keeping VS Code integration tests in the integration runner.

## [0.2.0] — 2026-06-30 ([@RevLaw](https://github.com/RevLaw))

### Added
- **Named defaults sections**: `defaults http` syntax supported — section name highlighted, `from <name>` clause highlighted as keyword + type; grammar, parser, and AST all updated
- **Go to Definition / Find References / Peek** for all named cross-references:
  - Backends / listen — `use_backend`, `default_backend`, section headers
  - ACLs — `acl <name>` definitions ↔ `if`/`unless` conditions (including negated `!name`), section-scoped
  - Servers — `server <name>` ↔ `use-server <name>`, section-scoped
  - Named defaults — `from <name>` ↔ `defaults <name>` section
  - Cache — `cache <name>` ↔ `http-request cache-use` / `http-response cache-store`
  - Userlist — `userlist <name>` ↔ `http_auth(<name>)` / `http_auth_group(<name>)`, precise sub-range
  - Resolvers — `resolvers <name>` ↔ `resolvers` param in `server` lines
  - Peers — `peers <name>` ↔ `stick-table … peers <name>`
- **Document highlights** for all symbol types above (definition in green, references in blue)
- **Rename symbol** (F2) for all symbol types — ACL negation `!name` renames name-only
- **Smart cross-reference completions**: `use_backend`, `default_backend`, `from`, `if`/`unless`, `use-server`, `cache-use`, `cache-store`, `resolvers`, `stick-table peers` all offer IntelliSense lists from the current file
- **Cross-reference validation**:
  - `from <name>` referencing undefined named defaults → Warning
  - `use-server <name>` with no matching server in section → Error
  - `http-request cache-use` / `http-response cache-store` with undefined cache → Warning
- **Unreferenced-symbol diagnostics**:
  - Backend never referenced by `use_backend`/`default_backend` → Information
  - Named defaults never referenced by `from` → Information
  - ACL defined but never used in `if`/`unless` → Information
  - SPOE backends (name contains `spoe`) are exempt
- **HAProxy Enterprise (HAPEE) module support**:
  - `module-path`, `module-load`, `waf-load` recognized as valid global directives
  - `module-path` directory existence validated → Warning if missing
  - `module-load` file existence validated against `module-path` → Warning if missing
  - `waf-load` file existence validated → Warning if missing

### Changed
- `DefinitionProvider` rewritten to delegate to shared `symbolResolver`
- `HaproxySection` AST now carries `nameToken` and `from` token with source ranges
- Mode inheritance now resolves correctly through named defaults `from` chains
- `symbolResolver` moved to `shared/` — eliminates cross-provider directory imports

## [0.1.2] — 2026-04-06

### Fixed
- README images not showing on Marketplace (private repo — switched to absolute
  raw.githubusercontent.com URLs from public assets repo)
- Fixed repository.url in package.json pointing to old `gmm/` organization

## [0.1.1] — 2026-04-06

### Fixed
- Document symbols (Outline panel) crashed with `TypeError: Cannot read properties of undefined (reading 'range')` — caused by using `Number.MAX_SAFE_INTEGER` as a character position, which exceeds the LSP `uinteger` max of `2147483647`
- `option forceclose` had no data entry — deprecation warning was never generated, making the quick fix silently unavailable
- Added smoke test: every entry in `SAFE_REPLACEMENTS` is now verified to produce a real deprecation warning at test time

### Changed
- README updated with real screenshots for all features
- Settings panel screenshot added to Configuration section
- CI badge URL corrected to `JuanTorchia/gmm-haproxy-vscode`

## [0.1.0] — 2026-04-05

### Added
- Initial release
- HAProxy config parser: fault-tolerant AST with source ranges for every token
- Syntax highlighting via TextMate grammar (section headers, directives, ACLs, IPs, timeouts, strings)
- Context-aware autocompletion filtered by section type and `mode http`/`mode tcp`
- Hover documentation: signature, description, valid sections, version badge, docs link
- Live validation with version-aware diagnostics:
  - Unknown directives (Error)
  - Directive used in wrong section (Error)
  - HTTP-only directive in `mode tcp` section (Error), and vice versa
  - Deprecated directives with migration hints (Warning)
  - Directives not available in the selected version (Error)
  - Invalid `http-request`, `http-response`, `http-after-response`, `tcp-request`, `tcp-response` action sub-keywords (Error)
  - `use_backend` / `default_backend` referencing an undefined backend (Warning)
- Document formatting: 4-space indentation normalization
- Snippets for all common HAProxy blocks (`global`, `defaults`, `frontend`, `backend`, `listen`, `server`, `acl`, `httpchk`, `use_backend`)
- Multi-version support: 2.4 LTS, 2.6 LTS, 2.8 LTS, 3.0, 3.1
- Status bar version indicator with QuickPick selector
- `HAProxy: Select Version` and `HAProxy: Restart Language Server` commands
- Server/default-server parameter completions
- GitHub Actions CI workflow (lint, type-check, unit tests, integration tests, packaging)
- Marketplace publish workflow triggered on `v*.*.*` tags
