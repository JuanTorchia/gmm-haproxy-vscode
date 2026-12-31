import { Diagnostic } from 'vscode-languageserver/node';
import { HaproxyDirective, HaproxyDocument, HaproxySection, Token } from '../../parser/ast';
import { NameRuleContext, isPlainName, keywordOf, ruleError, ruleWarning, withRelated } from './shared';

/** Before this version two servers may share a name when one of them has an explicit `id`. */
const SAME_NAME_WARNING_SINCE = '3.1';
const SAME_NAME_REFUSED_SINCE = '3.3';
/** `server-template <prefix> <num | low-high>`. */
const TEMPLATE_BOUND = /^\d{1,6}$/;
/** Servers expanded per template; larger pools are compared up to here. */
const MAX_TEMPLATE_SERVERS = 1024;

interface ServerLine {
  readonly name: Token;
  /** Names the line creates: one for `server`, one per number for `server-template`. */
  readonly names: readonly string[];
  readonly hasId: boolean;
}

function templateNames(prefix: string, range: string | undefined): string[] {
  const bounds = (range ?? '').split('-');
  if (bounds.length > 2 || !bounds.every((b) => TEMPLATE_BOUND.test(b))) return [];
  const [low, last] = bounds.length === 2 ? [Number(bounds[0]), Number(bounds[1])] : [1, Number(bounds[0])];
  const high = Math.min(last, low + MAX_TEMPLATE_SERVERS - 1);
  return Array.from({ length: Math.max(high - low + 1, 0) }, (_, i) => `${prefix}${low + i}`);
}

function serverLine(directive: HaproxyDirective): ServerLine | undefined {
  const keyword = keywordOf(directive);
  const [name, second] = directive.args;
  if ((keyword !== 'server' && keyword !== 'server-template') || directive.conditional) return undefined;
  if (!name || !isPlainName(name.value)) return undefined;
  const names = keyword === 'server' ? [name.value] : templateNames(name.value, second?.value);
  return { name, names, hasId: directive.args.slice(2).some((a) => a.value === 'id') };
}

function duplicate(current: ServerLine, name: string, earlier: readonly ServerLine[], context: NameRuleContext, uri: string): Diagnostic | undefined {
  const withoutId = current.hasId ? undefined : earlier.find((e) => !e.hasId);
  const other = withoutId ?? earlier[0];
  if (!other) return undefined;
  const refused = withoutId !== undefined || context.isAtLeast(SAME_NAME_REFUSED_SINCE);
  if (!refused && !context.isAtLeast(SAME_NAME_WARNING_SINCE)) return undefined;
  const consequence = refused
    ? 'HAProxy does not load the config'
    : `HAProxy warns about it, and ${SAME_NAME_REFUSED_SINCE} and later do not load the config`;
  return withRelated((refused ? ruleError : ruleWarning)('duplicate-server', current.name.range,
    `Server '${name}' is already defined on line ${other.name.range.startLine + 1} of this section. ${consequence}. ` +
    'Give each server its own name.'), uri, other.name.range, `First server '${name}'`);
}

function checkSection(section: HaproxySection, context: NameRuleContext, uri: string): Diagnostic[] {
  const out: Diagnostic[] = [];
  const byName = new Map<string, ServerLine[]>();
  for (const directive of section.directives) {
    const line = serverLine(directive);
    if (!line) continue;
    const found = line.names
      .map((name) => duplicate(line, name, byName.get(name) ?? [], context, uri))
      .find((d) => d !== undefined);
    if (found) out.push(found);
    for (const name of line.names) byName.set(name, [...(byName.get(name) ?? []), line]);
  }
  return out;
}

/**
 * Reports servers that repeat a name within a `backend` or `listen`, including the names a
 * `server-template` generates. Lines HAProxy may skip because of a `.if` block are left out.
 *
 * @param doc - Parsed document.
 * @param context - Version HAProxy is validated against.
 * @returns At most one diagnostic per `server` or `server-template` line.
 */
export function duplicateServerRule(doc: HaproxyDocument, context: NameRuleContext): Diagnostic[] {
  return doc.sections
    .filter((section) => section.type === 'backend' || section.type === 'listen')
    .flatMap((section) => checkSection(section, context, doc.uri));
}
