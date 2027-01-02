import { describe, expect, it } from '@jest/globals';
import { BIND_OPTIONS, SERVER_OPTIONS } from '../../server/src/data/line-options';
import { HaproxyParser } from '../../server/src/parser/parser';
import { VersionRegistry } from '../../server/src/registry/versionRegistry';
import { unknownOptionRule } from '../../server/src/validation/rules/unknownOptionRule';
import { IMAGE, check } from './haproxyCheck';

const BASE = ['defaults', '    mode http', '    timeout connect 5s', '    timeout client 5s', '    timeout server 5s', 'frontend main', '    bind :8079'];
const SERVER = ['backend b', '    server s 127.0.0.1:80'];
const bind = (words: string): string[] => ['frontend f', `    bind :8080 ${words}`];
const server = (words: string): string[] => ['backend b', `    server s 127.0.0.1:80 ${words}`];
const defaultServer = (words: string): string[] => [...SERVER, `    default-server ${words}`];

const LINES = [
  ...['sll', 'alpm h2', 'process 1', 'SSL', 'name web', 'tcp-ut 30s', 'check', 'thread 1', 'shards 1', 'tls-tickets'].map(bind),
  ...[
    'chek', 'sslx', 'ssl verfy none', 'CHECK', 'check(1)', 'check inter 2s rise 2', 'name web', 'no-verifyhost', 'shard 1', 'guid x', 'init-state up',
    'strict-maxconn', 'source 127.0.0.1 interface eth0 check', 'source 127.0.0.1 usesrc clientip check', 'source 127.0.0.1 chek', 'interface eth0',
    'send-proxy-v2 set-proxy-v2-tlv-fmt(0x20) %[fc_pp_unique_id] check', 'http-hardening off', '"$UNSET" check',
  ].map(server),
  ...['chek', 'check', 'inter 2s fal 3', 'name web weight 5', 'web check', '127.0.0.1:80 check', 'from none'].map(defaultServer),
  ['backend b', '    server-template s 2 127.0.0.1:80 chek'], ['backend b', '    server-template s 1-2 127.0.0.1:80 check'],
  ['defaults other', '    default-server chek'],
  ['peers p', '    bind :1024 sll', '    server local'], ['peers p', '    bind :1024', '    server local check'],
  ['peers p', '    bind :1024', '    server local', '    server other 127.0.0.2:1024 chek'],
  ['log-forward l', '    bind :1514 sll', '    log global'], ['ring r', '    server s 127.0.0.1:6514 chek'],
];
/** Options the official images are built without, so they do not know them. */
const NOT_BUILT = new Set(['ech', 'quic-cc-algo', 'quic-force-retry', 'quic-socket']);
/** Every option of the tables, without its value: a known one may still fail for that, but not as unknown. */
const OPTIONS = [
  ...BIND_OPTIONS.filter((o) => !NOT_BUILT.has(o.name)).map((o) => ({ option: o, lines: bind(o.name) })),
  ...SERVER_OPTIONS.map((o) => ({ option: o, lines: server(o.name) })),
];
const UNKNOWN = /unknown keyword|not supported anymore/;
const config = (lines: readonly string[]): string => [...BASE, ...lines, ''].join('\n');

describe.each([['2.4', 'haproxy:2.4.36'], ['2.8', 'haproxy:2.8.35'], ['3.4', IMAGE]])('options of bind and server lines in HAProxy %s', (version, image) => {
  const registry = new VersionRegistry();
  const reported = (text: string): boolean => unknownOptionRule(new HaproxyParser().parse(text, 'file:///haproxy.cfg'), registry, version).length > 0;
  const refused = (texts: readonly string[]): boolean[] =>
    check(texts.map((text) => ({ label: text, load: 'haproxy.cfg', files: { 'haproxy.cfg': text } })), image).map((result) => UNKNOWN.test(result));

  it('are an error exactly where HAProxy does not know them', () => {
    const texts = LINES.map(config);
    const results = refused(texts);
    expect(texts.filter((text, i) => results[i] !== reported(text))).toEqual([]);
  }, 120_000);

  it('are in the tables exactly when HAProxy knows them', () => {
    const texts = OPTIONS.map(({ lines }) => config(lines));
    const results = refused(texts);
    expect(OPTIONS.filter((_, i) => results[i] !== reported(texts[i] as string)).map(({ option }) => option.name)).toEqual([]);
  }, 120_000);
});
