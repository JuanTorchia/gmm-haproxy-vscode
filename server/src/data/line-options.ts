/**
 * Options HAProxy accepts after the address on `bind`, `server` and `default-server` lines.
 *
 * Source: the `bind_kw_list` and `srv_kw_list` tables in `src/*.c` of each supported branch,
 * checked against the list `haproxy -dKall` prints. The manual is not enough here: it leaves
 * some accepted options out, and an option missing from this table is reported as an error.
 */
export interface LineOption {
  readonly name: string;
  /** Number of values that follow the option. */
  readonly values: 0 | 1;
  /** First supported HAProxy version that accepts it. */
  readonly since: string;
  /** HAProxy version that stopped accepting it. */
  readonly removed?: string;
  /** What to use instead of a removed option. */
  readonly migration?: string;
}

function options(since: string, values: 0 | 1, names: string): LineOption[] {
  return names.trim().split(/\s+/).map((name) => ({ name, values, since }));
}

export const BIND_OPTIONS: readonly LineOption[] = [
  ...options('2.4', 0, `
    accept-proxy allow-0rtt defer-accept force-sslv3 force-tlsv10 force-tlsv11 force-tlsv12 force-tlsv13
    generate-certificates no-ca-names no-sslv3 no-tls-tickets no-tlsv10 no-tlsv11 no-tlsv12 no-tlsv13
    prefer-client-ciphers ssl strict-sni tfo transparent v4v6 v6only`),
  ...options('2.4', 1, `
    accept-netscaler-cip alpn backlog ca-file ca-ignore-err ca-sign-file ca-sign-pass ca-verify-file ciphers
    ciphersuites crl-file crt crt-ignore-err crt-list curves ecdhe expose-fd gid group id interface level maxconn
    mode mss name namespace nice npn proto severity-output ssl-max-ver ssl-min-ver tcp-ut tls-ticket-keys uid user
    verify`),
  { name: 'process', values: 1, since: '2.4', removed: '2.7', migration: "Use 'thread' instead." },
  ...options('2.6', 0, 'quic-force-retry'),
  ...options('2.6', 1, 'quic-cc-algo shards thread'),
  ...options('2.8', 0, 'no-alpn'),
  ...options('2.8', 1, 'client-sigalgs sigalgs'),
  ...options('3.0', 1, 'default-crt guid-prefix nbconn quic-socket'),
  ...options('3.2', 0, 'no-strict-sni tls-tickets'),
  ...options('3.2', 1, 'idle-ping label'),
  ...options('3.3', 1, 'cc ech ktls tcp-md5sig'),
  ...options('3.4', 1, 'tcp-ss'),
  ...options('3.5', 1, 'http-hardening'),
];

/** `source` also takes `usesrc <addr>` and `interface <name>` after its address. */
export const SERVER_OPTIONS: readonly LineOption[] = [
  ...options('2.4', 0, `
    agent-check allow-0rtt backup check check-send-proxy check-ssl check-via-socks4 disabled enabled force-sslv3
    force-tlsv10 force-tlsv11 force-tlsv12 force-tlsv13 no-agent-check no-backup no-check no-check-send-proxy
    no-check-ssl no-send-proxy no-send-proxy-v2 no-send-proxy-v2-ssl no-send-proxy-v2-ssl-cn no-ssl no-ssl-reuse
    no-sslv3 no-tfo no-tls-tickets no-tlsv10 no-tlsv11 no-tlsv12 no-tlsv13 non-stick send-proxy send-proxy-v2
    send-proxy-v2-ssl send-proxy-v2-ssl-cn ssl ssl-reuse stick tfo tls-tickets`),
  ...options('2.4', 1, `
    addr agent-addr agent-inter agent-port agent-send alpn ca-file check-alpn check-proto check-sni ciphers
    ciphersuites cookie crl-file crt downinter error-limit fall fastinter id init-addr inter log-proto max-reuse
    maxconn maxqueue minconn namespace npn observe on-error on-marked-down on-marked-up pool-low-conn pool-max-conn
    pool-purge-delay port proto proxy-v2-options redir resolve-net resolve-opts resolve-prefer resolvers rise
    slowstart sni socks4 source ssl-max-ver ssl-min-ver tcp-ut track usesrc verify verifyhost weight ws`),
  ...options('2.8', 1, 'shard'),
  ...options('3.0', 1, `
    client-sigalgs curves guid hash-key log-bufsize pool-conn-name set-proxy-v2-tlv-fmt sigalgs`),
  ...options('3.1', 1, 'init-state'),
  ...options('3.2', 0, 'check-reuse-pool no-check-reuse-pool strict-maxconn'),
  ...options('3.2', 1, 'check-pool-conn-name idle-ping'),
  ...options('3.3', 0, 'check-sni-auto no-check-sni-auto no-renegotiate no-sni-auto renegotiate sni-auto'),
  ...options('3.3', 1, 'cc ktls quic-cc-algo tcp-md5sig'),
  ...options('3.4', 1, 'healthcheck'),
  ...options('3.5', 0, 'no-pha pha'),
  ...options('3.5', 1, 'from http-hardening'),
];
