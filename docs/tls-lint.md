# TLS lint (Mozilla profiles)

The TLS lint checks `bind`/`server` TLS options and the global `ssl-default-*`
settings against the
[Mozilla Server Side TLS guidelines](https://ssl-config.mozilla.org/guidelines/latest.json).
The same rules ship in [gmm-nginx-vscode](https://github.com/JuanTorchia/gmm-nginx-vscode);
this page is the contract both extensions keep aligned: rule IDs, settings,
suppression comments and message wording. Change it in both repositories at once.

## Guideline catalog

`server/src/data/mozilla-tls.json` is generated, never edited by hand:

```bash
npm run tls:generate   # fetch the pinned guideline (6.0) and rewrite the catalog
npm run tls:check      # fail if latest.json moved past the pinned version or the catalog differs
```

The guideline version is pinned in `scripts/generate-tls-profiles.cjs` (`GUIDELINE_VERSION`).
Mozilla archived the original generator on 2026-05-28 and its front page now
points to the [TLSRef Configurator](https://configurator.tlsref.org/). The
guideline JSON endpoint remains the pinned data source, so a new version is a
deliberate update: bump the constant, regenerate, and review the diff in both extensions.
The `TLS guideline drift` workflow runs `tls:check` weekly.

## Settings

The prefix is the language id (`haproxy.` here, `nginx.` in NGINX).

| Setting | Default | Meaning |
| --- | --- | --- |
| `<lang>.tls.lint.enable` | `true` | Turns the whole TLS lint on or off. |
| `<lang>.tls.profile` | `"intermediate"` | Mozilla profile to check against: `intermediate` or `modern`. |
| `<lang>.tls.lint.disabledRules` | `[]` | Rule IDs (below) that are never reported. |

## Rules

| Rule ID | Severity | Fires when | Quick fix |
| --- | --- | --- | --- |
| `tls-weak-protocol` | Warning | SSLv2, SSLv3, TLSv1 or TLSv1.1 is enabled. | Replace the protocols with the profile's. |
| `tls-protocol-not-in-profile` | Information | A protocol the profile does not list (TLSv1.2 under `modern`). | Replace the protocols with the profile's. |
| `tls-weak-cipher` | Warning | The cipher string enables RC4, 3DES/DES, EXPORT, NULL/aNULL/eNULL, MD5 or a CBC suite with SHA-1 MAC. | — |
| `tls-cipher-not-in-profile` | Information | A cipher (TLS ≤ 1.2) or ciphersuite (TLS 1.3) the profile does not list. | — |
| `tls-hsts-missing` | Information | A server that terminates TLS for HTTP sends no `Strict-Transport-Security`. | — |
| `tls-hsts-short-max-age` | Information | `Strict-Transport-Security` with `max-age` below the profile (63072000 s in 6.0). | Set `max-age` to the profile value. |
| `tls-ocsp-no-resolver` | Warning | OCSP stapling is on but the responder cannot be resolved (nginx: `ssl_stapling on` with no `resolver` and no `ssl_stapling_file`). | — |
| `tls-prefer-server-ciphers` | Information | Server cipher preference contradicts the profile (6.0: client order, so `ssl_prefer_server_ciphers on` / missing `prefer-client-ciphers`). | Switch to the profile's order. |
| `tls-weak-dhparam` | Warning | DH parameters smaller than the profile (2048 bits) when the size can be read from the file or its name. | — |
| `tls-session-tickets` | Information | Session tickets with keys that are never rotated (nginx: `ssl_session_ticket_key`; HAProxy: tickets not disabled with `no-tls-tickets`). | — |

Weak findings (`tls-weak-*`, OCSP) are warnings because they are insecure under
any profile; profile mismatches are information because legacy clients can
justify them.

### HAProxy specifics

- Checked lines: the global `ssl-default-bind-*` / `ssl-default-server-*`
  settings, and every `bind`, `server`, `default-server` and `server-template`
  line that has the `ssl` keyword.
- `tls-weak-protocol` / `tls-protocol-not-in-profile` look at `ssl-min-ver` and
  `force-*`. HAProxy has defaulted to TLSv1.2 as minimum since 2.2 (every
  supported version), so a listener that sets nothing is fine under
  `intermediate`; under `modern` that default is reported once on
  `ssl-default-bind-options` (or on each `ssl` keyword when there is no global
  default), unless `no-tlsv12` disables it. The fix replaces the version or adds
  `ssl-min-ver TLSv1.3`. It is left out, and the message names the option to
  change first, when a line that inherits the new minimum has a lower
  `ssl-max-ver` / `force-*` (HAProxy would not start: "all SSL/TLS versions are
  disabled") or relies on `no-tlsv13` (HAProxy ignores it once `ssl-min-ver` is
  set). Options merge as in HAProxy: `ssl-default-*-options`, then
  `default-server`, then the line itself, within one file.
- `tls-hsts-missing` is reported on `mode http` frontends/listens with a
  `bind … ssl`, only when no `http-response` / `http-after-response`
  `set-header`/`add-header Strict-Transport-Security` exists anywhere in the
  file (a backend may add it).
- `tls-prefer-server-ciphers` and `tls-session-tickets` expect
  `prefer-client-ciphers` and `no-tls-tickets` on listeners, as the Mozilla
  generator writes them in `ssl-default-bind-options`. They are reported once
  on that global line when it exists, otherwise on each `bind … ssl`; the quick
  fix adds the option. A listener with `tls-ticket-keys` (rotated through the
  runtime API) is not reported; `tls-tickets` re-enabling tickets is.
- `tls-weak-dhparam` reads `tune.ssl.default-dh-param` and the
  `ssl-dh-param-file` file when it resolves inside the workspace, falling back
  to a size in the file name. It is skipped under `modern` (no DHE suites).
- `tls-ocsp-no-resolver` never fires: HAProxy fetches OCSP responses through
  its httpclient, which resolves with the system resolver by default.

## Suppression comments

Same syntax in both extensions; any diagnostic code can be listed, and no list
means every diagnostic on that line.

```haproxy
    # gmm-lint-disable-next-line tls-weak-protocol
    bind :8443 ssl crt /etc/haproxy/legacy.pem ssl-min-ver TLSv1.0

    bind :443 ssl crt /etc/haproxy/site.pem  # gmm-lint-disable-line tls-session-tickets
```

## Fixtures

`test/fixtures/mozilla/` holds the output of the TLSRef Configurator (guideline
6.0, HSTS on) for each profile: HAProxy 3.0 with OpenSSL 3.5.0, and HAProxy 2.1
with OpenSSL 1.1.1w for the `no-tlsv1x` style. They must produce zero TLS
diagnostics under their own profile (`test/validator/tls/tlsLint.test.ts`).
