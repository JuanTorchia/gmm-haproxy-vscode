import { HaproxyDirective, HaproxyDocument, HaproxySection, Token } from '../parser/ast';
import { defaultsLink, resolveDefaultsParents } from '../parser/defaultsInheritance';
import { SymbolMention, collectMentions } from '../shared/symbolMentions';
import { NameKind } from './definedNames';
import { PROXY_SECTIONS, conditionIndex, isPlainName, keywordOf } from './rules/shared';

/** A name HAProxy looks up while loading, and refuses the config when nothing defines it. */
export interface NameReference {
  readonly kind: NameKind;
  /** The name to look up; `<backend>/<server>` for servers, even when the config only writes the server. */
  readonly name: string;
  readonly token: Token;
  /** Where the name is written inside the token's value, and how long it is. */
  readonly offset: number;
  readonly length: number;
}

/** A name without quotes or placeholders, or `<section>/<name>`. */
const REFERENCE = /^[\w.:/-]{1,512}/;
/** HAProxy creates this `resolvers` section itself from `/etc/resolv.conf`. */
const BUILT_IN_RESOLVERS = 'default';
const HTTP_RULES: ReadonlySet<string> = new Set(['http-request', 'http-response', 'http-after-response']);
/** Directives whose words are log formats, where `%[…]` holds an expression. */
const FORMAT_DIRECTIVES: ReadonlySet<string> = new Set([...HTTP_RULES, 'tcp-request', 'use_backend', 'use-server', 'redirect']);
/** Words followed by text HAProxy does not evaluate. */
const LITERAL_WORDS: ReadonlySet<string> = new Set(['string', 'content-type', 'file', 'lf-file']);

function reference(kind: NameKind, token: Token | undefined, offset = 0): NameReference | undefined {
  const name = token && REFERENCE.exec(token.value.slice(offset))?.[0];
  const parts = name?.split('/') ?? [];
  return token && name && parts.length <= 2 && parts.every(isPlainName) ? { kind, name, token, offset, length: name.length } : undefined;
}

/** A reference written as a whole word; anything around the name makes it a placeholder. */
function wholeWord(kind: NameKind, token: Token | undefined): NameReference | undefined {
  const found = reference(kind, token);
  return found?.length === token?.value.length ? found : undefined;
}

function lastArgument(args: readonly Token[], keyword: string): Token | undefined {
  const index = args.map((a) => a.value).lastIndexOf(keyword);
  return index === -1 ? undefined : args[index + 1];
}

