import { describe, it } from '@jest/globals';
import { VersionRegistry } from '../../server/src/registry/versionRegistry';
import { HaproxyParser } from '../../server/src/parser/parser';
import { nameRules } from '../../server/src/validation/rules/nameRules';
import { DiagnosticSeverity } from '../__mocks__/vscode-languageserver';
import { IMAGE, check } from './haproxyCheck';

const TIMEOUTS = ['mode http', 'timeout connect 5s', 'timeout client 5s', 'timeout server 5s'].map((l) => `    ${l}`);
const SERVER = '    server s 127.0.0.1:80';
/** Sections named `app`, to combine in pairs. */
const SECTIONS = {
  defaults: ['defaults app', ...TIMEOUTS],
  frontend: ['frontend app', '    bind :8081'],
  backend: ['backend app', SERVER],
  listen: ['listen app', '    bind :8082', SERVER],
};
const CONDITIONS = [
  'g', '!g', 'known', 'known g', 'known or g', 'known OR TRUE', 'known and TRUE', 'KNOWN', 'later', 'METH_GET !HTTP_1.1', 'true',
  '{ path /x }', '{ path g }', '{ path /x } g', '!{ path /x } || known', 'known or',
];
const SERVERS = [
  ['server s 127.0.0.1:1', 'server s 127.0.0.1:2'],
  ['server s 127.0.0.1:1', 'server S 127.0.0.1:2'],
  ['server s 127.0.0.1:1 id 5', 'server s 127.0.0.1:2'],
  ['server s2 127.0.0.1:1', 'server-template s 2 127.0.0.1:2'],
  ['server s3 127.0.0.1:1', 'server-template s 2 127.0.0.1:2'],
  ['server-template s 4-6 127.0.0.1:1', 'server s6 127.0.0.1:2'],
  ['.if defined(X)', 'server s 127.0.0.1:1', '.else', 'server s 127.0.0.1:2', '.endif'],
];

const frontend = (...lines: string[]): string[] => ['frontend fe', '    bind :8080', ...lines.map((l) => `    ${l}`)];
const CONFIGS = [
  ...Object.values(SECTIONS).flatMap((a) => Object.values(SECTIONS).map((b) => [...a, ...b, ...frontend()])),
  [...SECTIONS.defaults, ...SECTIONS.defaults, 'backend b from app', SERVER],
  [...SECTIONS.defaults, 'backend b from app', SERVER, ...SECTIONS.defaults],
  ['.if defined(X)', ...SECTIONS.backend, '.else', ...SECTIONS.backend, '.endif'],
  ...SERVERS.map((lines) => ['backend b', ...lines.map((l) => `    ${l}`)]),
  ...CONDITIONS.map((c) => frontend('acl known path /', `http-request deny if ${c}`, 'acl later path /')),
  frontend('http-request set-header if x', 'http-request return status 200 content-type text/plain string if if TRUE'),
].map((lines) => ['defaults', ...TIMEOUTS, ...frontend().map((l) => l.replace('fe', 'main').replace('8080', '8079')), ...lines, ''].join('\n'));

/** Images pinned like the other CI inputs: one before HAProxy announced the change, one after it. */
describe.each([['3.0', 'haproxy:3.0.35'], ['3.4', IMAGE]])('duplicate names and undeclared ACLs in HAProxy %s', (version, image) => {
  it('are errors exactly where HAProxy does not load the config', () => {
    const results = check(CONFIGS.map((text) => ({ label: text, load: 'haproxy.cfg', files: { 'haproxy.cfg': text } })), image);
    const registry = new VersionRegistry();
    const wrong = CONFIGS.filter((text, i) => {
      const errors = nameRules(new HaproxyParser().parse(text, 'file:///haproxy.cfg'), registry, version, false)
        .filter((d) => d.severity === DiagnosticSeverity.Error);
      return (results[i] !== 'ok') !== (errors.length > 0);
    });
    expect(wrong).toEqual([]);
  }, 120_000);
});
