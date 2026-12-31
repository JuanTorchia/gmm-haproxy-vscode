import { describe, expect, it } from '@jest/globals';
import { VersionRegistry } from '../../server/src/registry/versionRegistry';
import { HaproxyParser } from '../../server/src/parser/parser';
import { oldSyntaxRule } from '../../server/src/validation/rules/oldSyntaxRule';
import { IMAGE, check } from './haproxyCheck';

const BASE = ['defaults', '    mode http', '    timeout connect 5s', '    timeout client 5s', '    timeout server 5s', 'frontend main', '    bind :8079'];
const backend = (line: string): string[] => ['backend b', `    ${line}`];

const HEADERS = ['listen l', 'listen l :8080', 'listen l *:8080', 'frontend l 127.0.0.1:8080 ssl', 'frontend l :8080,:8081', 'listen l :8080-8081', 'listen l [::1]:8080'];
const CHECKS = [
  'GET / HTTP/1.1', 'GET / HTTP/1.1\\r\\nHost:\\ app', 'GET / "HTTP/1.1\\r\\nHost: app"', "GET / 'HTTP/1.1\\r\\nHost: app'",
  'GET / HTTP/1.1\\r\\n\\r\\nbody', 'GET / HTTP/1.1\\nHost:app', 'GET /\\r\\nHost:app', 'GET / HTTP/1.1\\\\r\\\\nHost:app',
];
/** Host names are not resolved here (`init-addr none`), so only the syntax decides. */
const ADDRESSES = [
  'app:80', 'app', 'app:', 'app:0', 'app:+80', 'app:-80', ':80', '[::1]:80', '::1:80', '/run/app:1/x', 'unix@/run/a:80/x', 'abns@app:80/x', 'app/auth',
  'app:8443/auth', 'app:80/', '[::1]:80/x', 'ipv4@127.0.0.1:80/x', 'app:80,', 'app:80a', 'app:+8a', 'app:80-90', 'app:80-', 'app:http',
  'http://app', 'https://app/auth', 'http://app:80', 'https://app:8443/auth', '${HOST}:8443/auth',
];

const CONFIGS = [
  ...HEADERS.flatMap((header) => [[header], [header, '    timeout client 6s']]),
  ['.if defined(X)', 'listen l :8080', '    server s app:80/x', '.endif'],
  ...CHECKS.flatMap((args) => [backend(`option httpchk ${args}`), ['defaults other', `    option httpchk ${args}`]]),
  [...backend('option httpchk GET /health HTTP/1.1'), '    http-check send hdr Host app'],
  ...ADDRESSES.flatMap((address) => [backend(`server s ${address} init-addr none`), backend(`server-template s 2 ${address} init-addr none`)]),
].map((lines) => [...BASE, ...lines, ''].join('\n'));

/** One image on each side of the releases that started refusing `httpchk` headers (2.8) and port suffixes (3.0). */
describe.each([['2.4', 'haproxy:2.4.36'], ['2.8', 'haproxy:2.8.35'], ['3.4', IMAGE]])('old syntax in HAProxy %s', (version, image) => {
  it('is an error exactly where HAProxy does not load the config', () => {
    const results = check(CONFIGS.map((text) => ({ label: text, load: 'haproxy.cfg', files: { 'haproxy.cfg': text } })), image);
    const registry = new VersionRegistry();
    const wrong = CONFIGS.filter((text, i) =>
      (results[i] !== 'ok') !== (oldSyntaxRule(new HaproxyParser().parse(text, 'file:///haproxy.cfg'), registry, version).length > 0));
    expect(wrong).toEqual([]);
  }, 120_000);
});
