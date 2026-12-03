/**
 * Keywords of the `update` directive in the HAProxy Enterprise `dynamic-update`
 * section (Update module, `module-load hapee-lb-update.so`).
 *
 *   dynamic-update
 *       update id /etc/hapee/redirects.map map url http://10.0.0.1/redirects.map delay 5m
 *
 * Source: https://www.haproxy.com/documentation/haproxy-enterprise/enterprise-modules/dynamic-updates/
 */

export const UPDATE_DOCS_URL =
  'https://www.haproxy.com/documentation/haproxy-enterprise/enterprise-modules/dynamic-updates/';

export interface UpdateParamDef {
  readonly name: string;
  /** Value syntax after the keyword; empty for flags. */
  readonly signature: string;
  readonly description: string;
  /** Number of values that must follow the keyword. */
  readonly values: number;
  /** Additional values that may follow the required ones. */
  readonly optionalValues?: number;
  readonly required?: true;
  readonly defaultValue?: string;
  /** TLS parameter, only meaningful when `url` is HTTPS. */
  readonly tls?: true;
}

export const UPDATE_PARAMS: readonly UpdateParamDef[] = [
  {
    name: 'id',
    signature: '<path>',
    description: 'Absolute path of the ACL, map or TLS ticket keys file to update. The same file must be loaded elsewhere in the configuration.',
    values: 1,
    required: true,
  },
  {
    name: 'url',
    signature: '<url>',
    description: 'Endpoint the updated file is downloaded from. An HTTPS endpoint also needs `ssl verify none` (or `ssl` with `ca-file`).',
    values: 1,
    required: true,
  },
  {
    name: 'delay',
    signature: '<delay>',
    description: 'Period between download attempts. Mutually exclusive with `xdelay`.',
    values: 1,
    defaultValue: '5m',
  },
  {
    name: 'xdelay',
    signature: '<update> <start> <unused> <retry>',
    description: 'Period between downloads, initial download delay, an unused value that must be present, and the delay before retrying a failed download. Mutually exclusive with `delay`.',
    values: 4,
    defaultValue: '5m 5s 10s 30s',
  },
  {
    name: 'timeout',
    signature: '<timeout>',
    description: 'Connection timeout to the download server.',
    values: 1,
    defaultValue: '5s',
  },
  {
    name: 'retries',
    signature: '<number>',
    description: 'Number of attempts to connect to the download server.',
    values: 1,
  },
  {
    name: 'modified',
    signature: '',
    description: 'Update only when the file changed, using `Last-Modified` / `If-Modified-Since`. Mutually exclusive with `xmodified` and `checksum`.',
    values: 0,
  },
  {
    name: 'xmodified',
    signature: '',
    description: 'Like `modified`, but sets the file modification time immediately after reading the file status. Mutually exclusive with `modified`.',
    values: 0,
  },
  {
    name: 'checksum',
    signature: '',
    description: 'Decide whether to update by checksum. Mutually exclusive with `modified`.',
    values: 0,
  },
  {
    name: 'source',
    signature: '<addr>[:<port>]',
    description: 'Local IPv4 address (and optional port) to bind before connecting. Without a port a free one is picked.',
    values: 1,
  },
  {
    name: 'log',
    signature: '',
    description: 'Log update errors.',
    values: 0,
  },
  {
    name: 'dontlog-normal',
    signature: '',
    description: 'Do not log successful updates.',
    values: 0,
  },
  {
    name: 'map',
    signature: '',
    description: 'Read the downloaded file as a map file instead of an ACL file.',
    values: 0,
  },
  {
    name: 'purge',
    signature: '<count> [<interval> [<id>]]',
    description: 'For map and ACL data: purge up to <count> (1-100000) old patterns at once, every <interval> (ms unless a unit is given), in purge task <id>.',
    values: 1,
    optionalValues: 2,
    defaultValue: '1000',
  },
  {
    name: 'tls-ticket-keys',
    signature: '',
    description: 'Treat the downloaded file as a TLS ticket keys file instead of an ACL or map file.',
    values: 0,
  },
  { name: 'ssl', signature: '', description: 'Use TLS to connect to the download server.', values: 0, tls: true },
  {
    name: 'verify',
    signature: '<none|required>',
    description: 'Server certificate verification. `ssl verify none` is required for an HTTPS URL without `ca-file`.',
    values: 1,
    tls: true,
  },
  {
    name: 'verifyhost',
    signature: '<hostname>',
    description: 'Hostname the server certificate must match; only used with `verify required`.',
    values: 1,
    tls: true,
  },
  { name: 'ca-file', signature: '<file>', description: 'CA bundle used to verify the download server.', values: 1, tls: true },
  { name: 'crt', signature: '<file>', description: 'Client certificate presented to the download server.', values: 1, tls: true },
  { name: 'ciphers', signature: '<ciphers>', description: 'Cipher list used for the TLS connection.', values: 1, tls: true },
  { name: 'force-sslv3', signature: '', description: 'Force SSLv3 for the TLS connection.', values: 0, tls: true },
  { name: 'force-tlsv10', signature: '', description: 'Force TLSv1.0 for the TLS connection.', values: 0, tls: true },
  { name: 'force-tlsv11', signature: '', description: 'Force TLSv1.1 for the TLS connection.', values: 0, tls: true },
  { name: 'force-tlsv12', signature: '', description: 'Force TLSv1.2 for the TLS connection.', values: 0, tls: true },
  { name: 'no-sslv3', signature: '', description: 'Disable SSLv3 for the TLS connection.', values: 0, tls: true },
  { name: 'no-tlsv10', signature: '', description: 'Disable TLSv1.0 for the TLS connection.', values: 0, tls: true },
  { name: 'no-tlsv11', signature: '', description: 'Disable TLSv1.1 for the TLS connection.', values: 0, tls: true },
  { name: 'no-tlsv12', signature: '', description: 'Disable TLSv1.2 for the TLS connection.', values: 0, tls: true },
  { name: 'no-tls-tickets', signature: '', description: 'Disable TLS session tickets for the TLS connection.', values: 0, tls: true },
];

/** Pairs of keywords that cannot appear on the same `update` line. */
export const UPDATE_EXCLUSIVE: readonly (readonly [string, string])[] = [
  ['delay', 'xdelay'],
  ['modified', 'xmodified'],
  ['modified', 'checksum'],
];
