import { CodeAction, CodeActionKind, Diagnostic, Range, TextEdit, WorkspaceEdit } from 'vscode-languageserver/node';
import { HaproxyDocument } from '../parser/ast';
import { isTextFix } from '../validation/tls/tlsDiagnostics';

/**
 * Deprecated or removed directives where a direct text substitution is safe.
 * key = old directive name (lowercase), value = replacement text.
 */
export const SAFE_REPLACEMENTS: Record<string, string> = {
  'option forceclose': 'option httpclose',
  redispatch: 'option redispatch',
  redisp: 'option redispatch',
};

/** Diagnostic messages that name a deprecated directive or one the selected version refuses. */
const OBSOLETE_DIRECTIVE = /^'([^']+)' (?:is deprecated since|was removed in) HAProxy/;

/** Prefixes that invert or reset the keyword after them; the replacement keeps them. */
const INVERSION_PREFIXES: ReadonlySet<string> = new Set(['no', 'default']);

function textFixAction(uri: string, diag: Diagnostic, title: string, newText: string): CodeAction {
  return {
    title,
    kind: CodeActionKind.QuickFix,
    diagnostics: [diag],
    edit: { changes: { [uri]: [TextEdit.replace(diag.range, newText)] } },
    isPreferred: true,
  };
}

/**
 * Provides "Quick Fix" code actions for deprecated or removed HAProxy directives and for
 * lint diagnostics that carry a safe replacement in `data` (TLS lint).
 *
 * Only offers fixes where the replacement is a safe 1:1 keyword substitution.
 * Complex migrations (reqrep → http-request replace-value) are intentionally
 * excluded: the migration hint in the diagnostic message is sufficient guidance.
 */
export class CodeActionsProvider {
  provideCodeActions(
    doc: HaproxyDocument,
    _range: Range,
    diagnostics: Diagnostic[]
  ): CodeAction[] {
    const actions: CodeAction[] = [];

    for (const diag of diagnostics) {
      if (isTextFix(diag.data)) {
        actions.push(textFixAction(doc.uri, diag, diag.data.title, diag.data.newText));
        continue;
      }
      if (typeof diag.message !== 'string') continue;
      const match = OBSOLETE_DIRECTIVE.exec(diag.message);
      if (!match) continue;

      const directiveName = match[1].toLowerCase();
      const replacement = SAFE_REPLACEMENTS[directiveName];
      if (!replacement) continue;

      // Find the directive in the AST to get its full line range for the edit
      const directiveRange = this.findDirectiveRange(doc, diag.range, directiveName);
      if (!directiveRange) continue;

      const edit: WorkspaceEdit = {
        changes: {
          [doc.uri]: [
            TextEdit.replace(directiveRange, replacement),
          ],
        },
      };

      actions.push({
        title: `Replace '${directiveName}' with '${replacement}'`,
        kind: CodeActionKind.QuickFix,
        diagnostics: [diag],
        edit,
        isPreferred: true,
      });
    }

    return actions;
  }

  /**
   * Finds the exact keyword range of a directive that starts at the given
   * diagnostic range, so the TextEdit replaces only the keyword tokens.
   */
  private findDirectiveRange(
    doc: HaproxyDocument,
    diagRange: Range,
    directiveName: string
  ): Range | null {
    const targetLine = diagRange.start.line;

    for (const section of doc.sections) {
      for (const directive of section.directives) {
        if (directive.keyword.range.startLine !== targetLine) continue;

        const words = [directive.keyword, ...directive.args];
        const first = INVERSION_PREFIXES.has(words[0].value.toLowerCase()) ? 1 : 0;
        const matched = words.slice(first, first + directiveName.split(' ').length);
        if (matched.map((w) => w.value.toLowerCase()).join(' ') !== directiveName) continue;

        return {
          start: { line: targetLine, character: matched[0].range.startCharacter },
          end: { line: targetLine, character: matched[matched.length - 1].range.endCharacter },
        };
      }
    }

    return null;
  }
}
