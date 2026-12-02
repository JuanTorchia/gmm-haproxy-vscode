import { unreachableBackendRule } from '../../server/src/validation/rules/unreachableBackendRule';
import { Diagnostic, DiagnosticSeverity } from '../__mocks__/vscode-languageserver';
import { linesOf, parseLines } from './lintHelpers';

function lint(...lines: string[]): Diagnostic[] {
  return unreachableBackendRule(parseLines(...lines)) as Diagnostic[];
}

describe('unreachableBackendRule', () => {
  it('warns about use_backend after an unconditional use_backend', () => {
    const diags = lint(
      'frontend fe',
      '    use_backend letsencrypt if { path_beg /.well-known/acme-challenge/ }',
      '    use_backend app',
      '    use_backend api if { path_beg /api }',
    );
    expect(linesOf(diags)).toEqual([4]);
    expect(diags[0]?.severity).toBe(DiagnosticSeverity.Warning);
    expect(diags[0]?.message).toMatch(/can never match: 'use_backend app' on line 3/);
  });

  it('reports a default_backend made dead by an unconditional use_backend as information', () => {
    const diags = lint(
      'listen ln',
      '    default_backend fallback',
      '    use_backend app',
    );
    expect(linesOf(diags)).toEqual([2]);
    expect(diags[0]?.severity).toBe(DiagnosticSeverity.Information);
  });

  it('does not report rules written before the catch-all', () => {
    expect(lint(
      'frontend fe',
      '    use_backend api if { path_beg /api }',
      '    use_backend app',
    )).toEqual([]);
  });

  it('treats unless as a condition', () => {
    expect(lint(
      'frontend fe',
      '    use_backend app unless { path_beg /api }',
      '    use_backend api',
    )).toEqual([]);
  });

  it('ignores a dynamic unconditional use_backend', () => {
    expect(lint(
      'frontend fe',
      '    use_backend %[req.hdr(host),lower,map(/etc/haproxy/hosts.map)]',
      '    use_backend api if { path_beg /api }',
      '    default_backend app',
    )).toEqual([]);
  });

  it('does not compare overlapping conditions', () => {
    expect(lint(
      'frontend fe',
      '    use_backend a if { path_beg / }',
      '    use_backend b if { path_beg /api }',
    )).toEqual([]);
  });
});
