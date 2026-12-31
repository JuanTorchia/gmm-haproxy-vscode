import { REPOSITORY_URL } from './githubLinks';

/** Command behind the "Report false positive" quick fix. */
export const REPORT_FALSE_POSITIVE_COMMAND = 'haproxy.reportFalsePositive';

/** Issue form the report opens; its field IDs are the query parameters below. */
export const FALSE_POSITIVE_TEMPLATE = 'false_positive.yml';

/** `Diagnostic.source` of the bundled language server. */
const OWN_SOURCES: ReadonlySet<string> = new Set(['haproxy', 'haproxy-kubernetes-ingress']);

const RULE_ID = /^[a-z][a-z0-9-]{0,79}$/;
const PRODUCT_VERSION = /^\d{1,3}\.\d{1,3}$/;
const UNKNOWN = 'unknown';

/** The parts of a diagnostic needed to tell which rule produced it. */
export interface ReportableDiagnostic {
  readonly source?: string;
  readonly code?: unknown;
}

/** Everything a report sends to GitHub. */
export interface FalsePositiveReport {
  readonly ruleId: string;
  readonly extensionVersion: string;
  readonly haproxyVersion: string;
}

/**
 * @param value - Candidate rule ID.
 * @returns Whether it has the shape of a rule ID: lowercase words joined by hyphens, so no path, address or free text.
 */
export function isRuleId(value: unknown): value is string {
  return typeof value === 'string' && RULE_ID.test(value);
}

/**
 * Groups this extension's diagnostics by rule, so each rule is offered once.
 *
 * @param diagnostics - Diagnostics at the cursor, from any extension.
 * @returns Diagnostics per rule ID, in the order given.
 */
export function groupByRule<T extends ReportableDiagnostic>(diagnostics: readonly T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const diagnostic of diagnostics) {
    const { source, code } = diagnostic;
    if (source === undefined || !OWN_SOURCES.has(source) || !isRuleId(code)) continue;
    groups.set(code, [...(groups.get(code) ?? []), diagnostic]);
  }
  return groups;
}

/**
 * Builds the address of a new issue with the rule and the two versions filled in.
 *
 * @param report - Rule and versions. A `haproxy.version` that is not a version is sent as `unknown`,
 *   because the setting accepts any text.
 * @returns The GitHub URL.
 */
export function falsePositiveUrl({ ruleId, extensionVersion, haproxyVersion }: FalsePositiveReport): string {
  const query = [
    ['template', FALSE_POSITIVE_TEMPLATE],
    ['title', `False positive: ${ruleId}`],
    ['rule', ruleId],
    ['extension-version', extensionVersion],
    ['haproxy-version', PRODUCT_VERSION.test(haproxyVersion) ? haproxyVersion : UNKNOWN],
  ];
  return `${REPOSITORY_URL}/issues/new?${query.map(([key, value]) => `${key}=${encodeURIComponent(value ?? '')}`).join('&')}`;
}
