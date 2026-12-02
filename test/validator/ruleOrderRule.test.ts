import { ruleOrderRule } from '../../server/src/validation/rules/ruleOrderRule';
import { Diagnostic, DiagnosticSeverity } from '../__mocks__/vscode-languageserver';
import { linesOf, parseLines } from './lintHelpers';

function lint(...lines: string[]): Diagnostic[] {
  return ruleOrderRule(parseLines(...lines)) as Diagnostic[];
}

describe('ruleOrderRule', () => {
  it('warns about http-request written after redirect', () => {
    const diags = lint(
      'frontend fe',
      '    redirect scheme https if !{ ssl_fc }',
      '    http-request set-header X-Proto https',
    );
    expect(linesOf(diags)).toEqual([3]);
    expect(diags[0]?.severity).toBe(DiagnosticSeverity.Warning);
    expect(diags[0]?.message).toMatch(/after the 'redirect' rule on line 2.*runs it first/);
    expect(diags[0]?.relatedInformation?.[0]?.location.range.start.line).toBe(1);
  });

  it('warns about http-request written after use_backend', () => {
    const diags = lint(
      'frontend fe',
      '    use_backend api if { path_beg /api }',
      '    http-request deny if { src 10.0.0.0/8 }',
    );
    expect(diags[0]?.message).toMatch(/after the 'use_backend' rule on line 2/);
  });

  it('names the earliest-evaluated later rule, as HAProxy does', () => {
    const diags = lint(
      'frontend fe',
      '    use_backend api if { path_beg /api }',
      '    redirect prefix /new if { path_beg /old }',
      '    http-request deny if { src 10.0.0.0/8 }',
    );
    expect(linesOf(diags)).toEqual([3, 4]);
    expect(diags[1]?.message).toMatch(/after the 'redirect' rule on line 3/);
  });

  it('warns about tcp-request content written after http-request', () => {
    const diags = lint(
      'frontend fe',
      '    http-request deny if { path_beg /admin }',
      '    tcp-request content accept if { req_ssl_hello_type 1 }',
    );
    expect(diags[0]?.message).toMatch(/'tcp-request content' is written after the 'http-request'/);
  });

  it('accepts rules written in evaluation order', () => {
    expect(lint(
      'frontend fe',
      '    tcp-request inspect-delay 5s',
      '    tcp-request connection accept if { src 10.0.0.0/8 }',
      '    tcp-request content accept if { req_ssl_hello_type 1 }',
      '    http-request set-header X-Proto https',
      '    redirect scheme https if !{ ssl_fc }',
      '    use_backend api if { path_beg /api }',
      '    default_backend app',
    )).toEqual([]);
  });

  it('ignores http-response and directives that are not ordered rules', () => {
    expect(lint(
      'backend app',
      '    use-server s1 if { path_beg /a }',
      '    http-response set-header X-A 1',
      '    tcp-request inspect-delay 5s',
      '    server s1 10.0.0.1:80',
    )).toEqual([]);
  });

  it('does not compare rules across sections', () => {
    expect(lint(
      'frontend fe',
      '    use_backend app',
      'backend app',
      '    http-request set-header X-A 1',
    )).toEqual([]);
  });
});
