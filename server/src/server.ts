import {
  createConnection,
  TextDocuments,
  ProposedFeatures,
  InitializeParams,
  InitializeResult,
  TextDocumentSyncKind,
  DidChangeConfigurationNotification,
  CompletionItem,
  TextDocumentPositionParams,
  HoverParams,
  Hover,
  DocumentFormattingParams,
  TextEdit,
  DocumentSymbol,
  DocumentSymbolParams,
  Location,
  DefinitionParams,
  CodeAction,
  CodeActionParams,
  FoldingRange,
  FoldingRangeParams,
  DocumentHighlight,
  DocumentHighlightParams,
  ReferenceParams,
  WorkspaceEdit,
  RenameParams,
  PrepareRenameParams,
  CodeLens,
  CodeLensParams,
  LSPErrorCodes,
  ResponseError,
} from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { CompletionProvider } from './completion/completionProvider';
import { HoverProvider } from './hover/hoverProvider';
import { FormattingProvider } from './formatting/formatter';
import { SymbolsProvider } from './symbols/symbolsProvider';
import { DefinitionProvider } from './definition/definitionProvider';
import { CodeActionsProvider } from './codeactions/codeActionsProvider';
import { FoldingProvider } from './folding/foldingProvider';
import { VersionRegistry } from './registry/versionRegistry';
import { ServerSettings, DEFAULT_SETTINGS, parseServerSettings } from './settings';
import { DocumentHighlightProvider } from './highlights/documentHighlightProvider';
import { ReferencesProvider } from './references/referencesProvider';
import { RenameError, RenameProvider } from './rename/renameProvider';
import { DocumentState } from './documentState';
import { DocumentPipeline } from './documentPipeline';
import { createFileLookup, uriToPath } from './fileLookup';
import { CertificateLoader } from './certificates/certificateLoader';
import { provideCertificateHover } from './hover/certificateHover';
import { provideCertificateLenses } from './codelens/certificateLens';
import { provideCertificateDefinition } from './definition/certificateDefinition';
import { provideKubernetesIngressCompletions, provideKubernetesIngressHover } from './ingress/providers';

const INCOMPLETE_RENAME_MESSAGE =
  'Some configs of this workspace are too large or could not be read, so the rename did not check them. ' +
  'Search them for the old name before reloading HAProxy.';

const connection = createConnection(ProposedFeatures.all);
const documents = new TextDocuments<TextDocument>(TextDocument);

const documentState = new DocumentState();
const astCache = documentState.astCache;

let settings: ServerSettings = { ...DEFAULT_SETTINGS };
let registry: VersionRegistry;
let hasConfigurationCapability = false;
let workspaceRoots: readonly string[] = [];

const pipeline = new DocumentPipeline(connection, documentState, () => ({ settings, registry, workspaceRoots }));

connection.onInitialize((params: InitializeParams): InitializeResult => {
  hasConfigurationCapability = !!(
    params.capabilities.workspace && params.capabilities.workspace.configuration
  );

  registry = new VersionRegistry();
  workspaceRoots = (params.workspaceFolders ?? [])
    .map((folder) => uriToPath(folder.uri))
    .filter((root): root is string => root !== undefined);

  return {
    capabilities: {
      textDocumentSync: TextDocumentSyncKind.Incremental,
      completionProvider: {
        resolveProvider: false,
        triggerCharacters: [' ', '\n', '/', '.'],
      },
      hoverProvider: true,
      documentFormattingProvider: true,
      documentSymbolProvider: true,
      definitionProvider: true,
      referencesProvider: true,
      documentHighlightProvider: true,
      renameProvider: { prepareProvider: true },
      codeActionProvider: true,
      codeLensProvider: { resolveProvider: false },
      foldingRangeProvider: true,
    },
  };
});

connection.onInitialized(() => {
  if (hasConfigurationCapability) {
    void connection.client.register(DidChangeConfigurationNotification.type, undefined);
  }
  void refreshSettings();
});

connection.onDidChangeConfiguration(() => {
  void refreshSettings().then(() => {
    documents.all().forEach((doc) => pipeline.revalidate(doc));
  });
});

documents.onDidOpen((event) => pipeline.refresh(event.document));

documents.onDidChangeContent((event) => {
  pipeline.refresh(event.document);
  // Other open configs may resolve names against this one (`-f conf.d/`).
  documents.all().filter((doc) => doc.uri !== event.document.uri).forEach((doc) => pipeline.revalidate(doc));
});

documents.onDidClose((event) => {
  documentState.release(event.document.uri);
  void connection.sendDiagnostics({ uri: event.document.uri, diagnostics: [] });
});

connection.onShutdown(() => {
  documentState.releaseAll();
});

connection.onExit(() => {
  documentState.releaseAll();
});

