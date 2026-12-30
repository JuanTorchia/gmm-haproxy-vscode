import { it } from '@jest/globals';
import { VersionRegistry } from '../../server/src/registry/versionRegistry';
import { nameRules } from '../../server/src/validation/rules/nameRules';
import { Diagnostic, DiagnosticSeverity } from '../__mocks__/vscode-languageserver';
import { linesOf, parseLines } from './lintHelpers';

const registry = new VersionRegistry();
const KNOWN_VERSIONS = registry.getKnownVersions();
const { Error: ERROR, Warning: WARNING } = DiagnosticSeverity;
const FRONTEND = ['frontend app', '    bind :8080'];
const BACKEND = ['backend app', '    server s1 127.0.0.1:80'];
const LISTEN = ['listen app', '    bind :8081'];
const DEFAULTS = ['defaults app', '    mode http'];

function run(version: string, ...lines: string[]): Diagnostic[] {
  return nameRules(parseLines(...lines), registry, version, false) as Diagnostic[];
}

/** Severity of the only diagnostic per version, or `undefined` where nothing is reported. */
function severities(...lines: string[]): (number | undefined)[] {
  return KNOWN_VERSIONS.map((version) => {
    const diags = run(version, ...lines);
    expect(diags.length).toBeLessThanOrEqual(1);
    return diags[0]?.severity;
  });
}

const expected = (severity: (version: string) => number | undefined): (number | undefined)[] => KNOWN_VERSIONS.map(severity);
const ALWAYS = expected(() => ERROR);
const NEVER = expected(() => undefined);
/** Silent up to 3.0, a warning in 3.1 and 3.2, an error from 3.3 on. */
const ANNOUNCED = expected((v) => (registry.compareVersions(v, '3.3') >= 0 ? ERROR : registry.compareVersions(v, '3.1') >= 0 ? WARNING : undefined));
const SINCE_3_1 = expected((v) => (registry.compareVersions(v, '3.1') >= 0 ? ERROR : undefined));

describe('proxies that share a name', () => {
  it.each([
    ['frontend then backend', [...FRONTEND, ...BACKEND]],
    ['backend then frontend', [...BACKEND, ...FRONTEND]],
    ['defaults then frontend', [...DEFAULTS, ...FRONTEND]],
    ['defaults then listen', [...DEFAULTS, ...LISTEN]],
    ['backend then defaults', [...BACKEND, ...DEFAULTS]],
  ])('%s: warning in 3.1 and 3.2, error from 3.3', (_, lines) => {
    expect(severities(...lines)).toEqual(ANNOUNCED);
  });

  it.each([
    ['two backends', [...BACKEND, ...BACKEND]],
    ['two frontends', [...FRONTEND, ...FRONTEND]],
    ['two listen', [...LISTEN, ...LISTEN]],
    ['listen then backend', [...LISTEN, ...BACKEND]],
    ['frontend then listen', [...FRONTEND, ...LISTEN]],
  ])('%s: error in every version', (_, lines) => {
    expect(severities(...lines)).toEqual(ALWAYS);
  });

  it('accepts a listen after a backend of the same name before 3.1', () => {
    expect(severities(...BACKEND, ...LISTEN)).toEqual(SINCE_3_1);
  });

  it('names both sections and links to the first one', () => {
    const [warning] = run('3.2', ...FRONTEND, ...BACKEND);
    expect(warning?.message).toBe(
      "backend 'app' has the same name as frontend 'app' on line 1. HAProxy warns about it, and 3.3 and later do not load the config. Rename one of them.");
    expect(warning?.range).toEqual({ start: { line: 2, character: 8 }, end: { line: 2, character: 11 } });
    expect((warning as unknown as { relatedInformation: { location: { range: { start: { line: number } } } }[] })
      .relatedInformation[0]?.location.range.start.line).toBe(0);
  });

  it.each([
    ['names that differ in case', [...FRONTEND, 'backend App']],
    ['sections outside the proxy namespace', [...BACKEND, 'peers app', 'resolvers app', 'cache app', 'userlist app']],
    ['unnamed defaults', ['defaults', '    mode http', 'defaults', '    mode tcp']],
    ['names set by a variable', ['frontend "$APP"', 'backend "$APP"']],
    ['a placeholder of a template', ['frontend {{ name }}', 'backend {{ name }}']],
    ['branches of an .if block', ['.if defined(BLUE)', ...BACKEND, '.else', ...BACKEND, '.endif']],
    ['a section an .if block may skip', [...BACKEND, '.if defined(BLUE)', ...BACKEND, '.endif']],
    ['branches of a template', ['{% if blue %}', ...BACKEND, '{% else %}', ...BACKEND, '{% endif %}']],
  ])('accepts %s', (_, lines) => {
    expect(severities(...lines)).toEqual(NEVER);
  });

  it('checks again after the .if block ends', () => {
    expect(linesOf(run('3.4', '.if defined(BLUE)', 'backend other', '.endif', ...FRONTEND, ...BACKEND))).toEqual([6]);
  });
});

