import { DirectiveArg, HaproxyDirective, HaproxyDocument, HaproxySection } from '../parser/ast';
import { isDynamicName } from '../shared/dynamicName';
import { collectDefinedNames } from './definedNames';
import { FileLookup, PROXY_SECTIONS } from './rules/shared';

/** Names a config defines and references, for cross-reference checks within and across files. */
export interface ConfigSymbols {
  /** `backend` and `listen` names, lower-cased. */
  readonly backends: ReadonlySet<string>;
  /** Named `defaults` sections, lower-cased. */
  readonly defaults: ReadonlySet<string>;
  /** `cache` section names, lower-cased. */
  readonly caches: ReadonlySet<string>;
  /** Names a backend may be referenced by: routing, tables, `track`, sample fetches, `stats scope`, SPOE agents. */
  readonly backendRefs: ReadonlySet<string>;
  /** Names referenced by a `from` clause, lower-cased. */
  readonly defaultsRefs: ReadonlySet<string>;
  /**
   * A proxy has neither a `from` clause nor a `defaults` section above it, so it inherits
   * the last `defaults` of whichever config HAProxy loads before this one.
   */
  readonly inheritsEarlierDefaults: boolean;
  /**
   * Some backend is chosen in a way that cannot be resolved statically: a dynamic
   * `use_backend %[…]` or an SPOE config that could not be read. Any backend may be in use.
   */
  readonly anyBackendMayBeUsed: boolean;
  /** Names other references resolve to, as built by `collectDefinedNames`. */
  readonly definedNames: ReadonlySet<string>;
}

/** Largest SPOE config file read to find the backend its agent uses. */
export const MAX_SPOE_CONFIG_BYTES = 256 * 1024;
const ROUTING_KEYWORDS: ReadonlySet<string> = new Set(['use_backend', 'default_backend']);
/** A sample fetch or converter call; bounded so the scan stays linear. */
const FUNCTION_CALL = /([a-z][a-z0-9_.]{0,63})\(([^()]{0,512})\)/g;
/** Fetches and converters whose arguments name a backend or a stick table (which lives in a proxy). */
const PROXY_FUNCTIONS: ReadonlySet<string> = new Set([
  'nbsrv', 'queue', 'avg_queue', 'connslots', 'in_table',
  'be_conn', 'be_conn_free', 'be_sess_rate',
]);
const PROXY_FUNCTION_PREFIXES: readonly string[] = ['sc_', 'sc0_', 'sc1_', 'sc2_', 'src_', 'table_', 'srv_'];
/** Addresses naming a proxy: `log backend@<be>`, reverse HTTP `bind rhttp@<be>/<srv>`. */
const PROXY_ADDRESS_PREFIXES: readonly string[] = ['backend@', 'rhttp@'];
const SPOE_USE_BACKEND = /^\s*use-backend\s+(\S{1,256})/gm;

function isProxyFunction(name: string): boolean {
  return PROXY_FUNCTIONS.has(name) || PROXY_FUNCTION_PREFIXES.some((p) => name.startsWith(p));
}

/** `app/srv1` → `app`; a bare `srv1` names a server of the current proxy. */
function proxyPart(value: string): string {
  return value.split('/')[0]?.trim().toLowerCase() ?? '';
}

interface Collector {
  readonly backendRefs: Set<string>;
  readonly defaultsRefs: Set<string>;
  anyBackendMayBeUsed: boolean;
}

function collectFunctionRefs(arg: DirectiveArg, out: Set<string>): void {
  for (const match of arg.value.toLowerCase().matchAll(FUNCTION_CALL)) {
    if (!match[1] || !isProxyFunction(match[1])) continue;
    for (const param of (match[2] ?? '').split(',')) out.add(proxyPart(param));
  }
}

/**
 * @param directive - Any directive.
 * @returns The file named by a `filter spoe … config <file>` line, or `undefined` for any other line.
 */
export function spoeConfigReference(directive: HaproxyDirective): string | undefined {
  const args = directive.args.map((a) => a.value);
  if (directive.keyword.value.toLowerCase() !== 'filter' || args[0]?.toLowerCase() !== 'spoe') return undefined;
  const configIndex = args.findIndex((a) => a.toLowerCase() === 'config');
  return configIndex >= 0 ? args[configIndex + 1] : undefined;
}

function collectSpoeRefs(directive: HaproxyDirective, files: FileLookup | undefined, out: Collector): void {
  if (directive.args[0]?.value.toLowerCase() !== 'spoe') return;
  const reference = spoeConfigReference(directive);
  const read = reference ? files?.readReferenced?.(reference, MAX_SPOE_CONFIG_BYTES) : undefined;
  if (!read) {
    out.anyBackendMayBeUsed = true;
    return;
  }
  for (const match of read.contents.toString('utf8').matchAll(SPOE_USE_BACKEND)) {
    if (match[1]) out.backendRefs.add(match[1].toLowerCase());
  }
}

