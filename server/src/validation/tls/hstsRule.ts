import { Diagnostic } from 'vscode-languageserver/node';
import { DirectiveArg, HaproxyDirective, HaproxySection } from '../../parser/ast';
import { TlsProfile } from '../../registry/tlsProfiles';
import { keywordOf } from '../rules/shared';
import { TLS_RULES, tlsDiagnostic } from './tlsDiagnostics';
import { TlsRuleContext } from './tlsEndpoints';

const HSTS_HEADER = 'strict-transport-security';
const RESPONSE_RULES: ReadonlySet<string> = new Set(['http-response', 'http-after-response']);
const HEADER_ACTIONS: ReadonlySet<string> = new Set(['set-header', 'add-header']);
const MAX_AGE = /max-age\s{0,8}=\s{0,8}"?(\d{1,12})/i;

/** The header value argument of an `http-response set-header Strict-Transport-Security …` rule. */
function hstsValue(directive: HaproxyDirective): DirectiveArg | undefined {
  const [action, name, value] = directive.args;
  if (!RESPONSE_RULES.has(keywordOf(directive)) || !action || !name) return undefined;
  if (!HEADER_ACTIONS.has(action.value.toLowerCase()) || name.value.toLowerCase() !== HSTS_HEADER) return undefined;
  return value;
}

/** Original source text of an argument, quotes included, when it sits on the directive's first line. */
function sourceText(directive: HaproxyDirective, arg: DirectiveArg): string | undefined {
  if (arg.range.startLine !== directive.range.startLine || arg.range.endLine !== arg.range.startLine) return undefined;
  return directive.raw.slice(arg.range.startCharacter, arg.range.endCharacter);
}

function checkMaxAge(directive: HaproxyDirective, value: DirectiveArg, profile: TlsProfile): Diagnostic | undefined {
  const match = MAX_AGE.exec(value.value);
  if (!match?.[1] || Number(match[1]) >= profile.hstsMinAge) return undefined;
  const source = sourceText(directive, value);
  const fixed = source?.replace(MAX_AGE, (whole, age: string) => whole.replace(age, String(profile.hstsMinAge)));
  return tlsDiagnostic(TLS_RULES.hstsShortMaxAge, value.range,
    `Strict-Transport-Security max-age is ${match[1]} seconds; the Mozilla ${profile.name} profile asks for at ` +
    `least ${profile.hstsMinAge} (two years).`,
    fixed ? { title: `Set max-age to ${profile.hstsMinAge}`, newText: fixed } : undefined);
}

function terminatesHttps(section: HaproxySection, context: TlsRuleContext): boolean {
  return section.mode === 'http' &&
    context.endpoints.sslLines.some((l) => l.side === 'bind' && l.section === section);
}

function missingDiagnostic(section: HaproxySection, profile: TlsProfile): Diagnostic {
  const range = section.nameToken?.range ?? section.headerRange;
  return tlsDiagnostic(TLS_RULES.hstsMissing, range,
    `'${section.name}' terminates TLS for HTTP but no Strict-Transport-Security header is sent. ` +
    `Add 'http-response set-header Strict-Transport-Security "max-age=${profile.hstsMinAge}"' ` +
    `(Mozilla ${profile.name}).`);
}

/**
 * Reports HTTP frontends that terminate TLS without HSTS (`tls-hsts-missing`) and
 * HSTS headers with a `max-age` below the profile (`tls-hsts-short-max-age`).
 * A header set anywhere in the file (a backend, for instance) counts for every
 * frontend, because the response may pick it up there.
 *
 * @param context - TLS rule context.
 * @returns HSTS diagnostics.
 */
export function hstsRule(context: TlsRuleContext): Diagnostic[] {
  const { sections } = context;
  const out: Diagnostic[] = [];
  let headerFound = false;
  for (const section of sections) {
    for (const directive of section.directives) {
      const value = hstsValue(directive);
      if (!value) continue;
      headerFound = true;
      const diag = checkMaxAge(directive, value, context.profile);
      if (diag) out.push(diag);
    }
  }
  if (headerFound) return out;
  return sections.filter((s) => terminatesHttps(s, context)).map((s) => missingDiagnostic(s, context.profile));
}
