/**
 * IDs of the validation rules, published as `Diagnostic.code`. The TLS (`tls-*`) and
 * certificate (`cert-*`) rules declare theirs next to their severities.
 *
 * Suppression comments and "Report false positive" use them, so an ID stays the same once
 * released. They are fixed strings: never build one from config content.
 */
export const RULE_IDS = [
  'version-eol',
  'line-continuation',
  'directive-outside-section',
  'unknown-directive',
  'unavailable-directive',
  'removed-directive',
  'deprecated-directive',
  'wrong-section',
  'ignored-directive',
  'mode-conflict',
  'unknown-action',
  'unavailable-action',
  'invalid-action',
  'deprecated-action',
  'stick-counter-limit',
  'missing-argument',
  'extra-argument',
  'timeout-format',
  'timeout-no-unit',
  'port-range',
  'update-unknown-keyword',
  'update-missing-value',
  'update-missing-keyword',
  'update-exclusive-keywords',
  'duplicate-proxy',
  'duplicate-server',
  'ambiguous-defaults',
  'redefined-defaults',
  'mixed-defaults-use',
  'undefined-acl',
  'undefined-backend',
  'undefined-cache',
  'undefined-defaults',
  'undefined-server',
  'unused-acl',
  'unused-backend',
  'unused-default-backend',
  'unused-defaults',
  'unreachable-backend',
  'rule-order',
  'missing-timeout',
  'missing-file',
] as const;

/** ID of a validation rule. */
export type RuleId = (typeof RULE_IDS)[number];
