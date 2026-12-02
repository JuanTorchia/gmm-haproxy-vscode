# Minimatch preprocessing backport (retired)

Releases 0.7.2 and earlier patched the locked minimatch 10.2.6 during `npm ci`
with `scripts/patch-minimatch.cjs`, a hash-verified backport of
[77a0f5c](https://github.com/isaacs/minimatch/commit/77a0f5c4b80bdc641c3c930a1d9edf5ad2db57f8)
for GHSA-g3hv-75wg-m249. It existed because minimatch 11 removes `makeRe()`,
which vscode-languageclient 10.x/11.x called in `fileOperations` and
`utils/globPattern`.

vscode-languageclient 12.0.0 depends on minimatch `^11.0.9` and no longer calls
`makeRe()`, so the backport and its install/build hooks were removed (#149).
Root and client now override every minimatch consumer to 11.0.10, which covers:

| Advisory | Affected | Fixed in |
|---|---|---|
| GHSA-g3hv-75wg-m249 — globparts amplification | 7.0.0 – 11.0.0 | 11.0.1 |
| GHSA-cf2h-pxjq-68xw — quadratic `mergeRows` compile time | 11.0.0 – 11.0.6 | 11.0.7 |
| GHSA-c859-jr93-m5j4 — `escape()` output mismatch | 7.4.0 – 11.0.7 | 11.0.8 |
| GHSA-hqmv-qgp3-jx75 — pattern cache memory growth | 11.0.3 – 11.0.7 | 11.0.8 |
| GHSA-3924-r96c-gp9w — cache-key weighting bypass | 11.0.6 – 11.0.9 | 11.0.10 |

The legacy tooling consumers (ESLint, typescript-eslint, Mocha, vsce,
test-exclude) declare `^10` but only use the `Minimatch` constructor, `match()`,
`set` and `negate`, which minimatch 11 keeps; the full lint, unit, integration
and packaging pipeline runs against the override. `test/client/minimatchSecurity.test.ts`
exercises the real LSP glob utility and the upstream amplification and compile-time
regressions in a killable subprocess.

When an upstream consumer starts requiring minimatch 12, revisit the override
instead of re-introducing a source patch.

## Deepmerge

Deepmerge 4.3.1 is a development dependency of Jest configuration loading.
This repository's Jest configuration is committed, static maintainer-controlled
code, not parsed HAProxy content or runtime user input. If the prototype-pollution
advisory GHSA-gcqx-w48m-w2h4 is reported again, keep the residual visible; do not
downgrade Jest or label the library fixed. Untrusted PR configuration already runs
as code in the read-only, unprivileged CI validation environment; release
credentials are only used after validation in the protected job.
