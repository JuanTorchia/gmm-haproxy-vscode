import { Diagnostic } from 'vscode-languageserver/node';
import { HaproxyDirective, HaproxyDocument, HaproxySection } from '../../parser/ast';
import { conditionIndex, keywordOf, ruleInfo, ruleWarning, toRange } from './shared';

const USE_BACKEND = 'use_backend';
const DEFAULT_BACKEND = 'default_backend';

/**
 * A `use_backend` that always matches: no `if`/`unless` and a static target.
 * A dynamic target (`%[...]`) is excluded because a name that resolves to no
 * backend at runtime does not catch the request.
 */
function isCatchAll(directive: HaproxyDirective): boolean {
  if (keywordOf(directive) !== USE_BACKEND || conditionIndex(directive) !== -1) return false;
  const target = directive.args[0]?.value;
  return target !== undefined && !target.includes('%[');
}

function shadowed(
  directive: HaproxyDirective,
  catchAll: HaproxyDirective,
  uri: string
): Diagnostic | undefined {
  const kw = keywordOf(directive);
  if (kw !== USE_BACKEND && kw !== DEFAULT_BACKEND) return undefined;
  const line = catchAll.range.startLine + 1;
  const target = catchAll.args[0]?.value ?? '';
  const diagnostic = kw === USE_BACKEND
    ? ruleWarning('unreachable-backend', directive.keyword.range,
      `This 'use_backend' can never match: 'use_backend ${target}' on line ${line} has no condition and ` +
      `catches every request first. Add an 'if'/'unless' condition to line ${line} or move this rule above it.`)
    : ruleInfo('unused-default-backend', directive.keyword.range,
      `'default_backend' is never used: 'use_backend ${target}' on line ${line} has no condition and ` +
      `catches every request. Add a condition to line ${line} or remove one of the two.`);
  diagnostic.relatedInformation = [{
    location: { uri, range: toRange(catchAll.keyword.range) },
    message: `Unconditional 'use_backend ${target}'`,
  }];
  return diagnostic;
}

function checkSection(section: HaproxySection, uri: string, out: Diagnostic[]): void {
  const catchAll = section.directives.find(isCatchAll);
  if (!catchAll) return;
  for (const directive of section.directives) {
    if (directive === catchAll) continue;
    // default_backend applies wherever it is written; later use_backend lines only.
    const isLater = directive.range.startLine > catchAll.range.startLine;
    if (keywordOf(directive) === USE_BACKEND && !isLater) continue;
    const diagnostic = shadowed(directive, catchAll, uri);
    if (diagnostic) out.push(diagnostic);
  }
}

/**
 * Reports routing rules that can never take effect because an earlier
 * `use_backend` without a condition already catches every request.
 * Deliberately limited to that one provable case — overlapping conditions are
 * not compared, since ACL evaluation can depend on runtime state.
 *
 * @param doc - Parsed document.
 * @returns A warning per unreachable `use_backend` and an info for a dead `default_backend`.
 */
export function unreachableBackendRule(doc: HaproxyDocument): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const section of doc.sections) {
    if (section.type === 'frontend' || section.type === 'listen') checkSection(section, doc.uri, out);
  }
  return out;
}
