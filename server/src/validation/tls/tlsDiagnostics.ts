import { Diagnostic, DiagnosticSeverity } from 'vscode-languageserver/node';
import { SourceRange } from '../../parser/ast';
import { toRange } from '../rules/shared';

/** TLS lint rule IDs, shared with gmm-nginx-vscode (see docs/tls-lint.md). */
export const TLS_RULES = {
  weakProtocol: 'tls-weak-protocol',
  protocolNotInProfile: 'tls-protocol-not-in-profile',
  weakCipher: 'tls-weak-cipher',
  cipherNotInProfile: 'tls-cipher-not-in-profile',
  hstsMissing: 'tls-hsts-missing',
  hstsShortMaxAge: 'tls-hsts-short-max-age',
  ocspNoResolver: 'tls-ocsp-no-resolver',
  preferServerCiphers: 'tls-prefer-server-ciphers',
  weakDhparam: 'tls-weak-dhparam',
  sessionTickets: 'tls-session-tickets',
} as const;

export type TlsRuleId = (typeof TLS_RULES)[keyof typeof TLS_RULES];

/** Every TLS rule ID, in documentation order. */
export const TLS_RULE_IDS: readonly TlsRuleId[] = Object.values(TLS_RULES);

const SEVERITY: Readonly<Record<TlsRuleId, DiagnosticSeverity>> = {
  'tls-weak-protocol': DiagnosticSeverity.Warning,
  'tls-protocol-not-in-profile': DiagnosticSeverity.Information,
  'tls-weak-cipher': DiagnosticSeverity.Warning,
  'tls-cipher-not-in-profile': DiagnosticSeverity.Information,
  'tls-hsts-missing': DiagnosticSeverity.Information,
  'tls-hsts-short-max-age': DiagnosticSeverity.Information,
  'tls-ocsp-no-resolver': DiagnosticSeverity.Warning,
  'tls-prefer-server-ciphers': DiagnosticSeverity.Information,
  'tls-weak-dhparam': DiagnosticSeverity.Warning,
  'tls-session-tickets': DiagnosticSeverity.Information,
};

/** A safe single-range replacement carried in `Diagnostic.data` and turned into a quick fix. */
export interface TextFix {
  readonly title: string;
  /** Replaces the diagnostic's own range. */
  readonly newText: string;
}

/**
 * @param value - `Diagnostic.data` as sent back by the client.
 * @returns Whether it is a {@link TextFix}.
 */
export function isTextFix(value: unknown): value is TextFix {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return typeof candidate.title === 'string' && typeof candidate.newText === 'string';
}

/**
 * Builds a TLS lint diagnostic with its rule ID as `code` and the severity fixed by the rule.
 *
 * @param code - Rule ID.
 * @param range - Source range to underline; a fix replaces exactly this range.
 * @param message - What is wrong and how to fix it.
 * @param fix - Optional safe replacement for the range.
 * @returns The diagnostic.
 */
export function tlsDiagnostic(code: TlsRuleId, range: SourceRange, message: string, fix?: TextFix): Diagnostic {
  const diagnostic: Diagnostic = { severity: SEVERITY[code], range: toRange(range), message, source: 'haproxy', code };
  return fix ? { ...diagnostic, data: fix } : diagnostic;
}
