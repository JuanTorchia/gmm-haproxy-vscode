import { Diagnostic } from 'vscode-languageserver/node';
import { HaproxyDirective } from '../../parser/ast';
import { UPDATE_EXCLUSIVE, UPDATE_PARAMS } from '../../data/update-params';
import { scanUpdateArgs } from '../../shared/updateArgs';
import { RuleContext, ruleError, ruleWarning } from './shared';

const UPDATE_DIRECTIVE = 'update';
const REQUIRED = UPDATE_PARAMS.filter((p) => p.required).map((p) => p.name);

/**
 * Validates the keywords of an HAProxy Enterprise `update` line in a
 * `dynamic-update` section.
 *
 * Missing `id` / `url` and a keyword cut off before its values are errors: the
 * module refuses the line. An undocumented keyword and conflicting keywords are
 * warnings, because the module's TLS parameter list is not exhaustively
 * documented. Lines with an environment reference are skipped.
 *
 * @param directive - The directive node to inspect.
 * @param context - Resolved directive metadata.
 * @returns Diagnostics for the line; empty for any other directive.
 */
export function updateRule(directive: HaproxyDirective, context: RuleContext): Diagnostic[] {
  if (context.resolvedName !== UPDATE_DIRECTIVE || context.sectionType !== 'dynamic-update') return [];
  const args = directive.args;
  if (args.some((a) => a.value.includes('$'))) return [];

  const out: Diagnostic[] = [];
  const seen = new Set<string>();
  for (const slot of scanUpdateArgs(args.map((a) => a.value))) {
    const token = args[slot.index];
    if (!token) continue;
    if (!slot.def) {
      out.push(ruleWarning('update-unknown-keyword', token.range,
        `'${token.value}' is not a documented 'update' keyword. Check the spelling; valid keywords include ` +
        'id, url, delay, timeout, retries, map, purge, log and the TLS parameters.'));
      continue;
    }
    if (slot.missing > 0) {
      out.push(ruleError('update-missing-value', token.range,
        `'${slot.def.name}' needs a value. Usage: ${slot.def.name} ${slot.def.signature}`));
    }
    seen.add(slot.def.name);
  }

  const missing = REQUIRED.filter((name) => !seen.has(name));
  if (missing.length > 0) {
    out.push(ruleError('update-missing-keyword', directive.keyword.range,
      `'update' requires ${missing.map((m) => `'${m} <${m === 'id' ? 'path' : 'url'}>'`).join(' and ')}. ` +
      'Example: update id /etc/hapee/file.map map url http://10.0.0.1/file.map'));
  }
  for (const [a, b] of UPDATE_EXCLUSIVE) {
    if (seen.has(a) && seen.has(b)) {
      out.push(ruleWarning('update-exclusive-keywords', directive.keyword.range, `'${a}' and '${b}' are mutually exclusive. Keep only one.`));
    }
  }
  return out;
}
