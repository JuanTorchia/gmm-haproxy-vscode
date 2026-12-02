import { HaproxyParser } from '../../server/src/parser/parser';
import { HaproxyDocument } from '../../server/src/parser/ast';
import { Diagnostic } from '../__mocks__/vscode-languageserver';

const parser = new HaproxyParser();

/** Parses config lines into a document for lint-rule tests. */
export function parseLines(...lines: string[]): HaproxyDocument {
  return parser.parse(lines.join('\n'), 'file:///etc/haproxy/haproxy.cfg');
}

/** Narrows server diagnostics to the test mock shape and returns 1-based start lines. */
export function linesOf(diags: readonly unknown[]): number[] {
  return (diags as Diagnostic[]).map((d) => d.range.start.line + 1);
}
