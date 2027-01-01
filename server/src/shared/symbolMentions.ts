import { DirectiveArg, HaproxyDirective, HaproxyDocument, HaproxySection, SectionType, Token } from '../parser/ast';
import { isDynamicName } from './dynamicName';

/**
 * How a mention looks its name up. `table` is the proxy owning the stick table of that name and
 * `proxy` any proxy; the other roles name the kind of object directly.
 */
export type SymbolRole =
  | 'backend' | 'frontend' | 'table' | 'proxy'
  | 'defaults' | 'cache' | 'userlist' | 'resolvers' | 'peers'
  | 'acl' | 'server';

/** One place where a config writes the name of a section, ACL or server. */
export interface SymbolMention {
  readonly role: SymbolRole;
  readonly name: string;
  readonly isDefinition: boolean;
  /** Token holding the name, and where the name starts in its decoded value. */
  readonly token: Token;
  readonly offset: number;
  readonly section: HaproxySection;
  /** `be` in `be/srv`: the backend holding a server mentioned from anywhere. */
  readonly backend?: string;
}

const SECTION_ROLES: ReadonlyMap<SectionType, SymbolRole> = new Map([
  ['backend', 'backend'], ['listen', 'backend'], ['frontend', 'frontend'], ['defaults', 'defaults'],
  ['cache', 'cache'], ['userlist', 'userlist'], ['resolvers', 'resolvers'], ['peers', 'peers'],
]);
const SERVER_KEYWORDS: ReadonlySet<string> = new Set(['server', 'server-template', 'default-server']);
const ACL_NAME = /^[\w.:-]{1,256}$/;
/** A sample fetch, converter or `do-resolve` call; bounded so the scan stays linear. */
const FUNCTION_CALL = /([a-z][a-z0-9_.-]{0,63})\(([^()]{0,512})\)/g;
/** Fetches of the `sc_`, `src_` and `table_` families that take an array index before the table. */
const INDEXED_COUNTER = /_(?:(?:clr_|get_|inc_)?gpc|gpc_rate|(?:get_)?gpt)$/;

interface FunctionParam {
  readonly role: SymbolRole;
  readonly index: number;
}

const FUNCTION_PARAMS: ReadonlyMap<string, FunctionParam> = new Map<string, FunctionParam>([
  ...['nbsrv', 'queue', 'avg_queue', 'connslots', 'be_conn', 'be_conn_free', 'be_sess_rate']
    .map((name): [string, FunctionParam] => [name, { role: 'backend', index: 0 }]),
  ...['fe_conn', 'fe_req_rate', 'fe_sess_rate']
    .map((name): [string, FunctionParam] => [name, { role: 'frontend', index: 0 }]),
  ...['http_auth', 'http_auth_group']
    .map((name): [string, FunctionParam] => [name, { role: 'userlist', index: 0 }]),
  ['in_table', { role: 'table', index: 0 }],
  ['do-resolve', { role: 'resolvers', index: 1 }],
]);

function functionParam(name: string): FunctionParam | undefined {
  const known = FUNCTION_PARAMS.get(name);
  if (known) return known;
  if (name.startsWith('srv_')) return { role: 'server', index: 0 };
  const indexed = INDEXED_COUNTER.test(name) ? 1 : 0;
  if (/^sc[0-2]_/.test(name)) return { role: 'table', index: indexed };
  if (name.startsWith('sc_')) return { role: 'table', index: 1 + indexed };
  if (name.startsWith('src_') || name.startsWith('table_')) return { role: 'table', index: indexed };
  return undefined;
}

/** Collects the mentions of one section. */
class MentionCollector {
  constructor(private readonly section: HaproxySection, private readonly out: SymbolMention[]) {}

  collect(): void {
    const { nameToken, from, type, directives } = this.section;
    const role = SECTION_ROLES.get(type);
    if (nameToken && role) this.add(role, nameToken, 0, nameToken.value, true);
    if (from) this.add('defaults', from);
    for (const directive of directives) {
      this.collectKeyword(directive);
      this.collectTables(directive);
      this.collectConditions(directive);
      for (const arg of directive.args) this.collectCalls(arg);
    }
  }

  private add(role: SymbolRole, token: Token | undefined, offset = 0, name = token?.value.slice(offset) ?? '', isDefinition = false): void {
    if (!token || !name || (!isDefinition && isDynamicName(name))) return;
    this.out.push({ role, name, isDefinition, token, offset, section: this.section });
  }

  /** `<table>` of a proxy, or `<peers>/<table>`. */
  private addTable(token: Token | undefined, offset = 0, name = token?.value.slice(offset) ?? ''): void {
    const slash = name.indexOf('/');
    if (slash === -1) this.add('table', token, offset, name);
    else this.add('peers', token, offset, name.slice(0, slash));
  }

  /** `<server>` of this section, or `<backend>/<server>`. */
  private addServer(token: Token | undefined, offset = 0, name = token?.value.slice(offset) ?? ''): void {
    const slash = name.indexOf('/');
    if (!token || slash === -1) {
      this.add('server', token, offset, name);
      return;
    }
    const backend = name.slice(0, slash);
    const server = name.slice(slash + 1);
    this.add('backend', token, offset, backend);
    if (!server || isDynamicName(name)) return;
    this.out.push({
      role: 'server', name: server, isDefinition: false, token, offset: offset + slash + 1, section: this.section, backend,
    });
  }

