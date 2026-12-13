import { commands, Disposable, env, Uri, window } from 'vscode';
import { GITHUB_COMMAND, GITHUB_LINKS } from './githubLinks';

/**
 * Register the command that lets the user star the repository, report an issue or open Discussions.
 * @returns The command registration.
 */
export function registerGitHubCommand(): Disposable {
  return commands.registerCommand(GITHUB_COMMAND, async () => {
    const selected = await window.showQuickPick(GITHUB_LINKS, {
      placeHolder: 'HAProxy Config on GitHub',
    });
    if (selected) await env.openExternal(Uri.parse(selected.url));
  });
}
