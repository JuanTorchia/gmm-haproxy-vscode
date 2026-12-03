import { Diagnostic, DiagnosticSeverity } from 'vscode-languageserver/node';
import { SourceRange } from '../../parser/ast';
import { toRange } from '../rules/shared';

/** Certificate rule IDs, shared with gmm-nginx-vscode (see docs/certificates.md). */
export const CERT_RULES = {
  expired: 'cert-expired',
  expiring: 'cert-expiring',
  keyMismatch: 'cert-key-mismatch',
  keyUnverifiable: 'cert-key-unverifiable',
  nameMismatch: 'cert-name-mismatch',
  chainOrder: 'cert-chain-order',
  chainIncomplete: 'cert-chain-incomplete',
} as const;

export type CertRuleId = (typeof CERT_RULES)[keyof typeof CERT_RULES];

const SEVERITY: Readonly<Record<CertRuleId, DiagnosticSeverity>> = {
  'cert-expired': DiagnosticSeverity.Warning,
  'cert-expiring': DiagnosticSeverity.Warning,
  'cert-key-mismatch': DiagnosticSeverity.Error,
  'cert-key-unverifiable': DiagnosticSeverity.Information,
  'cert-name-mismatch': DiagnosticSeverity.Warning,
  'cert-chain-order': DiagnosticSeverity.Information,
  'cert-chain-incomplete': DiagnosticSeverity.Information,
};

/**
 * @param code - Rule ID.
 * @param range - Path argument to underline.
 * @param message - What is wrong and how to fix it.
 * @returns The diagnostic, with the rule ID as `code` and the rule's severity.
 */
export function certDiagnostic(code: CertRuleId, range: SourceRange, message: string): Diagnostic {
  return { severity: SEVERITY[code], range: toRange(range), message, source: 'haproxy', code };
}
