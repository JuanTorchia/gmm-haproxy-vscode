import { it } from '@jest/globals';
import { VersionRegistry } from '../../server/src/registry/versionRegistry';
import { undefinedAclRule } from '../../server/src/validation/rules/undefinedAclRule';
import { ValidationProvider } from '../../server/src/validation/validator';
import { Diagnostic, DiagnosticSeverity } from '../__mocks__/vscode-languageserver';
import { linesOf, parseLines } from './lintHelpers';

/** Diagnostics for directives of one frontend. */
function lint(...directives: string[]): Diagnostic[] {
  return undefinedAclRule(parseLines('frontend fe', ...directives.map((d) => `    ${d}`))) as Diagnostic[];
}

/** The text each diagnostic underlines. */
function names(...directives: string[]): string[] {
  return lint(...directives).map(({ range }) => `    ${directives[range.start.line - 1]}`.slice(range.start.character, range.end.character));
}

describe('undefinedAclRule', () => {
  it('reports use_backend with an ACL nothing declares', () => {
    const [diagnostic] = lint('use_backend api if is_api');
    expect(diagnostic?.severity).toBe(DiagnosticSeverity.Error);
    expect(diagnostic?.message).toBe(
      "ACL 'is_api' is not declared in this section, so HAProxy does not load the config. Add 'acl is_api <criterion>' above this line.");
  });

  it.each([
    'http-request deny if g', 'http-request set-header X-A b if g', 'http-response set-header X-A b unless g',
    'http-after-response set-header X-A b if g', 'http-request track-sc0 src table st if g',
    'http-request return status 200 content-type text/plain string ok if g',
    'tcp-request connection reject if g', 'tcp-request content accept if g', 'tcp-response content reject if g',
    'redirect scheme https code 301 if g', 'use-server s1 if g', 'use_backend %[path] if g',
    'stick on src if g', 'stick store-request src table st if g', 'monitor fail if g',
    'stats admin if g', 'stats http-request deny if g', 'force-persist if g', 'ignore-persist unless g',
  ])('checks the condition of: %s', (directive) => {
    expect(names(directive)).toEqual(['g']);
  });

  it('underlines the name without its negation', () => {
    expect(names('acl a path /', 'http-request deny if a !b or ! c || { path /x } !!d')).toEqual(['b', 'c', 'd']);
  });

  it('accepts declared ACLs and words that are not ACLs', () => {
    expect(names(
      'acl a path /', 'acl b:c.d-e src 10.0.0.1',
      'http-request deny if a !b:c.d-e or !{ path_beg if unknown } OR a # note',
      'http-request deny unless a',
    )).toEqual([]);
  });

  it('accepts every ACL HAProxy predefines', () => {
    const predefined = 'TRUE FALSE LOCALHOST HTTP HTTP_1.0 HTTP_1.1 HTTP_2.0 HTTP_3.0 METH_CONNECT METH_DELETE METH_GET METH_HEAD ' +
      'METH_OPTIONS METH_POST METH_PUT METH_TRACE HTTP_URL_ABS HTTP_URL_SLASH HTTP_URL_STAR HTTP_CONTENT RDP_COOKIE REQ_CONTENT WAIT_END';
    expect(names(`http-request deny if ${predefined}`)).toEqual([]);
    expect(names('http-request deny if METH_PATCH')).toEqual(['METH_PATCH']);
  });

  it.each([
    'http-request set-header if x', 'http-request add-header if x', 'http-request replace-header if x y',
    'http-request return status 200 hdr if x', 'http-request return status 200 content-type text/plain string if if TRUE',
    'http-request set-map(f.map) if x', 'capture request header if len 10', 'option httplog if g', 'use_backend if if TRUE',
    'server if 127.0.0.1:80', 'http-check send hdr if x',
  ])('does not take a value for a condition: %s', (directive) => {
    expect(names(directive)).toEqual([]);
  });

  it('says when the ACL is declared further down', () => {
    const [diagnostic] = lint('use_backend api if is_api', 'acl is_api path_beg /api');
    expect(diagnostic?.message).toMatch(/'is_api' is used before its declaration on line 3/);
  });

  it('suggests the name that only differs in case', () => {
    expect(lint('acl is_api path_beg /api', 'use_backend api if IS_API')[0]?.message).toMatch(/did you mean 'is_api'\?/);
    expect(lint('http-request deny if true')[0]?.message).toMatch(/did you mean 'TRUE'\?/);
  });

  it.each(['and', 'AND', '&&'])("explains that '%s' is not an operator", (operator) => {
    const diags = lint('acl a path /', 'acl b path /', `use_backend api if a ${operator} b`);
    expect(diags).toHaveLength(1);
    expect(diags[0]?.message).toMatch(/is not an operator in HAProxy conditions/);
  });

  it('keeps ACLs local to their section, named defaults included', () => {
    expect(linesOf(undefinedAclRule(parseLines(
      'defaults base', '    acl g path /', '    http-request deny if g',
      'frontend a from base', '    http-request deny if g',
      'backend b from base', '    acl g path /', '    http-request deny if g',
      'fcgi-app app', '    set-param A str(x) if g',
    )))).toEqual([5, 10]);
  });

  it('stays quiet where HAProxy may skip the line or the declaration', () => {
    expect(names('.if defined(X)', 'acl g path /', '.endif', 'http-request deny if g')).toEqual([]);
    expect(names('.if defined(X)', 'http-request deny if g', '.endif')).toEqual([]);
    expect(names('acl g path /', '.if defined(X)', 'backend b', '.endif', 'http-request deny if g')).toEqual([]);
  });

  it('stays quiet when a name comes from a variable or a template', () => {
    expect(names('acl "$NAME" path /', 'http-request deny if g')).toEqual([]);
    expect(names('http-request deny if "$NAME"')).toEqual([]);
    expect(names('http-request deny if {{ conditions }}')).toEqual([]);
  });

  it('is skipped for a fragment, whose ACLs may be declared elsewhere', () => {
    const doc = parseLines('backend snippet', '    http-request deny if g');
    const messages = (fragment: boolean): unknown[] => new ValidationProvider(new VersionRegistry(), '3.2', { fragment })
      .validate(doc).map((d) => d.message).filter((m) => /not declared/.test(m as string));
    expect(messages(false)).toHaveLength(1);
    expect(messages(true)).toEqual([]);
  });
});
