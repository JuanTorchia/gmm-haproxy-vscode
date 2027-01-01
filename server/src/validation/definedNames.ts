import { HaproxyDirective, HaproxyDocument, HaproxySection, SectionType } from '../parser/ast';
import { MAX_TEMPLATE_SERVERS, isPlainName, isTemplate, keywordOf, templateServerNames } from './rules/shared';

/** What a name can be defined as. A stick table is named after its proxy, or `<peers>/<table>`. */
export type NameKind = 'resolvers' | 'peers' | 'mailers' | 'userlist' | 'http-errors' | 'table' | 'server';

/** Part of a set when some config could not be read, or may define names this extension cannot see. */
export const ANY_NAME = '*';

const SECTION_KINDS: ReadonlyMap<SectionType, NameKind> = new Map<SectionType, NameKind>([
  ['resolvers', 'resolvers'], ['peers', 'peers'], ['mailers', 'mailers'], ['userlist', 'userlist'], ['http-errors', 'http-errors'],
]);
const PROXY_TYPES: ReadonlySet<SectionType> = new Set<SectionType>(['frontend', 'backend', 'listen']);
/** Anything else at the start of a line is a placeholder, such as `{{ extra }}`, that may expand to whole sections. */
const KEYWORD = /^[\w.-]{1,128}$/;

/** Key of one name; `*` stands for a name set by a variable or a template. */
function keyOf(kind: NameKind, name: string): string {
  return `${kind} ${name}`;
}

function nameOrAny(name: string | undefined): string {
  return name !== undefined && isPlainName(name) ? name : ANY_NAME;
}

/** Names one `server` or `server-template` line creates. */
function serverNames({ args }: HaproxyDirective, isServerTemplate: boolean): readonly string[] {
  const name = nameOrAny(args[0]?.value);
  if (!isServerTemplate || name === ANY_NAME) return [name];
  const names = templateServerNames(name, args[1]?.value);
  return names.length === 0 || names.length === MAX_TEMPLATE_SERVERS ? [ANY_NAME] : names;
}

function addProxyNames(section: HaproxySection, out: Set<string>): void {
  const proxy = nameOrAny(section.name);
  for (const directive of section.directives) {
    const keyword = keywordOf(directive);
    if (keyword === 'stick-table') out.add(keyOf('table', proxy));
    if (keyword !== 'server' && keyword !== 'server-template') continue;
    for (const server of serverNames(directive, keyword === 'server-template')) {
      out.add(keyOf('server', proxy === ANY_NAME ? ANY_NAME : `${proxy}/${server}`));
    }
  }
}

function addPeersTables(section: HaproxySection, out: Set<string>): void {
  const peers = nameOrAny(section.name);
  for (const directive of section.directives) {
    if (keywordOf(directive) !== 'table') continue;
    const table = nameOrAny(directive.args[0]?.value);
    out.add(keyOf('table', peers === ANY_NAME || table === ANY_NAME ? ANY_NAME : `${peers}/${table}`));
  }
}

/**
 * Collects the names a config defines for the references HAProxy resolves while loading.
 * Names inside `.if` blocks count as defined. Names are case-sensitive.
 *
 * @param doc - Parsed document.
 * @returns The set to pass to {@link isDefined}; it holds {@link ANY_NAME} when the text is not the whole config.
 */
export function collectDefinedNames(doc: HaproxyDocument): ReadonlySet<string> {
  const out = new Set<string>();
  const hasPlaceholderLines = doc.sections.some((s) => s.directives.some((d) => !KEYWORD.test(d.keyword.value)));
  if (hasPlaceholderLines || isTemplate(doc) || doc.parseErrors.some((e) => e.severity === 'error')) out.add(ANY_NAME);
  for (const section of doc.sections) {
    const kind = SECTION_KINDS.get(section.type);
    if (kind) out.add(keyOf(kind, nameOrAny(section.name)));
    if (section.type === 'peers') addPeersTables(section, out);
    if (PROXY_TYPES.has(section.type)) addProxyNames(section, out);
  }
  return out;
}

/**
 * @param names - Names of every config that may be loaded together.
 * @param kind - What the reference looks for.
 * @param name - The referenced name; `<backend>/<server>` for servers.
 * @returns Whether something defines it, or may define it.
 */
export function isDefined(names: ReadonlySet<string>, kind: NameKind, name: string): boolean {
  if (names.has(ANY_NAME) || names.has(keyOf(kind, ANY_NAME)) || names.has(keyOf(kind, name))) return true;
  return kind === 'server' && names.has(keyOf(kind, `${name.split('/')[0]}/${ANY_NAME}`));
}

/**
 * @param names - Names of every config that may be loaded together.
 * @param kind - What the reference looks for.
 * @param name - An undefined name.
 * @returns The defined name that differs only in case, if any.
 */
export function similarName(names: ReadonlySet<string>, kind: NameKind, name: string): string | undefined {
  const wanted = keyOf(kind, name).toLowerCase();
  return [...names].find((key) => key.toLowerCase() === wanted)?.slice(kind.length + 1);
}
