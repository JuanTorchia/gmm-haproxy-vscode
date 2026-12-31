import { Diagnostic } from 'vscode-languageserver/node';
import { HaproxyDocument, HaproxySection, SectionType, Token } from '../../parser/ast';
import { NameRuleContext, isPlainName, ruleError, ruleWarning, withRelated } from './shared';

/** HAProxy warns about a name shared by different kinds of proxy from this version on… */
const SHARED_NAME_WARNING_SINCE = '3.1';
/** …and refuses it from this one. */
const SHARED_NAME_REFUSED_SINCE = '3.3';
/** First version that refuses to redefine a `defaults` section a proxy already uses through `from`. */
const DEFAULTS_REDEFINITION_REFUSED_SINCE = '3.1';

interface Capabilities {
  readonly frontend: boolean;
  readonly backend: boolean;
}

/** Sections whose names share one namespace. `defaults` has neither capability. */
const CAPABILITIES: ReadonlyMap<SectionType, Capabilities> = new Map<SectionType, Capabilities>([
  ['defaults', { frontend: false, backend: false }],
  ['frontend', { frontend: true, backend: false }],
  ['backend', { frontend: false, backend: true }],
  ['listen', { frontend: true, backend: true }],
]);

interface NamedSection {
  readonly section: HaproxySection;
  readonly name: Token;
  readonly capabilities: Capabilities;
}

function describe({ section }: NamedSection): string {
  return `${section.type} '${section.name}' on line ${section.headerRange.startLine + 1}`;
}

/** Whether HAProxy refuses the pair in every version it applies to, rather than from 3.3 on. */
function sameKind(current: Capabilities, earlier: Capabilities, context: NameRuleContext): boolean {
  if (current.frontend && earlier.frontend) return true;
  // Before 3.1 a `listen` was only compared with other sections that have a frontend side.
  return current.backend && earlier.backend && (!current.frontend || context.isAtLeast(SHARED_NAME_WARNING_SINCE));
}

function conflict(current: NamedSection, earlier: readonly NamedSection[], context: NameRuleContext, uri: string): Diagnostic | undefined {
  const { section, name, capabilities } = current;
  const same = earlier.find((e) => sameKind(capabilities, e.capabilities, context));
  if (same) {
    return withRelated(ruleError('duplicate-proxy', name.range,
      `${section.type} '${section.name}' has the same name as ${describe(same)}, so HAProxy does not load the config. ` +
      'Rename one of them or merge the two sections.'), uri, same.name.range, `First '${section.name}'`);
  }
  const other = earlier.find((e) => e.section.type !== section.type);
  if (!other || !context.isAtLeast(SHARED_NAME_WARNING_SINCE)) return undefined;
  const refused = context.isAtLeast(SHARED_NAME_REFUSED_SINCE);
  const consequence = refused
    ? `HAProxy ${SHARED_NAME_REFUSED_SINCE} and later do not load the config`
    : `HAProxy warns about it, and ${SHARED_NAME_REFUSED_SINCE} and later do not load the config`;
  return withRelated((refused ? ruleError : ruleWarning)('duplicate-proxy', name.range,
    `${section.type} '${section.name}' has the same name as ${describe(other)}. ${consequence}. Rename one of them.`),
  uri, other.name.range, `First '${section.name}'`);
}

/** `defaults` sections may repeat a name as long as no `from` has to choose between them. */
class DefaultsNames {
  private readonly seen = new Map<string, HaproxySection[]>();
  private readonly referenced = new Set<HaproxySection>();

  constructor(private readonly context: NameRuleContext, private readonly uri: string) {}

  /** Reports a `from` that matches several `defaults` sections above it. */
  checkReference({ from }: HaproxySection): Diagnostic | undefined {
    const matches = from ? this.seen.get(from.value) ?? [] : [];
    const [first, second] = matches;
    const last = matches[matches.length - 1];
    if (last) this.referenced.add(last);
    if (!from || !first?.nameToken || !second) return undefined;
    return withRelated(ruleError('ambiguous-defaults', from.range,
      `'from ${from.value}' is ambiguous: defaults '${from.value}' is defined on lines ` +
      `${matches.map((m) => m.headerRange.startLine + 1).join(' and ')}, so HAProxy does not load the config. ` +
      'Rename one of them.'), this.uri, first.nameToken.range, `First defaults '${from.value}'`);
  }

  define(section: HaproxySection, name: Token): Diagnostic | undefined {
    const earlier = this.seen.get(name.value) ?? [];
    this.seen.set(name.value, [...earlier, section]);
    const used = earlier.find((e) => this.referenced.has(e));
    if (!used?.nameToken || !this.context.isAtLeast(DEFAULTS_REDEFINITION_REFUSED_SINCE)) return undefined;
    return withRelated(ruleError('redefined-defaults', name.range,
      `defaults '${name.value}' replaces the one on line ${used.headerRange.startLine + 1}, which 'from ${name.value}' ` +
      'already uses, so HAProxy does not load the config. Rename one of them.'),
    this.uri, used.nameToken.range, `First defaults '${name.value}'`);
  }
}

/**
 * Reports `frontend`, `backend`, `listen` and `defaults` sections that share a name.
 *
 * Sections inside `.if` blocks are left out, because HAProxy may load only one of them, and so are
 * the other files of the workspace, which may belong to a separate config.
 *
 * @param doc - Parsed document.
 * @param context - Version HAProxy is validated against.
 * @returns An error where HAProxy refuses the config, a warning where it only announces it will.
 */
export function duplicateProxyRule(doc: HaproxyDocument, context: NameRuleContext): Diagnostic[] {
  const out: (Diagnostic | undefined)[] = [];
  const byName = new Map<string, NamedSection[]>();
  const defaults = new DefaultsNames(context, doc.uri);
  for (const section of doc.sections) {
    const capabilities = CAPABILITIES.get(section.type);
    if (!capabilities || section.conditional) continue;
    out.push(defaults.checkReference(section));
    const name = section.nameToken;
    if (!name || !isPlainName(name.value)) continue;
    const current = { section, name, capabilities };
    const earlier = byName.get(name.value) ?? [];
    const redefined = section.type === 'defaults' ? defaults.define(section, name) : undefined;
    out.push(redefined ?? conflict(current, earlier, context, doc.uri));
    byName.set(name.value, [...earlier, current]);
  }
  return out.filter((d) => d !== undefined);
}