connection.onCompletion((params: TextDocumentPositionParams): CompletionItem[] => {
  if (!settings.completionEnabled) return [];
  const doc = documents.get(params.textDocument.uri);
  const ingress = documentState.ingressCache.get(params.textDocument.uri);
  if (doc && ingress) {
    const lineStart = doc.offsetAt({ line: params.position.line, character: 0 });
    return provideKubernetesIngressCompletions(
      ingress,
      params.position,
      doc.getText().slice(lineStart, doc.offsetAt(params.position))
    );
  }
  const ast = astCache.get(params.textDocument.uri);
  if (!doc || !ast) return [];

  // Extract the text of the current line up to the cursor for context detection.
  const lineStart = doc.offsetAt({ line: params.position.line, character: 0 });
  const cursorOffset = doc.offsetAt(params.position);
  const linePrefix = doc.getText().slice(lineStart, cursorOffset);

  const provider = new CompletionProvider(registry, settings.version);
  return provider.provideCompletions(ast, params.position, linePrefix);
});

connection.onHover((params: HoverParams): Hover | null => {
  const doc = documents.get(params.textDocument.uri);
  const ingress = documentState.ingressCache.get(params.textDocument.uri);
  if (ingress) return provideKubernetesIngressHover(ingress, params.position);
  const ast = astCache.get(params.textDocument.uri);
  if (!doc || !ast) return null;
  const certificate = provideCertificateHover(ast, params.position, certificateLoader(doc.uri));
  if (certificate) return certificate;
  const provider = new HoverProvider(registry, settings.version);
  return provider.provideHover(ast, params.position);
});

connection.onCodeLens((params: CodeLensParams): CodeLens[] => {
  const ast = astCache.get(params.textDocument.uri);
  if (!ast || !settings.certViewCodeLens) return [];
  return provideCertificateLenses(ast, certificateLoader(params.textDocument.uri));
});

connection.onFoldingRanges((params: FoldingRangeParams): FoldingRange[] => {
  const ast = astCache.get(params.textDocument.uri);
  const doc = documents.get(params.textDocument.uri);
  if (!ast || !doc) return [];
  return new FoldingProvider().provideFoldingRanges(ast, doc.getText());
});

connection.onCodeAction((params: CodeActionParams): CodeAction[] => {
  const ast = astCache.get(params.textDocument.uri);
  if (!ast) return [];
  return new CodeActionsProvider().provideCodeActions(ast, params.range, params.context.diagnostics);
});

connection.onDefinition((params: DefinitionParams): Location | null => {
  const ast = astCache.get(params.textDocument.uri);
  if (!ast) return null;
  return provideCertificateDefinition(ast, params.position, certificateLoader(params.textDocument.uri)) ??
    new DefinitionProvider().provideDefinition(ast, params.position);
});

connection.onDocumentHighlight((params: DocumentHighlightParams): DocumentHighlight[] => {
  const ast = astCache.get(params.textDocument.uri);
  if (!ast) return [];
  return new DocumentHighlightProvider().provideHighlights(ast, params.position);
});

connection.onReferences((params: ReferenceParams): Location[] => {
  const ast = astCache.get(params.textDocument.uri);
  if (!ast) return [];
  return new ReferencesProvider().provideReferences(ast, params.position, params.context.includeDeclaration);
});

connection.onPrepareRename((params: PrepareRenameParams) => {
  const ast = astCache.get(params.textDocument.uri);
  if (!ast) return null;
  return new RenameProvider().prepareRename(ast, params.position, () => pipeline.relatedConfigs(ast).documents);
});

connection.onRenameRequest((params: RenameParams): WorkspaceEdit | ResponseError | null => {
  const ast = astCache.get(params.textDocument.uri);
  if (!ast) return null;
  const { documents: related, incomplete } = pipeline.relatedConfigs(ast);
  try {
    const edit = new RenameProvider().provideRename(ast, params.position, params.newName, () => related);
    if (edit && incomplete) void connection.window.showWarningMessage(INCOMPLETE_RENAME_MESSAGE);
    return edit;
  } catch (error) {
    if (error instanceof RenameError) return new ResponseError(LSPErrorCodes.RequestFailed, error.message);
    throw error;
  }
});

connection.onDocumentSymbol((params: DocumentSymbolParams): DocumentSymbol[] => {
  const ast = astCache.get(params.textDocument.uri);
  if (!ast) return [];
  return new SymbolsProvider().provideSymbols(ast);
});

connection.onDocumentFormatting((params: DocumentFormattingParams): TextEdit[] => {
  const doc = documents.get(params.textDocument.uri);
  if (!doc || documentState.ingressCache.has(params.textDocument.uri)) return [];
  const provider = new FormattingProvider();
  return provider.format(doc, params.options);
});

function certificateLoader(uri: string): CertificateLoader {
  return new CertificateLoader(createFileLookup(uri, workspaceRoots), settings.certificates.allowOutsideWorkspace);
}

async function refreshSettings(): Promise<void> {
  if (!hasConfigurationCapability) return;
  try {
    const config: unknown = await connection.workspace.getConfiguration('haproxy');
    settings = parseServerSettings(config);
  } catch {
    connection.console.error('Failed to retrieve HAProxy settings, using defaults.');
  }
}

documents.listen(connection);
connection.listen();
