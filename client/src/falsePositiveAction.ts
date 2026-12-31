import {
  CodeAction,
  CodeActionContext,
  CodeActionKind,
  Command,
  commands,
  Disposable,
  env,
  ExtensionContext,
  Uri,
  workspace,
} from 'vscode';
import { falsePositiveUrl, groupByRule, isRuleId, REPORT_FALSE_POSITIVE_COMMAND } from './falsePositiveReport';

/**
 * Adds one "Report false positive" action per rule after the fixes of the language server.
 *
 * It is never preferred, so Auto Fix keeps applying real fixes only.
 *
 * @param actions - Actions returned by the language server.
 * @param context - Diagnostics at the cursor and the kind of action requested.
 * @returns The server's actions, unchanged, followed by the reports.
 */
export function appendFalsePositiveActions(
  actions: readonly (CodeAction | Command)[] | null | undefined,
  context: Pick<CodeActionContext, 'diagnostics' | 'only'>
): (CodeAction | Command)[] {
  const own = [...(actions ?? [])];
  if (context.only && !context.only.contains(CodeActionKind.QuickFix)) return own;
  const reports = [...groupByRule(context.diagnostics)].map(([ruleId, diagnostics]) => {
    const title = `Report false positive (${ruleId})`;
    const action = new CodeAction(title, CodeActionKind.QuickFix);
    action.diagnostics = diagnostics;
    action.command = { command: REPORT_FALSE_POSITIVE_COMMAND, title, arguments: [ruleId] };
    return action;
  });
  return [...own, ...reports];
}

/**
 * Registers the command that opens the prefilled issue in the browser.
 *
 * @param context - Extension context, for the extension version.
 * @returns The command registration.
 */
export function registerReportFalsePositiveCommand(context: ExtensionContext): Disposable {
  return commands.registerCommand(REPORT_FALSE_POSITIVE_COMMAND, async (ruleId: unknown) => {
    if (!isRuleId(ruleId)) return;
    const { version } = context.extension.packageJSON as { version: string };
    const haproxyVersion = workspace.getConfiguration('haproxy').get<string>('version', '3.2');
    await env.openExternal(Uri.parse(falsePositiveUrl({ ruleId, extensionVersion: version, haproxyVersion })));
  });
}
