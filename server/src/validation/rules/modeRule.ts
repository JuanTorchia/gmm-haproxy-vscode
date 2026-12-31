import { Diagnostic } from 'vscode-languageserver/node';
import { HaproxyDirective } from '../../parser/ast';
import { isIgnoredForCapability } from './sectionRule';
import { RuleContext, ruleError, ruleWarning } from './shared';

const OPTION_PREFIX = 'option ';

/**
 * Reports an HTTP-only directive in a TCP-mode section, or the reverse.
 *
 * A section whose mode could not be determined is never reported, and neither
 * is a `defaults` section: the proxies inheriting from it may set another mode.
 * A directive already ignored for its proxy type is not reported again.
 * An HTTP `option` in a TCP section is only a warning: HAProxy drops it with a
 * warning and loads the config (check_config_validity, src/proxy.c).
 *
 * @param directive - The directive node to inspect.
 * @param context - Resolved directive metadata.
 * @returns An error (a warning for an HTTP option) when the directive conflicts
 *   with the section mode; empty otherwise.
 */
export function modeConflictRule(directive: HaproxyDirective, context: RuleContext): Diagnostic[] {
  const { definition, sectionMode, sectionType } = context;
  const out: Diagnostic[] = [];
  if (sectionType === 'defaults' || isIgnoredForCapability(context)) return out;
  if (definition.httpOnly && sectionMode === 'tcp' && definition.name.startsWith(OPTION_PREFIX)) {
    out.push(ruleWarning('mode-conflict', directive.keyword.range,
      `'${definition.name}' is ignored in TCP mode: HAProxy only applies it to 'mode http' sections. ` +
      "Remove it or switch the section to 'mode http'."));
  } else if (definition.httpOnly && sectionMode === 'tcp') {
    out.push(ruleError('mode-conflict', directive.keyword.range, `'${definition.name}' requires HTTP mode but this section is in TCP mode.`));
  }
  if (definition.tcpOnly && sectionMode === 'http') {
    out.push(ruleError('mode-conflict', directive.keyword.range, `'${definition.name}' requires TCP mode but this section is in HTTP mode.`));
  }
  return out;
}
