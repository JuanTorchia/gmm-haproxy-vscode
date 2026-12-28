import { HaproxyDirective } from '../../parser/ast';
import { defaultsLink, resolveDefaultsParents } from '../../parser/defaultsInheritance';
import { keywordOf } from '../rules/shared';
import { TlsRuleContext, TlsSide, sideOf } from './tlsEndpoints';

export const MIN_VERSION_OPTION = 'ssl-min-ver';
const MAX_VERSION_OPTION = 'ssl-max-ver';
const NO_TLS13 = 'no-tlsv13';

/** Protocol versions, oldest first. */
const VERSIONS: readonly string[] = ['SSLv3', 'TLSv1.0', 'TLSv1.1', 'TLSv1.2', 'TLSv1.3'];

/** Options that set both the minimum and the maximum. */
export const FORCE_FLAGS: ReadonlyMap<string, string> = new Map([
  ['force-sslv3', 'SSLv3'],
  ['force-tlsv10', 'TLSv1.0'],
  ['force-tlsv11', 'TLSv1.1'],
  ['force-tlsv12', 'TLSv1.2'],
  ['force-tlsv13', 'TLSv1.3'],
]);

/** A line's options, weakest source first: global defaults, `default-server` lines, the line itself. */
type OptionLayers = readonly HaproxyDirective[];

/** For each directive, the option layers of every line it contributes to. */
export type LayersByDirective = ReadonlyMap<HaproxyDirective, readonly OptionLayers[]>;

/** A quick-fix edit, as the arguments the edited directive would end up with. */
export interface MinimumEdit {
  readonly directive: HaproxyDirective;
  readonly args: readonly string[];
}

/** Where an option was set. */
interface OptionSource {
  readonly text: string;
  readonly version: string;
  readonly line: number;
}

interface VersionRange {
  min?: OptionSource;
  max?: OptionSource;
  noTls13?: OptionSource;
}

/**
 * Collects every TLS line of the document with the options HAProxy merges into it.
 *
 * @param context - TLS rule context.
 * @returns The option layers, indexed by the directives in them.
 */
export function layersByDirective({ endpoints, sections }: TlsRuleContext): LayersByDirective {
  const out = new Map<HaproxyDirective, OptionLayers[]>();
  const add = (layers: OptionLayers): void => layers.forEach((d) => {
    const lines = out.get(d);
    if (lines) lines.push(layers);
    else out.set(d, [layers]);
  });
  const globals = (side: TlsSide): HaproxyDirective[] =>
    endpoints.globals.filter((g) => g.side === side && g.kind === 'options').map((g) => g.directive);
  const base = { bind: globals('bind'), server: globals('server') };
  add(base.bind);
  add(base.server);
  const parents = resolveDefaultsParents(sections.map(defaultsLink));
  const defaultServers: HaproxyDirective[][] = [];
  sections.forEach((section, index) => {
    const parent = parents[index];
    const inherited = typeof parent === 'number' ? [...(defaultServers[parent] ?? [])] : [];
    defaultServers.push(inherited);
    for (const directive of section.directives) {
      const side = sideOf(directive);
      if (!side) continue;
      add([...base[side], ...(side === 'server' ? inherited : []), directive]);
      if (keywordOf(directive) === 'default-server') inherited.push(directive);
    }
  });
  return out;
}

/** Merges option layers as HAProxy does: the last value of each option wins. */
function mergeRange(layers: OptionLayers, edit?: MinimumEdit): VersionRange {
  const range: VersionRange = {};
  for (const directive of layers) {
    const args = directive === edit?.directive ? edit.args : directive.args.map((a) => a.value);
    const line = directive.keyword.range.startLine + 1;
    args.forEach((arg, i) => {
      const next = args[i + 1] ?? '';
      const forced = FORCE_FLAGS.get(arg);
      if (forced) range.min = range.max = { text: arg, version: forced, line };
      else if (arg === MIN_VERSION_OPTION) range.min = { text: `${arg} ${next}`, version: next, line };
      else if (arg === MAX_VERSION_OPTION) range.max = { text: `${arg} ${next}`, version: next, line };
      else if (arg === NO_TLS13) range.noTls13 = { text: arg, version: 'TLSv1.3', line };
    });
  }
  return range;
}

/** What stands in the way of a new minimum on one line; a maximum that is not a literal version counts. */
function lineConflict(layers: OptionLayers, edit: MinimumEdit): string | undefined {
  const { min, max } = mergeRange(layers, edit);
  if (min && max && VERSIONS.indexOf(max.version) < VERSIONS.indexOf(min.version)) {
    return `First change '${max.text}' on line ${max.line}: HAProxy does not start when the minimum is above the maximum.`;
  }
  const before = mergeRange(layers);
  if (before.noTls13 && !before.min && !before.max) {
    return `First remove 'no-tlsv13' on line ${before.noTls13.line}: HAProxy ignores it once '${MIN_VERSION_OPTION}' is set.`;
  }
  return undefined;
}

/**
 * Checks whether raising the minimum TLS version keeps every line that inherits
 * the edited directive working: a lower `ssl-max-ver` leaves no version enabled,
 * which HAProxy refuses, and `no-tlsv13` stops having effect.
 *
 * @param lines - Result of {@link layersByDirective}.
 * @param edit - The directive a quick fix would change and its new arguments.
 * @returns What to change first, or `undefined` when the edit is safe.
 */
export function minimumConflict(lines: LayersByDirective, edit: MinimumEdit): string | undefined {
  for (const layers of lines.get(edit.directive) ?? []) {
    const conflict = lineConflict(layers, edit);
    if (conflict) return conflict;
  }
  return undefined;
}
