import { unusedAclRule } from '../../server/src/validation/rules/unusedAclRule';
import { Diagnostic, DiagnosticSeverity, DiagnosticTag } from '../__mocks__/vscode-languageserver';
import { linesOf, parseLines } from './lintHelpers';

function lint(...lines: string[]): Diagnostic[] {
  return unusedAclRule(parseLines(...lines)) as Diagnostic[];
}

describe('unusedAclRule', () => {
  it('reports an ACL never used in a condition as unnecessary information', () => {
    const diags = lint(
      'frontend fe',
      '    acl is_api path_beg /api',
      '    acl is_old hdr(host) -i old.example.com',
      '    use_backend api if is_api',
    );
    expect(linesOf(diags)).toEqual([3]);
    expect(diags[0]?.severity).toBe(DiagnosticSeverity.Information);
    expect(diags[0]?.tags).toEqual([DiagnosticTag.Unnecessary]);
    expect(diags[0]?.message).toMatch(/ACL 'is_old' is defined but never used/);
  });

  it('counts negated, unless and or-combined usages', () => {
    expect(lint(
      'frontend fe',
      '    acl a src 10.0.0.1',
      '    acl b src 10.0.0.2',
      '    acl c src 10.0.0.3',
      '    http-request deny unless !a || b',
      '    use_backend x if c or a',
    )).toEqual([]);
  });

  it('counts usage through the acl() sample fetch', () => {
    expect(lint(
      'frontend fe',
      '    acl is_api path_beg /api',
      '    acl is_v2 path_beg /v2',
      '    http-request set-var(txn.route) bool(true) if { acl(is_api,is_v2) }',
    )).toEqual([]);
  });

  it('accepts ACL names containing colons and dots', () => {
    expect(lint(
      'frontend fe',
      '    acl host:api.v1 hdr(host) -i api.example.com',
      '    use_backend api if host:api.v1',
    )).toEqual([]);
  });

  it('reports each ACL once even when defined on several lines', () => {
    expect(linesOf(lint(
      'backend be',
      '    acl bad src 10.0.0.1',
      '    acl bad src 10.0.0.2',
    ))).toEqual([2]);
  });

  it('checks usage per section', () => {
    expect(linesOf(lint(
      'frontend fe',
      '    acl shared path_beg /x',
      'backend be',
      '    http-request deny if shared',
    ))).toEqual([2]);
  });
});
