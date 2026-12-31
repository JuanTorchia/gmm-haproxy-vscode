import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from '@jest/globals';
import { VersionRegistry } from '../../server/src/registry/versionRegistry';
import { oldSyntaxRule } from '../../server/src/validation/rules/oldSyntaxRule';
import { Diagnostic, DiagnosticSeverity } from '../__mocks__/vscode-languageserver';
import { linesOf, parseLines } from './lintHelpers';

const registry = new VersionRegistry();
const KNOWN_VERSIONS = registry.getKnownVersions();
const HTTPCHK = 'option httpchk GET /health HTTP/1.1\\r\\nHost:\\ app.example.com';

function run(version: string, ...lines: string[]): Diagnostic[] {
  return oldSyntaxRule(parseLines(...lines), registry, version) as Diagnostic[];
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
const backend = (line: string): string[] => ['backend app', `    ${line}`];
const server = (address: string): string[] => backend(`server s ${address}`);

describe('address in a section header', () => {
  it.each([
    'listen stats *:1936', 'listen stats :1936', 'frontend web 10.0.0.1:80,10.0.0.2:80', 'frontend web [::1]:80',
    'frontend web *:443 ssl crt site.pem', 'listen ports :8000-8010', 'listen web :80 from base',
  ])('%s: error in every version', (header) => {
    expect(refusedBy(header, '    mode http')).toEqual(KNOWN_VERSIONS);
  });

  it('is accepted by 2.4 when the section is empty', () => {
    expect(refusedBy('listen stats :1936')).toEqual(since('2.6'));
    expect(refusedBy('listen stats :1936', '.if defined(X)', '    mode http', '.endif')).toEqual(since('2.6'));
  });

  it('underlines the address and says what to write', () => {
    const [diag] = run('3.4', 'listen stats *:1936', '    stats enable');
    expect(diag?.range).toEqual({ start: { line: 0, character: 13 }, end: { line: 0, character: 19 } });
    expect(diag?.message).toContain("'bind *:1936'");
  });

  it.each([
    'listen stats', 'frontend web from base', 'defaults base', 'listen :1936', 'frontend web # :80',
    'listen stats *:PORT', 'listen stats *:{{ port }}', 'listen stats {{ ip }}:80', 'listen stats *:${PORT}', 'listen stats <ip>:80',
  ])('%s: nothing', (header) => {
    expect(refusedBy(header, '    mode http')).toEqual([]);
  });
});

describe('headers in option httpchk', () => {
  it.each([
    HTTPCHK,
    'option httpchk GET /health "HTTP/1.1\\r\\nHost: app"',
    'option httpchk HEAD / HTTP/1.1\\r\\nHost:app',
    'option httpchk POST / HTTP/1.1\\r\\n\\r\\nbody',
  ])('%s: error from 2.8', (line) => {
    expect(refusedBy(...backend(line))).toEqual(since('2.8'));
    expect(refusedBy('defaults', `    ${line}`)).toEqual(since('2.8'));
  });

  it.each([
    'option httpchk', 'option httpchk GET /health HTTP/1.1',
    "option httpchk GET /health 'HTTP/1.1\\r\\nHost: app'", 'option httpchk GET /health HTTP/1.1\\\\r\\\\nHost:app',
    'option httpchk GET /health HTTP/1.1\\nHost:app', 'option httpchk GET /health\\r\\nHost:app',
    'http-check send meth GET uri / body a\\r\\nb', '# ' + HTTPCHK,
  ])('%s: nothing', (line) => {
    expect(refusedBy(...backend(line))).toEqual([]);
  });

  it('points to http-check send', () => {
    expect(run('2.8', ...backend(HTTPCHK))[0]?.message).toContain("'http-check send hdr Host example.com'");
  });
});

describe('server ports that are not a number', () => {
  it.each([
    'app1:8443/auth', 'app1:8443/', '[::1]:80/x', 'my_app:80/x', 'ipv4@127.0.0.1:80/x', '${HOST}:8443/auth',
    'app1:80,', 'app1:80;', 'app1:80a', 'app1:+8a', 'https://app1:8443/auth',
  ])('%s: error from 3.0', (address) => {
    expect(refusedBy(...server(address))).toEqual(since('3.0'));
  });

  it.each(['http://app1', 'https://app1/auth', 'app1:80-90', 'app1:80-', 'app1:http', 'app1:https'])('%s: error in every version', (address) => {
    expect(refusedBy(...server(address))).toEqual(KNOWN_VERSIONS);
  });

  it.each(['server-template s 3', 'server s'])('checks %s, in every section with servers', (start) => {
    for (const section of ['backend b', 'listen l', 'ring r']) {
      expect(refusedBy(section, `    ${start} app1:80/x`)).toEqual(since('3.0'));
    }
  });

  it.each([
    'app1', 'app1:80', 'app1:', 'app1:0', 'app1:+80', 'app1:-80', ':80', '[::1]', '[::1]:80', '::1:80', 'fe80::1:80a',
    '/run/app:1/x', 'unix@/run/a:80/x', 'abns@app:80/x', 'abnsz@app:80/x', 'uxst@/run/a:80/x', 'app1/auth', 'http://app1:80',
  ])('%s: nothing, HAProxy may load it', (address) => {
    expect(refusedBy(...server(address))).toEqual([]);
  });

  it.each([
    'IP_ADDRESS:PORT', 'app1:port', 'app1:{{port}}', '{{ host }}:{{ port }}', 'app1:<port>', 'app1:__PORT__', 'app1:%PORT%', 'app1:@PORT@',
    'app1:$PORT', '"app1:${PORT}"', '"app1:${PORT:-80/x}"', 'app1:80${N}', 'app1:80{{n}}', 'app1:80xx', 'app1:80NN', 'app1:%[x]',
    'http://<host>', 'http://{{host}}', '%app%',
  ])('%s: nothing, it is a placeholder', (address) => {
    expect(refusedBy(...server(address))).toEqual([]);
  });

  it('explains the path', () => {
    expect(run('3.4', ...server('app1:8443/auth'))[0]?.message).toContain('A server address has no path');
  });
});

describe('lines HAProxy may not read as written', () => {
  it('skips .if blocks', () => {
    expect(run('3.4', '.if defined(OLD)', 'listen stats :1936', '    server s app1:80/x', '.endif')).toEqual([]);
    expect(linesOf(run('3.4', 'backend b', '.if defined(OLD)', `    ${HTTPCHK}`, '.endif', '    server s app1:80/x'))).toEqual([5]);
  });

  it('skips templates with branches', () => {
    expect(run('3.4', 'backend b', '{% if old %}', `    ${HTTPCHK}`, '{% endif %}')).toEqual([]);
  });

  it('ignores overlong addresses', () => {
    expect(run('3.4', ...server(`${'a'.repeat(100_000)}:80/x`))).toEqual([]);
  });
});

it('bundled snippets do not use any of it', () => {
  const file = path.join(__dirname, '../../snippets/haproxy.json');
  const snippets = Object.values(JSON.parse(readFileSync(file, 'utf8')) as Record<string, { body: string | string[] }>);
  const text = snippets.flatMap(({ body }) => body).map((line) => line.replace(/\$\{\d+[:|]([^},|]*)[^}]*\}/g, '$1'));
  expect(text).toContain('    option httpchk GET /health HTTP/1.1');
  expect(run('3.5', ...text)).toEqual([]);
});
