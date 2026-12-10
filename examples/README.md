# HAProxy Config examples

Open this directory as a VS Code workspace, install **HAProxy Config**, and open
any `.cfg` file. The examples use documentation-only IP ranges and intentionally
contain no credentials.

| Example | What to try | Expected result |
| --- | --- | --- |
| [`production-ready.cfg`](production-ready.cfg) | Completion, hover, Outline, go-to-definition, references, rename, formatting | No error diagnostics |
| [`acme-haproxy-3.2.cfg`](acme-haproxy-3.2.cfg) | Native ACME, `ssl-f-use`, `cpu-policy` and `http-request pause`; switch `haproxy.version` to 3.1 | No error diagnostics on 3.2; on 3.1 each keyword names the version that added it |
| [`diagnostics.cfg`](diagnostics.cfg) | Removed directives, undefined backends, timeout units, unused ACLs | Inline errors, warnings, and information diagnostics |
| [`tls-security.cfg`](tls-security.cfg) | Mozilla TLS profile lint and quick fixes | Weak protocol, HSTS, cipher-order, and session-ticket findings |
| [`certificate-checks.cfg`](certificate-checks.cfg) | Certificate hover, go-to-definition, key matching, expiry | Certificate metadata and an intentional key-mismatch error |

The certificate example points at the repository's synthetic test certificates.
They are test material only and must never be used by a real HAProxy instance.

CI opens every example with `@vscode/test-electron` and asserts the documented
diagnostics, so examples stay aligned with the released extension.
