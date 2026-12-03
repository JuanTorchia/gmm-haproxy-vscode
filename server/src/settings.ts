import { DEFAULT_LINT_TOGGLES, LintToggles } from './validation/validator';
import { DEFAULT_TLS_LINT, TlsLintSettings } from './validation/tls/tlsLint';
import { isTlsProfileName } from './registry/tlsProfiles';

/** Server-side settings mirroring the contributes.configuration entries. */
export interface ServerSettings {
  version: string;
  validationEnabled: boolean;
  completionEnabled: boolean;
  /** Per-rule lint switches, read from `haproxy.validate.<rule>`. */
  lint: LintToggles;
  /** TLS lint, read from `haproxy.tls.*`. */
  tls: TlsLintSettings;
}

export const DEFAULT_SETTINGS: ServerSettings = {
  version: '3.2',
  validationEnabled: true,
  completionEnabled: true,
  lint: DEFAULT_LINT_TOGGLES,
  tls: DEFAULT_TLS_LINT,
};

/** Normalize raw LSP configuration into server settings. */
export function parseServerSettings(config: unknown): ServerSettings {
  if (!isRecord(config)) return { ...DEFAULT_SETTINGS };

  return {
    version: readString(config, 'version') ?? DEFAULT_SETTINGS.version,
    validationEnabled:
      readNestedBoolean(config, 'validate', 'enable') ??
      readBoolean(config, 'validate.enable') ??
      DEFAULT_SETTINGS.validationEnabled,
    completionEnabled:
      readNestedBoolean(config, 'completion', 'enable') ??
      readBoolean(config, 'completion.enable') ??
      DEFAULT_SETTINGS.completionEnabled,
    lint: parseLintToggles(config),
    tls: parseTlsLint(config),
  };
}

function parseTlsLint(config: Record<string, unknown>): TlsLintSettings {
  const tls = isRecord(config.tls) ? config.tls : {};
  const lint = isRecord(tls.lint) ? tls.lint : {};
  const profile = tls.profile ?? config['tls.profile'];
  const disabled = lint.disabledRules ?? config['tls.lint.disabledRules'];
  return {
    enabled: readBoolean(lint, 'enable') ?? readBoolean(config, 'tls.lint.enable') ?? DEFAULT_TLS_LINT.enabled,
    profile: isTlsProfileName(profile) ? profile : DEFAULT_TLS_LINT.profile,
    disabledRules: Array.isArray(disabled)
      ? disabled.filter((id): id is string => typeof id === 'string')
      : DEFAULT_TLS_LINT.disabledRules,
  };
}

function parseLintToggles(config: Record<string, unknown>): LintToggles {
  const read = (key: keyof LintToggles): boolean =>
    readNestedBoolean(config, 'validate', key) ??
    readBoolean(config, `validate.${key}`) ??
    DEFAULT_LINT_TOGGLES[key];
  return {
    ruleOrder: read('ruleOrder'),
    unreachableBackends: read('unreachableBackends'),
    unusedAcls: read('unusedAcls'),
    missingTimeouts: read('missingTimeouts'),
    missingFiles: read('missingFiles'),
  };
}

function readString(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === 'string' ? value : undefined;
}

function readBoolean(record: Record<string, unknown>, key: string): boolean | undefined {
  const value = record[key];
  return typeof value === 'boolean' ? value : undefined;
}

function readNestedBoolean(
  record: Record<string, unknown>,
  parentKey: string,
  childKey: string
): boolean | undefined {
  const parent = record[parentKey];
  if (!isRecord(parent)) return undefined;
  return readBoolean(parent, childKey);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
