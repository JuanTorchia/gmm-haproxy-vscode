import { describe, expect, it } from '@jest/globals';
import { HaproxyParser } from '../../server/src/parser/parser';
import { VersionRegistry } from '../../server/src/registry/versionRegistry';
import { ValidationOptions, ValidationProvider } from '../../server/src/validation/validator';
import { Diagnostic, DiagnosticSeverity } from '../__mocks__/vscode-languageserver';

const DEFAULTS = ['defaults', '    mode http', '    timeout connect 5s', '    timeout client 5s', '    timeout server 5s'];

/** Undefined references in a config, with the text each one underlines. */
function undefinedNames(lines: readonly string[], head: readonly string[] = DEFAULTS, options: ValidationOptions = {}): { severity?: number; text: string; message: string }[] {
  const all = [...head, ...lines];
  const doc = new HaproxyParser().parse(all.join('\n'), 'file:///haproxy.cfg');
  const diagnostics = new ValidationProvider(new VersionRegistry(), '3.4', options).validate(doc) as Diagnostic[];
  return diagnostics.filter((d) => d.message.includes('does not load the config')).map(({ severity, range, message }) => ({
    severity, message, text: all[range.start.line]?.slice(range.start.character, range.end.character) ?? '',
  }));
}

const backend = (...lines: string[]): string[] => ['backend b', ...lines.map((l) => `    ${l}`)];
const ALERT = ['email-alert from a@b', 'email-alert to a@b'];

describe('references to names nothing defines', () => {
  it.each([
    ['server', ['server s app:80 resolvers dns'], 'dns', "Resolvers section 'dns' is not defined"],
    ['stick-table peers', ['stick-table type ip size 1m peers mesh'], 'mesh', "Peers section 'mesh' is not defined"],
    ['email-alert', ['email-alert mailers ops', ...ALERT], 'ops', "Mailers section 'ops' is not defined"],
    ['http_auth()', ['http-request auth if !{ http_auth(admins) }'], 'admins', "Userlist section 'admins' is not defined"],
    ['track-sc', ['http-request track-sc0 src table abuse'], 'abuse', "Stick table 'abuse' is not defined"],
    ['a converter', ['http-request deny if { src,table_gpc0(abuse) gt 5 }'], 'abuse', "Stick table 'abuse' is not defined"],
    ['a counter with an index', ['http-request deny if { sc1_clr_gpc(0,abuse) gt 5 }'], 'abuse', "Stick table 'abuse' is not defined"],
    ['a peers table', ['http-request track-sc0 src table mesh/abuse'], 'mesh/abuse', "Stick table 'mesh/abuse' is not defined"],
    ['errorfiles', ['errorfiles site 503'], 'site', "HTTP errors section 'site' is not defined"],
    ['track', ['server s app:80 track other/web'], 'other/web', "Server 'web' is not defined in backend 'other'"],
  ])('warns about %s', (_, lines, text, message) => {
    expect(undefinedNames(backend(...lines))).toEqual([{ severity: DiagnosticSeverity.Warning, text, message: expect.stringContaining(message) }]);
  });

  it('is an error when the backend of a tracked server is in the file', () => {
    expect(undefinedNames(backend('server s app:80 track web'))).toEqual([expect.objectContaining({ severity: DiagnosticSeverity.Error, text: 'web' })]);
  });

  it('says that the proxy has no stick table', () => {
    expect(undefinedNames(['frontend f', '    http-request track-sc0 src table b', ...backend()])[0]?.message)
      .toBe("backend 'b' has no stick table, so HAProxy does not load the config. Add a 'stick-table' line to it.");
  });

  it('suggests the name that differs only in case', () => {
    expect(undefinedNames(['resolvers DNS', ...backend('server s app:80 resolvers dns')])[0]?.message).toContain("did you mean 'DNS'?");
  });

  it('reports a line of a defaults section once, however many proxies inherit it', () => {
    expect(undefinedNames(['backend a', 'backend b', 'backend c'], [...DEFAULTS, '    errorfiles site'])).toHaveLength(1);
  });
});

describe('references that are not reported', () => {
  const REFERENCES = backend(
    'server s app:80 resolvers dns track other/web', 'stick-table type ip size 1m peers mesh', 'email-alert mailers ops', ...ALERT,
    'http-request auth if !{ http_auth(admins) }', 'http-request track-sc0 src table abuse', 'errorfiles site');

  it('in a file with neither global nor defaults, which is part of a larger config', () => {
    expect(undefinedNames(REFERENCES, [])).toEqual([]);
    expect(undefinedNames(REFERENCES)).toHaveLength(7);
  });

  it('in a Kubernetes snippet, or a template with branches or whole sections left out', () => {
    expect(undefinedNames(REFERENCES, DEFAULTS, { fragment: true })).toEqual([]);
    expect(undefinedNames([...REFERENCES, '    {% if x %}'])).toEqual([]);
    expect(undefinedNames([...REFERENCES, '{{ extra_sections }}'])).toEqual([]);
    expect(undefinedNames(REFERENCES, ['{{ extra_sections }}', ...DEFAULTS])).toEqual([]);
  });

  it.each(['"$NAME"', '"${NAME}"', 'pre-"${NAME}"', '{{ name }}', '<name>', '@NAME@', '%[var(txn.x)]'])('when the name is %s', (name) => {
    expect(undefinedNames(backend(
      `server s app:80 resolvers ${name}`, `stick-table type ip size 1m peers ${name}`, `email-alert mailers ${name}`, ...ALERT,
      `http-request track-sc0 src table ${name}`, `errorfiles ${name}`, `acl a http_auth(${name})`, `acl c src,table_gpc0(${name}) gt 1`,
      `server t app:80 track ${name}`, `server u app:80 track ${name}/web`, `server v app:80 track b/${name}`))).toEqual([]);
  });

  it('when a section of that kind has a name set by a variable', () => {
    expect(undefinedNames(['resolvers "${DNS}"', ...backend('server s app:80 resolvers dns')])).toEqual([]);
    expect(undefinedNames(['backend "${B}"', '    stick-table type ip size 1m', ...backend('http-request track-sc0 src table abuse')])).toEqual([]);
    expect(undefinedNames(backend('server "${S}" app:80', 'server t app:80 track web'))).toEqual([]);
  });

  it('when the definition or the reference is inside .if', () => {
    expect(undefinedNames(['.if defined(X)', 'resolvers dns', '.endif', ...backend('server s app:80 resolvers dns')])).toEqual([]);
    expect(undefinedNames(backend('.if defined(X)', 'server s app:80 resolvers dns', 'disabled', '.endif'))).toEqual([]);
  });

  it('for the resolvers section HAProxy creates itself', () => {
    expect(undefinedNames(backend('server s app:80 resolvers default'))).toEqual([]);
  });
});
