# Release and Changelog Policy

This project publishes to three public surfaces:

- GitHub Releases, for maintainers and contributors.
- VS Code Marketplace, for extension users.
- Open VSX, for VSCodium, Gitpod, Eclipse Theia, and compatible clients.

All surfaces must be consistent with `CHANGELOG.md`.

## Changelog Rules

`CHANGELOG.md` follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Every user-visible change must be added under `## [Unreleased]` in the same pull request that introduces it.

Use these sections only:

- `Added` — new user-facing features, commands, language support, snippets, diagnostics, or provider capabilities.
- `Changed` — changed behavior, defaults, UX, validation semantics, or supported workflows.
- `Deprecated` — supported behavior that will be removed later.
- `Removed` — removed behavior, settings, commands, snippets, or version support.
- `Fixed` — bug fixes and corrected behavior.
- `Security` — security fixes, hardening, dependency vulnerability fixes, or packaging safeguards.

Do not include:

- Internal refactors with no user or maintainer impact.
- Dependency bumps unless they fix security issues or affect runtime behavior.
- Vague entries such as "misc fixes", "cleanup", or "updates".

Good entries are specific and explain the user impact:

```markdown
### Fixed
- Prevent `use_backend` references from warning when the target is a `listen` section.
```

Bad entries hide the impact:

```markdown
### Fixed
- Fix validation.
```

## Version Rules

Use semantic versioning:

- `MAJOR` for breaking changes or dropping supported VS Code / HAProxy versions.
- `MINOR` for new features, new provider capabilities, new directive coverage, or new validation rules.
- `PATCH` for bug fixes, documentation fixes, packaging fixes, and security patches that do not change public behavior incompatibly.

Before creating a release tag:

1. Move relevant `Unreleased` entries into `## [X.Y.Z] — YYYY-MM-DD`.
2. Ensure `package.json.version` is exactly `X.Y.Z`.
3. Ensure the tag is exactly `vX.Y.Z`.
4. Ensure `CHANGELOG.md` has no placeholder entries.
5. When `KNOWN_VERSIONS` changes, update the `haproxy.version` enum and descriptions, the README support table, and the Marketplace-facing `package.json` description in the same release.

## GitHub Release Notes

GitHub release notes should be concise and contributor-oriented.

Required structure:

```markdown
## Highlights

- One to three bullets describing the most important user-visible changes.

## Changes

- Summarized from CHANGELOG.md.

## Validation

- CI workflow link or short list of release checks.
```

GitHub release notes may mention contributors, internal maintenance, and security hardening when relevant.

## VS Code Marketplace Release Notes

Marketplace release notes should be user-oriented and written in English.

Rules:

- Lead with practical editor impact.
- Avoid internal implementation detail unless it helps users understand behavior.
- Mention required user action, if any.
- Mention HAProxy version support changes explicitly.
- Keep the text short enough to scan in under one minute.

Recommended structure:

```markdown
### HAProxy Config X.Y.Z

- Added ...
- Fixed ...
- Improved ...
```

## Release Gate

Do not publish unless all checks pass:

- `npm run lint`
- `npm run compile`
- `npm run test:unit`
- `npm audit --audit-level=high`
- `npm run build`
- `npx vsce package --no-dependencies`
- `npm run demo:gifs` when README or Marketplace demo visuals changed.
- Package inspection confirms no secrets, local-only files, source maps, test files, or generated junk are bundled.

Publishing must happen from GitHub Actions, not from a local machine.

The Marketplace publisher must have a trusted publishing policy for this repository and `.github/workflows/publish.yml`. The workflow requests a short-lived OIDC token and must not fall back to `VSCE_PAT`.

## Pre-Release Channel

Pre-releases use the official channel marker carried inside the VSIX. They do
not use SemVer suffixes: VS Code Marketplace accepts only
`major.minor.patch`, and a version number cannot be reused between stable and
pre-release. `vsce package --pre-release` plus
`vsce publish --pre-release` serves Marketplace; Open VSX uses the equivalent
`ovsx publish --pre-release` support. Both CLIs are pinned in the workflows.

The stable path remains tag-only. A `vX.Y.Z` push still runs the same stable
commands in `.github/workflows/publish.yml` and
`.github/workflows/publish-openvsx.yml`; manual Marketplace runs can only be
pre-release, and manual Open VSX runs require choosing `pre-release` rather
than the default `stable-backfill`.

Before the first beta for a change:

1. Merge the user-visible change and its changelog entry to `main` with a fresh
   `package.json` version. Do not create a tag.
2. Pick a version higher than the latest stable in both registries. It must be
   unused, plain `major.minor.patch`; never use `-beta`, `-rc`, or build metadata.
3. Run both workflows from `main`, substituting the same version in every field:

   ```bash
   gh workflow run publish.yml --ref main \
     -f version=X.Y.Z \
     -f 'confirmation=publish X.Y.Z as pre-release'
   gh workflow run publish-openvsx.yml --ref main \
     -f channel=pre-release \
     -f version=X.Y.Z \
     -f 'confirmation=publish X.Y.Z as pre-release'
   ```

4. Verify both runs and the version pages. A partial failure is safe to rerun:
   the guard accepts an existing version only when it is already on the
   requested channel, and both publishers skip that same-channel duplicate.

The guard fails before credentials are requested when the workflow is not on
`main`, the version differs from `package.json`, the confirmation is not exact,
the version already exists on the other channel, or a new beta is not newer
than stable. Marketplace reuses the existing `marketplace` environment and
Azure OIDC variables. Open VSX reuses its trusted-publisher OIDC identity; no
long-lived Open VSX token is stored.

Do not publish an unchanged build merely to create the channel. For the current
stable `0.15.5`, the exact next trigger is the first merged improvement with a
fresh version above `0.15.5`, followed by the two commands above. A later
stable release must use another unused version; opted-in users follow VS Code's
normal highest-version update behavior.

Primary references:

- [VS Code: Pre-release extensions](https://code.visualstudio.com/api/working-with-extensions/publishing-extension#pre-release-extensions)
- [Open VSX CLI: publish and trusted publishing](https://github.com/eclipse-openvsx/openvsx/blob/main/cli/README.md#publish-extensions)
- [Open VSX CLI `--pre-release` implementation](https://github.com/eclipse-openvsx/openvsx/blob/main/cli/src/publish.ts)

## Demo Visuals

README and Marketplace demos must match the released behavior.

Before release:

1. Review README feature sections against the current extension behavior.
2. If completion, validation, hover, or other captured editor behavior changed, update the PNG source frames in `docs/images/`.
3. Run `npm run demo:gifs` to regenerate animated demos.
4. Commit both source frame updates and generated GIFs.

Do not publish a release with stale demos for user-visible editor behavior.

## Packaging Safety

Before publishing, inspect package contents with:

```bash
npx vsce ls --tree
```

The package must not include:

- `.env` or `.env.*`
- `serviceaccount.json`, `service-account.json`, or `serviceaccout.json`
- `*.pem`, `*.key`, `*.p12`, `*.pfx`, `*.crt`, `*.cer`
- `node_modules/`
- test files
- source maps
- local agent scratch files

If package contents are wrong, fix `.vscodeignore` before publishing.