function collectDirectiveRefs(directive: HaproxyDirective, files: FileLookup | undefined, out: Collector): void {
  const kw = directive.keyword.value.toLowerCase();
  const { args } = directive;
  if (ROUTING_KEYWORDS.has(kw) && args[0]) {
    if (isDynamicName(args[0].value)) out.anyBackendMayBeUsed = true;
    else out.backendRefs.add(args[0].value.toLowerCase());
  }
  if (kw === 'filter') collectSpoeRefs(directive, files, out);
  if (kw === 'stats' && args[0]?.value.toLowerCase() === 'scope' && args[1]) out.backendRefs.add(args[1].value.toLowerCase());
  args.forEach((arg, i) => {
    const value = arg.value.toLowerCase();
    const next = args[i + 1];
    if (value === 'table' && next) {
      if (isDynamicName(next.value)) out.anyBackendMayBeUsed = true;
      else out.backendRefs.add(proxyPart(next.value));
    } else if (value === 'track' && next) {
      const proxy = proxyPart(next.value);
      if (next.value.includes('/') && isDynamicName(proxy)) out.anyBackendMayBeUsed = true;
      else if (!isDynamicName(proxy)) out.backendRefs.add(proxy);
    }
    const prefix = PROXY_ADDRESS_PREFIXES.find((p) => value.startsWith(p));
    if (prefix) out.backendRefs.add(proxyPart(value.slice(prefix.length)));
    collectFunctionRefs(arg, out.backendRefs);
  });
}

function addSectionName(section: HaproxySection, backends: Set<string>, defaults: Set<string>, caches: Set<string>): void {
  if (!section.name) return;
  const name = section.name.toLowerCase();
  if (section.type === 'backend' || section.type === 'listen') backends.add(name);
  if (section.type === 'defaults') defaults.add(name);
  if (section.type === 'cache') caches.add(name);
}

/** Which proxies inherit a `defaults` section without naming it. */
export interface ImplicitDefaults {
  /** Each `defaults` section used that way, with the first proxy that does. */
  readonly users: ReadonlyMap<HaproxySection, HaproxySection>;
  /** The last `defaults` section of the document, inherited by proxies of configs loaded after it. */
  readonly last: HaproxySection | undefined;
  /** Whether a proxy without `from` precedes every `defaults` section of the document. */
  readonly inheritsEarlier: boolean;
}

/**
 * Resolves implicit inheritance: a proxy without `from` takes the last `defaults`
 * section above it, named or not. `defaults` sections themselves only inherit via `from`.
 *
 * @param doc - Parsed document.
 * @returns The implicitly used `defaults` sections.
 */
export function resolveImplicitDefaults(doc: HaproxyDocument): ImplicitDefaults {
  const users = new Map<HaproxySection, HaproxySection>();
  let last: HaproxySection | undefined;
  let inheritsEarlier = false;
  for (const section of doc.sections) {
    if (section.type === 'defaults') last = section;
    if (!PROXY_SECTIONS.has(section.type) || section.from) continue;
    if (!last) inheritsEarlier = true;
    else if (!users.has(last)) users.set(last, section);
  }
  return { users, last, inheritsEarlier };
}

/**
 * Collects the names a config defines and the backend/defaults names it references.
 *
 * @param doc - Parsed document.
 * @param files - Lookup used to read SPOE agent configs; without it an SPOE filter marks every backend as possibly used.
 * @returns The document's symbols.
 */
export function collectConfigSymbols(doc: HaproxyDocument, files?: FileLookup): ConfigSymbols {
  const backends = new Set<string>();
  const defaults = new Set<string>();
  const caches = new Set<string>();
  const out: Collector = { backendRefs: new Set(), defaultsRefs: new Set(), anyBackendMayBeUsed: false };
  for (const section of doc.sections) {
    addSectionName(section, backends, defaults, caches);
    if (section.from) out.defaultsRefs.add(section.from.value.toLowerCase());
    for (const directive of section.directives) collectDirectiveRefs(directive, files, out);
  }
  const inheritsEarlierDefaults = resolveImplicitDefaults(doc).inheritsEarlier;
  return { backends, defaults, caches, ...out, inheritsEarlierDefaults, definedNames: collectDefinedNames(doc) };
}

/**
 * Merges the symbols of several configs, as HAProxy does when loading them together (`-f conf.d/`).
 *
 * @param all - Symbols of each config.
 * @returns Their union.
 */
export function mergeConfigSymbols(all: readonly ConfigSymbols[]): ConfigSymbols {
  const union = (pick: (s: ConfigSymbols) => ReadonlySet<string>): Set<string> =>
    new Set(all.flatMap((s) => [...pick(s)]));
  return {
    backends: union((s) => s.backends),
    defaults: union((s) => s.defaults),
    caches: union((s) => s.caches),
    backendRefs: union((s) => s.backendRefs),
    defaultsRefs: union((s) => s.defaultsRefs),
    inheritsEarlierDefaults: all.some((s) => s.inheritsEarlierDefaults),
    anyBackendMayBeUsed: all.some((s) => s.anyBackendMayBeUsed),
    definedNames: union((s) => s.definedNames),
  };
}
