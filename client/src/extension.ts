import * as path from 'path';
import {
  ExtensionContext,
  window,
  commands,
  StatusBarAlignment,
  StatusBarItem,
  workspace,
} from 'vscode';
import {
  LanguageClient,
  LanguageClientOptions,
  ServerOptions,
  TransportKind,
} from 'vscode-languageclient/node';
import { restartLanguageServer, startLanguageServer } from './languageServerLifecycle';
import { registerHaproxyDetection } from './haproxyDetectionController';
import { createStartOnce, StartOnce, startWhenHaproxyAppears } from './lazyLanguageServer';
import { registerRatingPrompt } from './ratingPromptController';
import { registerGitHubCommand } from './githubCommand';
import { appendFalsePositiveActions, registerReportFalsePositiveCommand } from './falsePositiveAction';
import { filterCertViewLenses, isCertViewInstalled, OPEN_IN_CERTVIEW_COMMAND, openInCertView } from './certView';

let client: LanguageClient | undefined;
let statusBarItem: StatusBarItem | undefined;

export function activate(context: ExtensionContext): void {
  try {
    const lsClient = createLanguageClient(context);
    const statusBar = createStatusBarItem(context);
    client = lsClient;
    statusBarItem = statusBar;

    const server = createStartOnce(() =>
      startLanguageServer(lsClient, {
        onStarted: () => updateStatusBar(statusBar),
        showErrorMessage: window.showErrorMessage,
      })
    );

    registerCommands(context, lsClient, statusBar, server);
    registerHaproxyDetection(context);
    registerRatingPrompt(context, lsClient);
    startWhenHaproxyAppears(context, () => void server.start());
  } catch (err) {
    void window.showErrorMessage(
      `HAProxy extension failed to activate: ${String(err)}. Check the HAProxy output channel.`
    );
  }
}

export function deactivate(): Thenable<void> | undefined {
  statusBarItem?.dispose();
  return client?.stop();
}

function createLanguageClient(context: ExtensionContext): LanguageClient {
  const serverModule = context.asAbsolutePath(path.join('server', 'out', 'server.js'));

  const serverOptions: ServerOptions = {
    run: { module: serverModule, transport: TransportKind.ipc },
    debug: {
      module: serverModule,
      transport: TransportKind.ipc,
      options: { execArgv: ['--nolazy', '--inspect=6009'] },
    },
  };

  const clientOptions: LanguageClientOptions = {
    documentSelector: [
      { scheme: 'file', language: 'haproxy' },
      { scheme: 'file', language: 'yaml' },
      { scheme: 'file', language: 'helm' },
    ],
    synchronize: {
      fileEvents: workspace.createFileSystemWatcher('**/*.{cfg,conf,yaml,yml}'),
    },
    outputChannelName: 'HAProxy',
    traceOutputChannel: window.createOutputChannel('HAProxy (Trace)', { log: true }),
    // Certificate hovers link to "Open in CertView"; trust only that command.
    markdown: { isTrusted: { enabledCommands: [OPEN_IN_CERTVIEW_COMMAND] } },
    middleware: {
      provideCodeLenses: async (document, token, next) => {
        const lenses = await next(document, token);
        return lenses ? filterCertViewLenses(lenses, isCertViewInstalled()) : lenses;
      },
      provideCodeActions: async (document, range, actionContext, token, next) =>
        appendFalsePositiveActions(await next(document, range, actionContext, token), actionContext),
    },
  };

  return new LanguageClient('haproxy', 'HAProxy Language Server', serverOptions, clientOptions);
}

function createStatusBarItem(context: ExtensionContext): StatusBarItem {
  const item = window.createStatusBarItem(StatusBarAlignment.Right, 100);
  item.command = 'haproxy.selectVersion';
  item.tooltip = 'Click to change HAProxy validation version';
  context.subscriptions.push(item);
  return item;
}

function updateStatusBar(item: StatusBarItem | undefined): void {
  if (!item) return;
  const version = workspace.getConfiguration('haproxy').get<string>('version', '3.2');
  item.text = `$(server) HAProxy: ${version}`;
  item.show();
}

function registerCommands(
  context: ExtensionContext,
  lsClient: LanguageClient,
  statusBar: StatusBarItem,
  server: StartOnce
): void {
  context.subscriptions.push(
    commands.registerCommand('haproxy.restartServer', async () => {
      if (!server.hasStarted()) {
        await server.start();
        return;
      }
      await restartLanguageServer(lsClient, {
        onStarted: () => updateStatusBar(statusBar),
        showErrorMessage: window.showErrorMessage,
        showInformationMessage: window.showInformationMessage,
      });
    })
  );

  context.subscriptions.push(commands.registerCommand(OPEN_IN_CERTVIEW_COMMAND, openInCertView));
  context.subscriptions.push(registerGitHubCommand());
  context.subscriptions.push(registerReportFalsePositiveCommand(context));

  context.subscriptions.push(
    commands.registerCommand('haproxy.selectVersion', async () => {
      const versions = ['2.4', '2.6', '2.8', '3.0', '3.1', '3.2', '3.3', '3.4', '3.5'];
      const current = workspace.getConfiguration('haproxy').get<string>('version', '3.2');
      const selected = await window.showQuickPick(
        versions.map((v) => ({
          label:
            v === '3.5' ? `${v} (latest stable)` :
            v === '3.4' ? `${v} (latest LTS)` :
            v === '3.2' ? `${v} (LTS)` :
            v === '2.8' ? `${v} (LTS)` :
            v === '3.1' || v === '2.4' ? `${v} (EOL)` : v,
          description: v === current ? '● active' : '',
          version: v,
        })),
        { placeHolder: `Current: HAProxy ${current} — select version to validate against` }
      );
      if (selected) {
        await workspace
          .getConfiguration('haproxy')
          .update('version', selected.version);
        await server.start();
      }
    })
  );

  context.subscriptions.push(
    workspace.onDidChangeConfiguration((e: { affectsConfiguration: (s: string) => boolean }) => {
      if (e.affectsConfiguration('haproxy.version') && server.hasStarted()) {
        updateStatusBar(statusBar);
      }
    })
  );
}
