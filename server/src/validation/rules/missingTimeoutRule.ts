import { Diagnostic } from 'vscode-languageserver/node';
import { HaproxyDocument, HaproxySection } from '../../parser/ast';
import { keywordOf, ruleWarning } from './shared';

const MODES_CHECKED: ReadonlySet<string> = new Set(['http', 'tcp']);
const SERVER_KEYWORDS: ReadonlySet<string> = new Set(['server', 'server-template']);

/** What a proxy inherits or sets itself, as far as HAProxy's missing-timeouts check cares. */
interface TimeoutState {
  readonly timeouts: ReadonlySet<string>;
  readonly mode: string | undefined;
  readonly disabled: boolean;
}

function ownState(section: HaproxySection): TimeoutState {
  const timeouts = new Set<string>();
  let mode: string | undefined;
  let disabled = false;
  for (const dir of section.directives) {
    const kw = keywordOf(dir);
    if (kw === 'timeout' && dir.args[0]) timeouts.add(dir.args[0].value.toLowerCase());
    if (kw === 'mode' && dir.args[0]) mode = dir.args[0].value.toLowerCase();
    if (kw === 'disabled') disabled = true;
  }
  return { timeouts, mode, disabled };
}

function merge(parent: TimeoutState, child: TimeoutState): TimeoutState {
  return {
    timeouts: new Set([...parent.timeouts, ...child.timeouts]),
    mode: child.mode ?? parent.mode,
    disabled: child.disabled || parent.disabled,
  };
}

const EMPTY: TimeoutState = { timeouts: new Set(), mode: undefined, disabled: false };

/**
 * Resolves the effective state of every section, following `from <name>` or,
 * without it, the last `defaults` section written above. Returns `undefined`
 * for a section whose parent is not in this file — its inheritance is unknown.
 */
function resolveStates(doc: HaproxyDocument): Map<HaproxySection, TimeoutState | undefined> {
  const states = new Map<HaproxySection, TimeoutState | undefined>();
  const namedDefaults = new Map<string, HaproxySection>();
  let lastDefaults: HaproxySection | undefined;
  for (const section of doc.sections) {
    let parent: TimeoutState | undefined = EMPTY;
    if (section.from) {
      const named = namedDefaults.get(section.from.value.toLowerCase());
      parent = named ? states.get(named) : undefined;
    } else if (lastDefaults && section.type !== 'defaults') {
      parent = states.get(lastDefaults);
    }
    states.set(section, parent && merge(parent, ownState(section)));
    if (section.type === 'defaults') {
      lastDefaults = section;
      if (section.name) namedDefaults.set(section.name.toLowerCase(), section);
    }
  }
  return states;
}

/** Same conditions as HAProxy's "missing timeouts for <proxy>" startup warning. */
function missingTimeouts(section: HaproxySection, state: TimeoutState): string[] {
  const missing: string[] = [];
  const has = (name: string): boolean => state.timeouts.has(name);
  const mode = state.mode ?? 'tcp';
  if (section.type !== 'backend' && !has('client')) missing.push('client');
  const hasServers = section.directives.some((d) => SERVER_KEYWORDS.has(keywordOf(d)));
  if (section.type !== 'frontend' && hasServers) {
    if (!has('connect')) missing.push('connect');
    if (!has('server') && (mode === 'http' || !has('tunnel'))) missing.push('server');
  }
  return missing;
}

function isFragment(doc: HaproxyDocument): boolean {
  return !doc.sections.some((s) => s.type === 'global' || s.type === 'defaults');
}

/**
 * Warns when a frontend, backend or listen section has no client/connect/server
 * timeout of its own nor through `defaults`. HAProxy starts anyway but warns,
 * and idle connections can then stay open indefinitely.
 *
 * Files with neither `global` nor `defaults` are skipped: they are usually
 * fragments loaded next to a file that holds the defaults.
 *
 * @param doc - Parsed document.
 * @returns One warning per proxy with missing timeouts.
 */
export function missingTimeoutRule(doc: HaproxyDocument): Diagnostic[] {
  if (isFragment(doc)) return [];
  const out: Diagnostic[] = [];
  for (const [section, state] of resolveStates(doc)) {
    if (section.type !== 'frontend' && section.type !== 'backend' && section.type !== 'listen') continue;
    if (!state || state.disabled || !MODES_CHECKED.has(state.mode ?? 'tcp')) continue;
    const missing = missingTimeouts(section, state);
    if (missing.length === 0) continue;
    const names = missing.map((m) => `'timeout ${m}'`).join(', ');
    out.push(ruleWarning(section.nameToken?.range ?? section.headerRange,
      `${section.type} '${section.name}' has no ${names}, neither here nor in its defaults section. ` +
      'HAProxy warns about missing timeouts and idle connections may never be closed. ' +
      `Set ${names} here or in defaults (e.g. 'timeout ${missing[0]} 30s').`));
  }
  return out;
}
