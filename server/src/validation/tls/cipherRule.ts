import { Diagnostic } from 'vscode-languageserver/node';
import { DirectiveArg } from '../../parser/ast';
import { TlsProfile } from '../../registry/tlsProfiles';
import { checkCipherList, ciphersuitesNotInProfile } from './ciphers';
import { TLS_RULES, tlsDiagnostic } from './tlsDiagnostics';
import { TlsRuleContext, valueAfter } from './tlsEndpoints';

/** A cipher string found in the config and whether it lists TLS 1.3 ciphersuites. */
interface CipherSetting {
  readonly value: DirectiveArg;
  readonly tls13: boolean;
}

function settingsIn(context: TlsRuleContext): CipherSetting[] {
  const out: CipherSetting[] = [];
  for (const global of context.endpoints.globals) {
    const value = global.directive.args[0];
    if (global.kind !== 'options' && value) out.push({ value, tls13: global.kind === 'ciphersuites' });
  }
  for (const line of context.endpoints.sslLines) {
    const ciphers = valueAfter(line.directive.args, 'ciphers');
    const suites = valueAfter(line.directive.args, 'ciphersuites');
    if (ciphers) out.push({ value: ciphers, tls13: false });
    if (suites) out.push({ value: suites, tls13: true });
  }
  // An environment reference expands to an unknown list.
  return out.filter((s) => !s.value.value.includes('$'));
}

function checkCiphers(value: DirectiveArg, profile: TlsProfile): Diagnostic[] {
  const { weak, notInProfile } = checkCipherList(value.value, profile.ciphers);
  const out: Diagnostic[] = [];
  if (weak.length > 0) {
    const list = weak.map((w) => `${w.cipher} (${w.reason})`).join(', ');
    out.push(tlsDiagnostic(TLS_RULES.weakCipher, value.range,
      `Weak ciphers enabled: ${list}. Remove them or use the Mozilla ${profile.name} cipher list.`));
  }
  if (notInProfile.length > 0) {
    out.push(tlsDiagnostic(TLS_RULES.cipherNotInProfile, value.range,
      `Ciphers not in the Mozilla ${profile.name} profile: ${notInProfile.join(', ')}. ` +
      `The profile uses ${profile.ciphers.join(':')}.`));
  }
  return out;
}

function checkCiphersuites(value: DirectiveArg, profile: TlsProfile): Diagnostic[] {
  const extra = ciphersuitesNotInProfile(value.value, profile.ciphersuites);
  if (extra.length === 0) return [];
  return [tlsDiagnostic(TLS_RULES.cipherNotInProfile, value.range,
    `TLS 1.3 ciphersuites not in the Mozilla ${profile.name} profile: ${extra.join(', ')}. ` +
    `The profile uses ${profile.ciphersuites.join(':')}.`)];
}

/**
 * Reports weak ciphers (`tls-weak-cipher`) and ciphers or TLS 1.3 ciphersuites
 * outside the profile (`tls-cipher-not-in-profile`) in `ssl-default-*-ciphers`,
 * `ssl-default-*-ciphersuites` and the `ciphers` / `ciphersuites` options of
 * `bind` and `server` lines.
 *
 * @param context - TLS rule context.
 * @returns Cipher diagnostics.
 */
export function cipherRule(context: TlsRuleContext): Diagnostic[] {
  return settingsIn(context).flatMap((setting) =>
    setting.tls13 ? checkCiphersuites(setting.value, context.profile) : checkCiphers(setting.value, context.profile));
}
