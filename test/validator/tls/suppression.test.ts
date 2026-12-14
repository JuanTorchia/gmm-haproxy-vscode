import { applySuppressions, collectSuppressions } from '../../../server/src/validation/suppression';
import { Diagnostic, DiagnosticSeverity } from '../../__mocks__/vscode-languageserver';

function diag(line: number, code?: string): Diagnostic {
  return {
    severity: DiagnosticSeverity.Warning,
    range: { start: { line, character: 4 }, end: { line, character: 10 } },
    message: 'm',
    code,
  };
}

describe('suppression comments', () => {
  const text = [
    'global',
    '    # gmm-lint-disable-next-line tls-weak-protocol',
    '    ssl-default-bind-options ssl-min-ver TLSv1.0 # gmm-lint-disable-line tls-session-tickets, tls-prefer-server-ciphers',
    '    tune.ssl.default-dh-param 1024  # gmm-lint-disable-line',
    '    # gmm-lint-disable-next-line',
    '    maxconn 10',
  ].join('\n');

  it('collects next-line and same-line comments, with and without IDs', () => {
    const suppressions = collectSuppressions(text);
    expect([...(suppressions.get(2) ?? [])].sort()).toEqual(['tls-prefer-server-ciphers', 'tls-session-tickets', 'tls-weak-protocol']);
    expect(suppressions.get(3)?.size).toBe(0);
    expect(suppressions.get(5)?.size).toBe(0);
  });

  it('drops only the listed rules on a line', () => {
    const kept = applySuppressions([diag(2, 'tls-weak-protocol'), diag(2, 'tls-weak-cipher'), diag(2)], text);
    expect(kept.map((d) => d.code)).toEqual(['tls-weak-cipher', undefined]);
  });

  it('drops every diagnostic on a line suppressed without IDs', () => {
    expect(applySuppressions([diag(3, 'tls-weak-dhparam'), diag(3), diag(5), diag(0)], text)).toEqual([diag(0)]);
  });

  it('ignores quoted and escaped hashes before a real suppression comment', () => {
    const input = [
      'log-format "\\# gmm-lint-disable-line all "',
      'log-format foo\\# gmm-lint-disable-line',
      'log-format "# gmm-lint-disable-line wrong " # gmm-lint-disable-line right',
    ].join('\n');
    expect(collectSuppressions(input)).toEqual(new Map([[2, new Set(['right'])]]));
  });

  it('leaves documents without comments untouched', () => {
    expect(applySuppressions([diag(1, 'x')], 'global\n    maxconn 1')).toEqual([diag(1, 'x')]);
  });
});
