import { Diagnostic } from 'vscode-languageserver/node';
import { scanLine } from '../parser/tokenizer';

/** Longest comment text read: the marker plus a bounded list of IDs. */
const MAX_COMMENT_LENGTH = 600;
const DIRECTIVE = /^#\s{0,8}gmm-lint-disable-(next-line|line)(?=\s|$)/;

/** Rule IDs a line suppresses; an empty set means every diagnostic. */
type Suppressions = Map<number, Set<string>>;

function addSuppression(target: Suppressions, line: number, ids: readonly string[]): void {
  const existing = target.get(line);
  if (existing?.size === 0) return;
  if (ids.length === 0 || existing === undefined) {
    target.set(line, new Set(ids));
    return;
  }
  ids.forEach((id) => existing.add(id));
}

/** Finds the suppression comment on a line; the `#` may follow code or start the line. */
function parseComment(line: string): { kind: string; ids: string[] } | undefined {
  if (!line.includes('gmm-lint-disable-')) return undefined;
  const start = scanLine(line).commentStart;
  if (start === undefined) return undefined;
  const comment = line.slice(start, start + MAX_COMMENT_LENGTH);
  const match = DIRECTIVE.exec(comment);
  if (!match?.[1]) return undefined;
  const rest = comment.slice(match[0].length).split('#')[0] ?? '';
  const ids = rest.split(/[\s,]+/).filter((id) => id.length > 0);
  return { kind: match[1], ids };
}

/**
 * Collects `# gmm-lint-disable-line [ids]` and `# gmm-lint-disable-next-line [ids]`
 * comments. Shared syntax with gmm-nginx-vscode (see docs/tls-lint.md).
 *
 * @param text - Document text.
 * @returns Suppressed rule IDs per 0-based line; an empty set suppresses everything.
 */
export function collectSuppressions(text: string): Suppressions {
  const suppressions: Suppressions = new Map();
  if (!text.includes('gmm-lint-disable-')) return suppressions;
  text.split(/\r?\n/).forEach((line, index) => {
    const comment = parseComment(line);
    if (!comment) return;
    addSuppression(suppressions, comment.kind === 'line' ? index : index + 1, comment.ids);
  });
  return suppressions;
}

/**
 * Drops diagnostics whose start line is suppressed by a comment.
 *
 * @param diagnostics - Diagnostics produced for the document.
 * @param text - Document text.
 * @returns The diagnostics that are not suppressed.
 */
export function applySuppressions(diagnostics: readonly Diagnostic[], text: string): Diagnostic[] {
  const suppressions = collectSuppressions(text);
  if (suppressions.size === 0) return [...diagnostics];
  return diagnostics.filter((d) => {
    const ids = suppressions.get(d.range.start.line);
    if (!ids) return true;
    return ids.size > 0 && (d.code === undefined || !ids.has(String(d.code)));
  });
}