  private collectKeyword(directive: HaproxyDirective): void {
    const { args } = directive;
    const [first, second] = args;
    const keyword = directive.keyword.value.toLowerCase();
    const action = first?.value.toLowerCase();
    if (keyword === 'use_backend' || keyword === 'default_backend') this.add('backend', first);
    if (keyword === 'acl') this.add('acl', first, 0, first?.value, true);
    if (keyword === 'use-server') this.addServer(first);
    if (keyword === 'httpclient.resolvers.id') this.add('resolvers', first);
    if (keyword === 'stats' && action === 'scope' && second?.value !== '.') this.add('proxy', second);
    if ((keyword === 'http-request' && action === 'cache-use') || (keyword === 'http-response' && action === 'cache-store') ||
        (keyword === 'filter' && action === 'cache')) this.add('cache', second);
    if (SERVER_KEYWORDS.has(keyword)) this.collectServer(keyword, args);
    if (keyword === 'log' && first?.value.startsWith('backend@')) this.add('backend', first, 'backend@'.length);
    if (keyword === 'bind' && first?.value.startsWith('rhttp@')) this.addServer(first, 'rhttp@'.length);
    if (keyword === 'tcp-request') this.addServer(argAfter(args, 'attach-srv'));
  }

  private collectServer(keyword: string, args: readonly DirectiveArg[]): void {
    const isDefault = keyword === 'default-server';
    if (!isDefault) this.add('server', args[0], 0, args[0]?.value, true);
    const params = isDefault ? args : args.slice(2);
    this.add('resolvers', argAfter(params, 'resolvers'));
    this.addServer(argAfter(params, 'track'));
  }

  private collectTables(directive: HaproxyDirective): void {
    const keyword = directive.keyword.value.toLowerCase();
    const condition = conditionIndex(directive);
    const args = condition === -1 ? directive.args : directive.args.slice(0, condition);
    if (keyword === 'stick-table') {
      this.add('peers', argAfter(args, 'peers'));
      this.addTable(argAfter(args, 'write-to'));
    }
    const tracks = args.findIndex((a) => a.value.startsWith('track-sc'));
    const usesTable = keyword === 'stick' || (keyword === 'filter' && args[0]?.value.startsWith('bwlim-')) ||
      (tracks !== -1 && /^(?:http|tcp)-/.test(keyword));
    if (usesTable) this.addTable(argAfter(args.slice(tracks + 1), 'table'));
  }

  /** Named ACLs of an `if`/`unless` condition; the words of an anonymous `{ … }` ACL are not names. */
  private collectConditions(directive: HaproxyDirective): void {
    const condition = conditionIndex(directive);
    if (condition === -1 || directive.keyword.value.toLowerCase() === 'acl') return;
    let anonymous = false;
    for (const arg of directive.args.slice(condition + 1)) {
      const offset = /^!*/.exec(arg.value)?.[0].length ?? 0;
      const word = arg.value.slice(offset);
      if (word === '{') anonymous = true;
      else if (word === '}') anonymous = false;
      else if (!anonymous && word !== 'or' && ACL_NAME.test(word)) this.add('acl', arg, offset);
    }
  }

  private collectCalls(arg: DirectiveArg): void {
    for (const match of arg.value.matchAll(FUNCTION_CALL)) {
      const [, name = '', params = ''] = match;
      const start = match.index + name.length + 1;
      if (name === 'acl') this.collectAclCall(arg, start, params);
      const param = functionParam(name);
      if (!param) continue;
      const before = params.split(',').slice(0, param.index);
      const raw = params.split(',')[param.index] ?? '';
      const padding = /^[\s'"]*/.exec(raw)?.[0].length ?? 0;
      const value = raw.slice(padding).replace(/[\s'"]{1,16}$/, '');
      const offset = start + before.reduce((sum, p) => sum + p.length + 1, 0) + padding;
      if (param.role === 'table') this.addTable(arg, offset, value);
      else if (param.role === 'server') this.addServer(arg, offset, value);
      else this.add(param.role, arg, offset, value);
    }
  }

  /** `acl([!]<name>[,…])` evaluates named ACLs from any expression. */
  private collectAclCall(arg: DirectiveArg, start: number, params: string): void {
    for (const match of params.matchAll(/[\w.:-]{1,256}/g)) this.add('acl', arg, start + match.index, match[0]);
  }
}

function argAfter(args: readonly DirectiveArg[], keyword: string): DirectiveArg | undefined {
  const index = args.findIndex((a) => a.value.toLowerCase() === keyword);
  return index === -1 ? undefined : args[index + 1];
}

function conditionIndex(directive: HaproxyDirective): number {
  return directive.args.findIndex((a) => a.value === 'if' || a.value === 'unless');
}

/**
 * Lists every place a config names a section, ACL or server, as a definition or as a reference.
 *
 * @param doc - Parsed document.
 * @returns The mentions, in document order within each directive family.
 */
export function collectMentions(doc: HaproxyDocument): SymbolMention[] {
  const out: SymbolMention[] = [];
  for (const section of doc.sections) new MentionCollector(section, out).collect();
  return out;
}
