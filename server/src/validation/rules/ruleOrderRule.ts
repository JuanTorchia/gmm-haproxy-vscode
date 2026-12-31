import { Diagnostic } from 'vscode-languageserver/node';
import { HaproxyDirective, HaproxyDocument } from '../../parser/ast';
import { PROXY_SECTIONS, keywordOf, ruleWarning, toRange } from './shared';

/**
 * Rule families in the order HAProxy evaluates them, regardless of line order.
 * Mirrors HAProxy's own "rule placed after ... will still be processed before"
 * startup warnings (cfgparse `warnif_misplaced_*`).
 */
const EVALUATION_ORDER: readonly string[] = [
  'tcp-request connection',
  'tcp-request session',
  'tcp-request content',
  'monitor fail',
  'http-request',
  'redirect',
  'use_backend',
  'use-server',
];

const TWO_WORD_FAMILIES: ReadonlySet<string> = new Set(['tcp-request', 'monitor']);

interface PlacedRule {
  readonly family: string;
  readonly rank: number;
  readonly directive: HaproxyDirective;
}

function classify(directive: HaproxyDirective): PlacedRule | undefined {
  const kw = keywordOf(directive);
  const family = TWO_WORD_FAMILIES.has(kw) ? `${kw} ${directive.args[0]?.value.toLowerCase() ?? ''}` : kw;
  const rank = EVALUATION_ORDER.indexOf(family);
  return rank === -1 ? undefined : { family, rank, directive };
}

/**
 * Picks the rule HAProxy would name: the earliest-evaluated family that runs after
 * `rule` yet sits above it, first occurrence of that family.
 */
function findShadowingRule(rule: PlacedRule, earlier: readonly PlacedRule[]): PlacedRule | undefined {
  let best: PlacedRule | undefined;
  for (const candidate of earlier) {
    if (candidate.rank <= rule.rank) continue;
    if (!best || candidate.rank < best.rank) best = candidate;
  }
  return best;
}

function misplacedMessage(rule: PlacedRule, after: PlacedRule): string {
  const line = after.directive.range.startLine + 1;
  return (
    `'${rule.family}' is written after the '${after.family}' rule on line ${line}, but HAProxy still runs it first: ` +
    `rules are evaluated by type (${EVALUATION_ORDER.join(' → ')}), not by line order. ` +
    `Move it above line ${line} so the file reads in the order HAProxy executes it.`
  );
}

/**
 * Warns when a rule is written after a rule that HAProxy evaluates later.
 * HAProxy itself prints the same warning at startup; this surfaces it while editing.
 *
 * @param doc - Parsed document.
 * @returns One warning per misplaced rule, linked to the rule it appears after.
 */
export function ruleOrderRule(doc: HaproxyDocument): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const section of doc.sections) {
    if (!PROXY_SECTIONS.has(section.type)) continue;
    const seen: PlacedRule[] = [];
    for (const directive of section.directives) {
      const rule = classify(directive);
      if (!rule) continue;
      const after = findShadowingRule(rule, seen);
      if (after) {
        const diagnostic = ruleWarning('rule-order', directive.keyword.range, misplacedMessage(rule, after));
        diagnostic.relatedInformation = [{
          location: { uri: doc.uri, range: toRange(after.directive.keyword.range) },
          message: `'${after.family}' rule that HAProxy evaluates after the misplaced '${rule.family}' rule`,
        }];
        out.push(diagnostic);
      }
      seen.push(rule);
    }
  }
  return out;
}