/** Whether HAProxy reads the text at `offset` as an expression, rather than as the value of a header or a pattern. */
function isExpression(directive: HaproxyDirective, token: Token, offset: number): boolean {
  const keyword = keywordOf(directive);
  const index = directive.args.indexOf(token);
  const previous = directive.args[index - 1]?.value ?? '';
  if ((keyword === 'acl' || keyword === 'stick') && index === 1) return true;
  if (/^!*\{$/.test(previous) || previous.startsWith('track-sc') || previous.startsWith('set-var(')) return true;
  const condition = conditionIndex(directive);
  if (!FORMAT_DIRECTIVES.has(keyword) || LITERAL_WORDS.has(previous) || (condition !== -1 && index > condition)) return false;
  const open = token.value.lastIndexOf('%[', offset);
  return open !== -1 && token.value[open - 1] !== '%' && !token.value.slice(open, offset).includes(']');
}

/** The stick table or userlist a mention names, when HAProxy evaluates it. */
function mentionReference({ role, token, offset, section, name }: SymbolMention, directive: HaproxyDirective): NameReference | undefined {
  // `stick-table … peers <section>` is collected per proxy; any other peers section here is the start of `<peers>/<table>`.
  const isPeersTable = role === 'peers' && token.value[offset + name.length] === '/';
  if (role !== 'table' && role !== 'userlist' && !isPeersTable) return undefined;
  // HAProxy ignores `stick` rules in a frontend, and some versions only resolve an ACL of `defaults` when a rule uses it.
  const ignoredIn = keywordOf(directive) === 'stick' ? 'frontend' : keywordOf(directive) === 'acl' ? 'defaults' : undefined;
  if (section.type === ignoredIn) return undefined;
  const found = reference(role === 'userlist' ? 'userlist' : 'table', token, offset);
  if (offset === 0) return found?.length === token.value.length ? found : undefined;
  const isComplete = found && /^[\s'"]*[,)]/.test(token.value.slice(offset + found.length, offset + found.length + 32));
  return isComplete && isExpression(directive, token, offset) ? found : undefined;
}

/** `errorfiles <section>`, as a directive or as the body of a `return` or `deny`. */
function errorFilesReference(directive: HaproxyDirective): NameReference | undefined {
  const keyword = keywordOf(directive);
  if (keyword === 'errorfiles') return wholeWord('http-errors', directive.args[0]);
  const condition = conditionIndex(directive);
  const args = condition === -1 ? directive.args : directive.args.slice(0, condition);
  const isReply = HTTP_RULES.has(keyword) && /^(?:return|deny|tarpit)$/.test(args[0]?.value ?? '');
  const index = args.findIndex((a, i) => a.value === 'errorfiles' && !LITERAL_WORDS.has(args[i - 1]?.value ?? ''));
  return isReply && index !== -1 ? wholeWord('http-errors', args[index + 1]) : undefined;
}

/** A proxy with the `defaults` sections it inherits from, nearest first. */
type Lineage = readonly HaproxySection[];

/** Whether HAProxy may leave the proxy out, because of `disabled` here or in its `defaults`. */
function mayBeDisabled(lineage: Lineage): boolean {
  for (const { directives } of lineage) {
    const states = directives.filter((d) => keywordOf(d) === 'disabled' || keywordOf(d) === 'enabled');
    const last = states[states.length - 1];
    if (last) return keywordOf(last) === 'disabled' || states.some((d) => d.conditional);
  }
  return false;
}

/** The mailers a proxy ends up with. HAProxy ignores email alerts without both addresses. */
function mailersReference(lineage: Lineage): NameReference | undefined {
  const setting = (name: string): HaproxyDirective | undefined => {
    for (const { directives } of lineage) {
      const found = directives.filter((d) => keywordOf(d) === 'email-alert' && d.args[0]?.value === name);
      if (found.length > 0) return found.some((d) => d.conditional) ? undefined : found[found.length - 1];
    }
    return undefined;
  };
  return setting('from') && setting('to') ? wholeWord('mailers', setting('mailers')?.args[1]) : undefined;
}

/** What each server of a proxy takes for `resolvers` or `track`: its own parameter, or the last `default-server` above it. */
function serverParameters(lineage: Lineage, parameter: 'resolvers' | 'track'): Token[] {
  const used = new Set<Token>();
  let inherited: Token | undefined;
  for (const section of [...lineage].reverse()) {
    for (const directive of section.directives) {
      const keyword = keywordOf(directive);
      const isDefault = keyword === 'default-server';
      if (!isDefault && keyword !== 'server' && keyword !== 'server-template') continue;
      const params = isDefault ? directive.args : directive.args.slice(2);
      const own = lastArgument(params, parameter);
      // A `default-server` HAProxy may skip leaves the value of the servers below it unknown.
      if (isDefault) inherited = directive.conditional ? undefined : own ?? inherited;
      else if (!directive.conditional && own) used.add(own);
      else if (!directive.conditional && inherited) used.add(inherited);
    }
  }
  return [...used];
}

function trackReference(token: Token, proxy: string): NameReference | undefined {
  const found = wholeWord('server', token);
  if (!found || found.name.includes('/')) return found;
  return isPlainName(proxy) ? { ...found, name: `${proxy}/${found.name}` } : undefined;
}

function serverReferences(lineage: Lineage): (NameReference | undefined)[] {
  const [proxy] = lineage;
  if (!proxy || proxy.type === 'frontend') return [];
  return [
    ...serverParameters(lineage, 'resolvers').filter((t) => t.value !== BUILT_IN_RESOLVERS).map((t) => wholeWord('resolvers', t)),
    ...serverParameters(lineage, 'track').map((token) => trackReference(token, proxy.name)),
  ];
}

function groupBy<K, T>(items: readonly T[], key: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const group = groups.get(key(item));
    if (group) group.push(item);
    else groups.set(key(item), [item]);
  }
  return groups;
}

/** References on lines HAProxy checks one by one, in a proxy or in a `defaults` section a proxy uses. */
function lineReferences(section: HaproxySection, mentions: readonly SymbolMention[]): (NameReference | undefined)[] {
  const byToken = groupBy(mentions, (mention) => mention.token);
  return section.directives.filter((d) => !d.conditional).flatMap((directive) => [
    errorFilesReference(directive),
    ...directive.args.flatMap((arg) => (byToken.get(arg) ?? []).map((mention) => mentionReference(mention, directive))),
    keywordOf(directive) === 'stick-table' ? wholeWord('peers', lastArgument(directive.args, 'peers')) : undefined,
  ]);
}

function lineageOf(sections: readonly HaproxySection[], parents: ReturnType<typeof resolveDefaultsParents>, index: number): Lineage {
  const lineage: HaproxySection[] = [];
  let at: number | 'none' | 'unknown' | undefined = index;
  while (typeof at === 'number') {
    const section: HaproxySection | undefined = sections[at];
    if (!section) break;
    lineage.push(section);
    at = parents[at];
  }
  return lineage;
}

/**
 * Lists the names HAProxy looks up while loading the proxies of a config: server `resolvers` and `track`,
 * `stick-table … peers`, `email-alert mailers`, userlists, stick tables and `errorfiles`. Left out are
 * lines HAProxy may skip (`.if`, disabled proxies, unused `defaults`) and names set by variables.
 *
 * @param doc - Parsed document.
 * @returns Each reference once, even when several proxies inherit it.
 */
export function collectNameReferences(doc: HaproxyDocument): NameReference[] {
  const mentions = groupBy(collectMentions(doc), (mention) => mention.section);
  const parents = resolveDefaultsParents(doc.sections.map(defaultsLink));
  const used = new Set<HaproxySection>();
  const out = new Map<string, NameReference>();
  const add = (references: readonly (NameReference | undefined)[]): void => {
    for (const found of references) {
      if (!found) continue;
      const { startLine, startCharacter } = found.token.range;
      out.set(`${startLine}:${startCharacter}:${found.offset}:${found.name}`, found);
    }
  };
  doc.sections.forEach((proxy, index) => {
    if (!PROXY_SECTIONS.has(proxy.type) || proxy.conditional) return;
    const lineage = lineageOf(doc.sections, parents, index);
    if (mayBeDisabled(lineage)) return;
    for (const section of lineage) used.add(section);
    add([mailersReference(lineage), ...serverReferences(lineage)]);
  });
  for (const section of used) add(lineReferences(section, mentions.get(section) ?? []));
  return [...out.values()];
}
