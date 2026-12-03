import { Diagnostic } from 'vscode-languageserver/node';
import { HaproxyDocument } from '../../parser/ast';
import { getTlsProfile, TlsProfileName } from '../../registry/tlsProfiles';
import { FileLookup } from '../rules/shared';
import { preferServerCiphersRule, sessionTicketsRule } from './bindFlagRules';
import { cipherRule } from './cipherRule';
import { dhparamRule } from './dhparamRule';
import { hstsRule } from './hstsRule';
import { protocolRule } from './protocolRule';
import { collectTlsEndpoints, TlsRuleContext } from './tlsEndpoints';

/** `haproxy.tls.*` settings. */
export interface TlsLintSettings {
  readonly enabled: boolean;
  readonly profile: TlsProfileName;
  /** Rule IDs that are never reported. */
  readonly disabledRules: readonly string[];
}

export const DEFAULT_TLS_LINT: TlsLintSettings = { enabled: true, profile: 'intermediate', disabledRules: [] };

type TlsRule = (context: TlsRuleContext) => Diagnostic[];

// tls-ocsp-no-resolver has no HAProxy rule: OCSP updates use the httpclient
// resolvers, which default to the system resolver, so there is nothing to miss.
const TLS_RULE_SET: readonly TlsRule[] = [
  protocolRule,
  cipherRule,
  hstsRule,
  preferServerCiphersRule,
  dhparamRule,
  sessionTicketsRule,
];

/**
 * Checks the document's TLS settings against a Mozilla Server Side TLS profile.
 *
 * @param doc - Parsed document.
 * @param settings - Profile and rule switches.
 * @param files - Lookup for files the rules read (DH parameters); optional.
 * @returns TLS diagnostics, each with its rule ID as `code`.
 */
export function tlsLint(doc: HaproxyDocument, settings: TlsLintSettings, files?: FileLookup): Diagnostic[] {
  if (!settings.enabled) return [];
  const context: TlsRuleContext = {
    profile: getTlsProfile(settings.profile),
    endpoints: collectTlsEndpoints(doc),
    sections: doc.sections,
    files,
  };
  const disabled = new Set(settings.disabledRules);
  return TLS_RULE_SET.flatMap((rule) => rule(context)).filter((d) => !disabled.has(String(d.code)));
}
