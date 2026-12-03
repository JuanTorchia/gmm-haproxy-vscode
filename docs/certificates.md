# Referenced certificates

The extension reads the certificate and key files a config points to and shows
what is in them. The same feature ships in
[gmm-nginx-vscode](https://github.com/JuanTorchia/gmm-nginx-vscode)
(`ssl_certificate`, `ssl_certificate_key`, …); this page is the contract both extensions keep aligned:
rule IDs, settings and message wording. Change it in both repositories at once.

Everything uses `node:crypto` (`X509Certificate`, `createPrivateKey`); there is no
extra dependency.

## What is read

- HAProxy: `crt`, `crt-list` and `ca-file` on `bind`, `server`, `default-server`
  and `server-template` lines, with `crt-base` / `ca-base` applied, resolved like
  the other file references (next to the config, and production paths mapped
  into the workspace: `/etc/haproxy/certs/site.pem` is found as
  `<workspace>/certs/site.pem`, …).
- Only files inside a workspace folder (after resolving symlinks), at most
  256 KiB. Anything else is skipped silently unless
  `<lang>.certificates.allowOutsideWorkspace` is on.
- Private keys are parsed only to call `X509Certificate.checkPrivateKey()` and to
  describe their type and size. Their content never appears in a hover, a
  diagnostic or a log.

## Settings

The prefix is the language id (`haproxy.` here, `nginx.` in NGINX).

| Setting | Default | Meaning |
| --- | --- | --- |
| `<lang>.certificates.diagnostics` | `true` | Report the problems below. Hovers stay on. |
| `<lang>.certificates.expiryWarningDays` | `30` | `cert-expiring` threshold, in days. |
| `<lang>.certificates.allowOutsideWorkspace` | `false` | Also read files outside the workspace folders. |

## Hover

On the file argument: file name and certificate count, then subject, SAN,
issuer, valid from, expiry with days left (or **expired N days ago**), public key
type, the chain as common names, and an **Open in CertView** link. On a key: its
type and size and whether it matches the paired certificate. The **Open in
CertView** CodeLens also shows the expiry of served certificates.

## Rules

| Rule ID | Severity | Fires when |
| --- | --- | --- |
| `cert-expired` | Warning | A certificate in the file has expired (leaf or chain). |
| `cert-expiring` | Warning | It expires within `expiryWarningDays`. |
| `cert-key-mismatch` | Error | The key does not belong to the leaf certificate (`key values mismatch`). |
| `cert-key-unverifiable` | Information | The key is encrypted, so it cannot be checked. |
| `cert-name-mismatch` | Warning | A literal `server_name` (nginx) / SNI filter (HAProxy) is not covered by the leaf's SANs. |
| `cert-chain-order` | Information | The file holds a complete chain, but not leaf-first. |
| `cert-chain-incomplete` | Information | The leaf's issuer is not in the file and the leaf is not self-signed. |

### HAProxy specifics

- A `crt` PEM holds the chain and, usually, the private key. The first
  certificate is the one HAProxy serves, so the key is checked against it
  (`"inconsistencies between private key and certificate"`). When the PEM has no
  key, the `ssl-load-extra-files` sidecar is used: `site.pem.key`, then
  `site.key`. A PEM with no key anywhere is not reported.
- Chain checks apply to `crt` on `bind` lines (what HAProxy serves). With
  `issuers-chain-path` set, HAProxy completes chains itself, so
  `cert-chain-incomplete` is not reported; `cert-chain-order` still is.
- `crt-list` files are read and each entry is checked like a `crt`; the message
  names the list line (`crt-list line 4 (site.pem): …`). Positive SNI filters
  (`www.example.com`, `*.example.com`) must be covered by the entry's SANs;
  `!negated` filters and `*` are skipped. This is the only name check in HAProxy,
  which has no `server_name`.
- `ca-file` bundles are only shown on hover and in the CodeLens.
- Go to Definition (F12) on a `crt`, `crt-list` or `ca-file` path opens the file.
- The **Open in CertView** CodeLens names the file, since one `bind` line can
  reference several (`crt` and `ca-file`), and is hidden with
  `haproxy.certView.codeLens`.
