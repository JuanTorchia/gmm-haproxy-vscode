import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from '@jest/globals';
import upstream from '../../server/src/data/haproxy-keyword-index.json';
import { BIND_OPTIONS, SERVER_OPTIONS } from '../../server/src/data/line-options';
import { UPSTREAM_ERRATA } from '../../server/src/registry/upstreamKeywords';
import { VersionRegistry } from '../../server/src/registry/versionRegistry';
import { unknownOptionRule } from '../../server/src/validation/rules/unknownOptionRule';
import { ValidationProvider } from '../../server/src/validation/validator';
import { Diagnostic, DiagnosticSeverity } from '../__mocks__/vscode-languageserver';
import { parseLines } from './lintHelpers';

const registry = new VersionRegistry();
const KNOWN_VERSIONS = registry.getKnownVersions();

function run(version: string, ...lines: string[]): Diagnostic[] {
  return unknownOptionRule(parseLines(...lines), registry, version) as Diagnostic[];
}

/** Versions that report exactly one error; the others must report nothing. */
function refusedBy(...lines: string[]): string[] {
  return KNOWN_VERSIONS.filter((version) => {
    const diags = run(version, ...lines);
    expect(diags.length).toBeLessThanOrEqual(1);
    expect(diags.every((d) => d.severity === DiagnosticSeverity.Error)).toBe(true);
    return diags.length === 1;
  });
}

const since = (version: string): string[] => KNOWN_VERSIONS.filter((v) => registry.compareVersions(v, version) >= 0);
const before = (version: string): string[] => KNOWN_VERSIONS.filter((v) => registry.compareVersions(v, version) < 0);
const frontend = (line: string): string[] => ['frontend web', `    ${line}`];
const backend = (line: string): string[] => ['backend app', `    ${line}`];

describe('misspelled options', () => {
  it.each([
    ['server s1 127.0.0.1:81 chek', 'check'],
    ['server s1 127.0.0.1:81 sslx', 'ssl'],
    ['server s1 127.0.0.1:81 ssl verfy none', 'verify'],
    ['server s1 127.0.0.1:81 CHECK', 'check'],
    ['server-template s 3 app:80 chek', 'check'],
    ['default-server chek', 'check'],
    ['default-server inter 2s fal 3', 'fall'],
  ])('%s: suggests %s in every version', (line, suggestion) => {
    expect(refusedBy(...backend(line))).toEqual(KNOWN_VERSIONS);
    expect(run('3.4', ...backend(line))[0]?.message).toContain(`Did you mean '${suggestion}'?`);
  });

  it.each([['bind :443 sll', 'ssl'], ['bind :443 ssl crt a.pem alpm h2', 'alpn']])('%s: suggests %s in every version', (line, suggestion) => {
    expect(refusedBy(...frontend(line))).toEqual(KNOWN_VERSIONS);
    expect(run('3.4', ...frontend(line))[0]?.message).toContain(`Did you mean '${suggestion}'?`);
  });

  it('underlines the word and reports only the first one of a line', () => {
    const diags = run('3.4', ...backend('server s1 127.0.0.1:81 chek verfy none'));
    expect(diags.map((d) => d.range)).toEqual([{ start: { line: 1, character: 27 }, end: { line: 1, character: 31 } }]);
  });

  it('suggests nothing when no option is close', () => {
    expect(run('3.4', ...frontend('bind :443 ssl certificate a.pem'))[0]?.message).not.toContain('Did you mean');
  });

  it('suggests only options of the selected version', () => {
    expect(run('2.8', ...backend('server s a:80 guidd x'))[0]?.message).not.toContain("'guid'");
    expect(run('3.0', ...backend('server s a:80 guidd x'))[0]?.message).toContain("'guid'");
  });

  it.each([
    ['listen l', 'bind :80 sll'], ['peers p', 'bind :80 sll'], ['log-forward l', 'bind :80 sll'],
    ['listen l', 'server s a:80 chek'], ['peers p', 'server s a:80 chek'], ['ring r', 'server s a:80 chek'],
    ['defaults', 'default-server chek'], ['peers p', 'default-server chek'],
  ])('%s / %s: checked too', (header, line) => {
    expect(refusedBy(header, `    ${line}`)).toEqual(KNOWN_VERSIONS);
  });

  it('is reported once by the whole validator', () => {
    const lines = ['defaults', '    timeout connect 5s', '    timeout client 5s', '    timeout server 5s', 'listen l', '    bind :80 sll', '    server s 10.0.0.1:80 chek'];
    const errors = new ValidationProvider(registry, '3.4').validate(parseLines(...lines)).filter((d) => d.severity === 1);
    expect(errors.map((d) => d.range.start.line)).toEqual([5, 6]);
  });
});

describe('options of other versions', () => {
  it('reports bind process where HAProxy removed it', () => {
    expect(refusedBy(...frontend('bind :80 process 1'))).toEqual(since('2.8'));
    expect(run('3.2', ...frontend('bind :80 process 1'))[0]?.message)
      .toBe("'bind … process' was removed in HAProxy 2.7 and is not accepted by HAProxy 3.2. Use 'thread' instead.");
  });

  it.each([
    ['2.6', frontend('bind :80 shards 2')], ['2.8', backend('server s a:80 shard 1')], ['3.0', backend('server s a:80 guid x')],
    ['3.1', backend('server s a:80 init-state up')], ['3.2', frontend('bind :80 label x')], ['3.3', backend('server s a:80 ktls on')],
    ['3.4', backend('server s a:80 check healthcheck h')], ['3.5', frontend('bind :80 http-hardening auto')],
    ['3.5', backend('default-server name web check')],
  ])('needs HAProxy %s: %j', (version, lines) => {
    expect(refusedBy(...lines)).toEqual(before(version));
  });

  it('says which version has the option', () => {
    expect(run('3.2', ...backend('server s a:80 http-hardening auto'))[0]?.message).toContain('needs HAProxy 3.5 or later');
  });
});