describe('defaults that share a name', () => {
  const TWO = [...DEFAULTS, ...DEFAULTS];

  it('accepts them while no proxy has to choose', () => {
    expect(severities(...TWO, 'backend b')).toEqual(NEVER);
  });

  it('reports a from that matches both', () => {
    const lines = [...TWO, 'backend b from app'];
    expect(severities(...lines)).toEqual(ALWAYS);
    expect(run('3.2', ...lines)[0]?.message).toMatch(/'from app' is ambiguous: defaults 'app' is defined on lines 1 and 3/);
  });

  it('reports the redefinition of one already used through from since 3.1', () => {
    const lines = [...DEFAULTS, 'backend b from app', ...DEFAULTS];
    expect(severities(...lines)).toEqual(SINCE_3_1);
    expect(linesOf(run('3.2', ...lines))).toEqual([4]);
  });
});

describe('servers that share a name', () => {
  const servers = (...lines: string[]): string[] => ['backend b', ...lines.map((l) => `    ${l}`)];

  it.each([
    ['two servers', servers('server s 10.0.0.1:80', 'server s 10.0.0.2:80')],
    ['a disabled server', servers('server s 10.0.0.1:80', 'server s 10.0.0.2:80 disabled')],
    ['a server and a template', servers('server s2 10.0.0.1:80', 'server-template s 3 app.local:80')],
    ['a template range and a server', servers('server-template s 5-7 app.local:80', 'server s6 10.0.0.1:80')],
  ])('%s: error in every version', (_, lines) => {
    expect(severities(...lines)).toEqual(ALWAYS);
  });

  it.each([
    ['on the first', servers('server s 10.0.0.1:80 id 5', 'server s 10.0.0.2:80')],
    ['on the second', servers('server s 10.0.0.1:80', 'server s 10.0.0.2:80 id 6')],
  ])('an explicit id %s only delays the error to 3.3', (_, lines) => {
    expect(severities(...lines)).toEqual(ANNOUNCED);
  });

  it.each([
    ['names that differ in case', servers('server s 10.0.0.1:80', 'server S 10.0.0.2:80')],
    ['the same name in another backend', [...servers('server s 10.0.0.1:80'), 'backend c', '    server s 10.0.0.1:80']],
    ['numbers outside the template', servers('server s0 10.0.0.1:80', 'server s4 10.0.0.1:80', 'server s01 10.0.0.1:80', 'server-template s 3 app.local:80')],
    ['branches of an .if block', servers('.if defined(BLUE)', 'server s 10.0.0.1:80', '.else', 'server s 10.0.0.2:80', '.endif')],
    ['names set by a variable', servers('server "$NAME" 10.0.0.1:80', 'server "$NAME" 10.0.0.2:80')],
  ])('accepts %s', (_, lines) => {
    expect(severities(...lines)).toEqual(NEVER);
  });

  it('reports each repeated line once, against the first definition', () => {
    const diags = run('3.2', ...servers('server s 10.0.0.1:80', 'server s 10.0.0.2:80', 'server s 10.0.0.3:80'));
    expect(linesOf(diags)).toEqual([3, 4]);
    expect(diags[1]?.message).toBe("Server 's' is already defined on line 2 of this section. HAProxy does not load the config. Give each server its own name.");
  });
});
