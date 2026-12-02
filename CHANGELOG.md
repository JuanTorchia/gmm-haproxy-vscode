# Changelog

All notable changes to HAProxy Config extension will be documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Versioning follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
Release notes for GitHub and VS Code Marketplace must be derived from this file.
See [docs/release.md](docs/release.md) for changelog and release-note rules.

## [Unreleased]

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