describe('lines HAProxy loads', () => {
  it.each([
    'server s a:80 source 10.0.0.1 usesrc clientip interface eth0 check',
    'server s a:80 source 10.0.0.1:1000-2000 check',
    'server s a:80 check inter 2s rise 2 fall 3 maxconn 100 weight 10 backup',
    'server s a:80 ssl verify required ca-file ca.pem sni str(app) alpn h2,http/1.1',
    'server check check check',
    'server-template s 1-3 app:80 check resolvers dns init-addr none',
    'default-server',
    'default-server no-ssl no-check',
  ])('%s', (line) => expect(refusedBy(...backend(line))).toEqual([]));

  it('reads options with parentheses', () => {
    expect(run('3.0', ...backend('server s a:80 send-proxy-v2 set-proxy-v2-tlv-fmt(0x20) %[fc_pp_unique_id] check'))).toEqual([]);
  });

  it('accepts a local peer without an address', () => {
    expect(refusedBy('peers p', '    bind :1024 ssl crt a.pem', '    server local ssl crt a.pem', '    server other 10.0.0.2:1024 check')).toEqual([]);
  });

  it('accepts a named default-server in 3.5, except in peers', () => {
    expect(run('3.5', ...backend('default-server name web from none weight 5'))).toEqual([]);
    expect(run('3.5', 'peers p', '    default-server name web')).toHaveLength(1);
  });

  it.each([...BIND_OPTIONS.map((o) => ['bind', o] as const), ...SERVER_OPTIONS.map((o) => ['server', o] as const)])('%s $name', (kind, option) => {
    const words = `${option.name}${option.values ? ' x' : ''} nope`;
    const lines = kind === 'bind' ? frontend(`bind :80 ${words}`) : backend(`server s a:80 ${words}`);
    for (const version of KNOWN_VERSIONS) {
      const accepted = registry.compareVersions(version, option.since) >= 0 && !(option.removed && registry.compareVersions(version, option.removed) >= 0);
      expect(run(version, ...lines)[0]?.message.includes("Unknown option 'nope'")).toBe(accepted);
    }
  });
});

describe('lines that cannot be told', () => {
  it.each([
    'server s {{ host }}:80 {{ options }}', 'server s a:80 maxconn {{ max }} check', 'server s <app address>:80 check', 'server s a:80 @OPTIONS@',
    'server s a:80 __opts__ x', 'server s a:80 SERVER_OPTIONS', 'server s a:80 check $(opts x)', 'server s a:80 [options]', 'server s a:80 check ...',
    'server s a:80 "$OPTIONS" chek', 'server s a:80 maxconn "$MAX" chek', 'server s a:80 "${OPTIONS[*]}" chek', 'server s a:80 source "$SRC" chek',
    'server s a:80 source 10.0.0.1 interface "$DEV" chek', 'server s "$ADDRESS" chek', 'server s a:80 "" chek',
  ])('%s', (line) => expect(refusedBy(...backend(line))).toEqual([]));

  it('still reports a word after an address that is only partly a variable', () => {
    expect(refusedBy(...backend('server s "${HOST}:80" chek'))).toEqual(KNOWN_VERSIONS);
  });

  it('skips .if blocks, templates, and sections where HAProxy does not read the line', () => {
    expect(refusedBy('backend app', '.if defined(X)', '    server s a:80 chek', '.endif')).toEqual([]);
    expect(refusedBy('backend app', '    {% if tls %}', '    server s a:80 chek', '    {% endif %}')).toEqual([]);
    expect(refusedBy('frontend web', '    default-server chek')).toEqual([]);
  });
});

describe('option tables', () => {
  const documented = Object.entries(upstream.families.server as Record<string, { since: string }>)
    .filter(([name]) => !UPSTREAM_ERRATA.has(`server:${name}`));

  it('accept every server option the manuals document, from the version that documents it', () => {
    const options = new Map(SERVER_OPTIONS.map((o) => [o.name, o]));
    const wrong = documented.filter(([name, { since: version }]) => {
      const option = options.get(name);
      return !option || registry.compareVersions(option.since, version) > 0;
    });
    expect(wrong.map(([name]) => name)).toEqual([]);
  });

  it.each([BIND_OPTIONS, SERVER_OPTIONS])('name each option once', (...table) => {
    const names = table.map((o) => o.name);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe('repository configs', () => {
  const root = path.join(__dirname, '../..');
  const files = ['test/fixtures', 'examples'].flatMap((dir) =>
    readdirSync(path.join(root, dir)).filter((f) => f.endsWith('.cfg')).map((f) => path.join(root, dir, f)));

  it.each(files)('%s has no unknown option in 3.4', (file) => {
    expect(run('3.4', readFileSync(file, 'utf8'))).toEqual([]);
  });
});
