import { Diagnostic } from 'vscode-languageserver/node';
import { HaproxyDirective, HaproxyDocument } from '../../parser/ast';
import { ActionRulesets } from '../../data/actions';
import { ACTION_CATALOG } from '../../registry/upstreamKeywords';
import { VersionRegistry } from '../../registry/versionRegistry';
import { RuleContext, StickCounterLimit, ruleError, ruleWarning } from './shared';

/** Counters allocated without `tune.stick-counters` (MAX_SESS_STKCTR), and the only ones before 2.8. */
const DEFAULT_STICK_COUNTERS = 3;
const STICK_COUNTERS_SINCE = '2.8';
const STICK_COUNTERS = 'tune.stick-counters';
const TRACK_SC = /^track-sc(\d{1,3})$/;

/**
 * Maps a fully-resolved directive name (e.g. "tcp-request connection") to the
 * ActionRulesets key and the arg index that contains the action sub-keyword.
 */
const ACTION_DIRECTIVE_RULESETS: Record<string, { key: keyof ActionRulesets; actionArgIdx: number }> = {
  'http-request':            { key: 'httpReq', actionArgIdx: 0 },
  'http-response':           { key: 'httpRes', actionArgIdx: 0 },
  'http-after-response':     { key: 'httpAft', actionArgIdx: 0 },
  'tcp-request connection':  { key: 'tcpRqCon', actionArgIdx: 1 },
  'tcp-request session':     { key: 'tcpRqSes', actionArgIdx: 1 },
  'tcp-request content':     { key: 'tcpRqCnt', actionArgIdx: 1 },
  'tcp-response content':    { key: 'tcpRsCnt', actionArgIdx: 1 },
};

/**
 * Validates the action sub-keyword of rule directives such as
 * `http-request deny` or `tcp-request connection accept`.
 *
 * @param directive - The directive node to inspect.
 * @param context - Resolved directive metadata.
 * @returns An error for an unknown or misplaced action, a warning for a
 *   deprecated one; empty for directives that take no action.
 */
export function actionKeywordRule(directive: HaproxyDirective, context: RuleContext): Diagnostic[] {
  const { resolvedName, registry, version } = context;
  const mapping = ACTION_DIRECTIVE_RULESETS[resolvedName];
  if (!mapping) return [];

  const actionArg = directive.args[mapping.actionArgIdx];
  if (!actionArg) return []; // no action provided — incomplete line, nothing to check

  const actionName = stripParens(actionArg.value.toLowerCase());
  if (actionName.startsWith('lua.')) return [];
  const counter = TRACK_SC.exec(actionName);
  if (counter) {
    const message = trackScProblem(actionName, Number(counter[1]), context);
    if (message) return [ruleError('stick-counter-limit', actionArg.range, message)];
  }
  // track-sc3 and above only exist when tune.stick-counters allocates them; they behave as track-sc0.
  const lookupName = counter && Number(counter[1]) >= DEFAULT_STICK_COUNTERS ? 'track-sc0' : actionName;
  const action = ACTION_CATALOG.find((a) => a.name === lookupName);

  if (!action) {
    return [ruleError('unknown-action', actionArg.range, `Unknown ${resolvedName} action '${actionArg.value}'.`)];
  }
  if (registry.compareVersions(version, action.since) < 0) {
    return [ruleError('unavailable-action', actionArg.range,
      `'${actionName}' is not available in HAProxy ${version}; it was added in HAProxy ${action.since}. Raise haproxy.version or use another action.`)];
  }
  if (!action.rulesets[mapping.key]) {
    return [ruleError('invalid-action', actionArg.range, `'${actionName}' is not a valid action for '${resolvedName}'.`)];
  }
  if (resolvedName === 'tcp-request content' && actionName === 'capture' && context.sectionType === 'backend') {
    return [ruleError('wrong-section', actionArg.range,
      "'tcp-request content capture' is not allowed in a 'backend' section, which has no frontend capability. Move it to a frontend or listen section.")];
  }
  if (action.deprecated && registry.compareVersions(version, action.deprecated) >= 0) {
    return [ruleWarning('deprecated-action', actionArg.range, `'${actionName}' is deprecated since HAProxy ${action.deprecated}.`)];
  }
  return [];
}

/** Strip parenthesised arguments from an action/fetch token: set-var(x) → set-var */
function stripParens(raw: string): string {
  const idx = raw.indexOf('(');
  return idx === -1 ? raw : raw.slice(0, idx);
}

/**
 * Reads how many stick counters a config allocates, for checking `track-sc<N>` actions.
 *
 * @param doc - The parsed document.
 * @param registry - Registry used for version comparisons.
 * @param version - HAProxy version being validated against.
 * @returns The limit, or undefined when the document has no `global` section or sets it from the environment.
 */
export function stickCounterLimit(
  doc: HaproxyDocument,
  registry: VersionRegistry,
  version: string
): StickCounterLimit | undefined {
  if (registry.compareVersions(version, STICK_COUNTERS_SINCE) < 0) return { count: DEFAULT_STICK_COUNTERS, explicit: false };
  const globals = doc.sections.filter((s) => s.type === 'global');
  if (globals.length === 0) return undefined;
  const setting = globals.flatMap((s) => s.directives).filter((d) => d.keyword.value === STICK_COUNTERS).pop();
  if (!setting) return { count: DEFAULT_STICK_COUNTERS, explicit: false };
  const count = Number(setting.args[0]?.value);
  return Number.isInteger(count) ? { count, explicit: true } : undefined;
}

function trackScProblem(actionName: string, index: number, context: RuleContext): string | undefined {
  const limit = context.stickCounters;
  if (!limit || index < limit.count) return undefined;
  if (context.registry.compareVersions(context.version, STICK_COUNTERS_SINCE) < 0) {
    return `'${actionName}' is not available in HAProxy ${context.version}, which tracks track-sc0 to ` +
      `track-sc${DEFAULT_STICK_COUNTERS - 1} only; '${STICK_COUNTERS}' exists since HAProxy ${STICK_COUNTERS_SINCE}.`;
  }
  const current = limit.explicit ? `${limit.count}` : `${limit.count} (the default)`;
  return `'${actionName}' needs at least ${index + 1} stick counters, but '${STICK_COUNTERS}' is ${current}. ` +
    `Raise '${STICK_COUNTERS}' in the global section or use track-sc0 to track-sc${limit.count - 1}.`;
}
