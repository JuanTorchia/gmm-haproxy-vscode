import * as assert from 'assert';
import * as vscode from 'vscode';
import * as path from 'path';

const FIXTURE_PATH = path.resolve(__dirname, '../../../test/fixtures/basic.cfg');
const EXAMPLES_PATH = path.resolve(__dirname, '../../../examples');

async function openHaproxyDocument(file: string): Promise<vscode.TextDocument> {
  const uri = vscode.Uri.file(file);
  let doc = await vscode.workspace.openTextDocument(uri);
  await vscode.window.showTextDocument(doc);
  for (let i = 0; i < 20 && doc.languageId !== 'haproxy'; i++) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    doc = vscode.workspace.textDocuments.find((candidate) => candidate.uri.toString() === uri.toString()) ?? doc;
  }
  return doc;
}

async function waitForDiagnostics(doc: vscode.TextDocument): Promise<vscode.Diagnostic[]> {
  let diagnostics: vscode.Diagnostic[] = [];
  for (let i = 0; i < 40 && diagnostics.length === 0; i++) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    diagnostics = vscode.languages.getDiagnostics(doc.uri);
  }
  return diagnostics;
}

suite('Extension activation', () => {
  test('extension is present', () => {
    const ext = vscode.extensions.getExtension('gmm.gmm-haproxy-vscode');
    assert.ok(ext, 'Extension gmm.gmm-haproxy-vscode not found');
  });

  test('extension activates on haproxy file', async () => {
    const ext = vscode.extensions.getExtension('gmm.gmm-haproxy-vscode');
    assert.ok(ext);
    await ext!.activate();
    assert.strictEqual(ext!.isActive, true, 'Extension did not activate');
  });
});

suite('Language features on basic.cfg', () => {
  let doc: vscode.TextDocument;

  suiteSetup(async () => {
    const uri = vscode.Uri.file(FIXTURE_PATH);
    doc = await vscode.workspace.openTextDocument(uri);
    await vscode.window.showTextDocument(doc);
    for (let i = 0; i < 20 && doc.languageId !== 'haproxy'; i++) {
      await new Promise((r) => setTimeout(r, 250));
      doc = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString()) ?? doc;
    }
    // Wait for LSP to initialize and send diagnostics
    await new Promise((r) => setTimeout(r, 3000));
  });

  test('document language is haproxy', () => {
    assert.strictEqual(doc.languageId, 'haproxy');
  });

  test('no diagnostics on valid basic config', () => {
    const diags = vscode.languages.getDiagnostics(doc.uri);
    const errors = diags.filter((d) => d.severity === vscode.DiagnosticSeverity.Error);
    assert.strictEqual(errors.length, 0, `Unexpected errors: ${errors.map((e) => e.message).join(', ')}`);
  });

  test('completion items available on backend line', async () => {
    // Position inside the backend web section (line 44, after 4 spaces)
    const pos = new vscode.Position(44, 5);
    const items = await vscode.commands.executeCommand<vscode.CompletionList>(
      'vscode.executeCompletionItemProvider',
      doc.uri,
      pos
    );
    assert.ok(items && items.items.length > 0, 'No completion items returned');
  });

  test('hover returns content on balance directive', async () => {
    // Find the line with 'balance roundrobin' in backend web-backend (around line 47)
    const text = doc.getText();
    const lines = text.split('\n');
    const balanceLine = lines.findIndex((l) => l.trim().startsWith('balance roundrobin'));
    assert.ok(balanceLine >= 0, 'balance directive not found in fixture');

    const pos = new vscode.Position(balanceLine, 6);
    const hovers = await vscode.commands.executeCommand<vscode.Hover[]>(
      'vscode.executeHoverProvider',
      doc.uri,
      pos
    );
    assert.ok(hovers && hovers.length > 0, 'No hover result');
    const content = hovers[0]!.contents
      .map((c) => (typeof c === 'string' ? c : 'value' in c ? c.value : ''))
      .join('');
    assert.ok(content.length > 0, 'Empty hover content');
  });
});

suite('Escaped arguments', () => {
  test('navigates to the backend name immediately after an escaped hash', async () => {
    const doc = await openHaproxyDocument(path.join(path.dirname(FIXTURE_PATH), 'haproxy-escaping.cfg'));
    const definitions = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider', doc.uri, new vscode.Position(1, 20)
    );
    assert.strictEqual(definitions?.length, 1);
    const target = definitions[0];
    assert.strictEqual(target.uri.toString(), doc.uri.toString());
    assert.ok(target.range.isEqual(new vscode.Range(3, 8, 3, 9)));
    assert.strictEqual(doc.getText(target.range), 'b');
  });
});

suite('Content detection', () => {
  test('a non-HAProxy .conf keeps its language and gets no HAProxy diagnostics', async () => {
    const uri = vscode.Uri.file(path.resolve(__dirname, '../../../test/fixtures/nginx-site.conf'));
    const nginx = await vscode.workspace.openTextDocument(uri);
    await vscode.window.showTextDocument(nginx);
    await new Promise((r) => setTimeout(r, 2000));
    assert.notStrictEqual(nginx.languageId, 'haproxy');
    assert.strictEqual(vscode.languages.getDiagnostics(nginx.uri).length, 0);
  });
});

suite('Documented examples', () => {
  test('opens the production example without errors', async () => {
    const doc = await openHaproxyDocument(path.join(EXAMPLES_PATH, 'production-ready.cfg'));
    await new Promise((resolve) => setTimeout(resolve, 1000));
    assert.strictEqual(doc.languageId, 'haproxy');
    const errors = vscode.languages.getDiagnostics(doc.uri)
      .filter((diagnostic) => diagnostic.severity === vscode.DiagnosticSeverity.Error);
    assert.strictEqual(errors.length, 0, errors.map((diagnostic) => diagnostic.message).join(', '));
  });

  test('opens the HAProxy 3.2 ACME example without errors', async () => {
    const doc = await openHaproxyDocument(path.join(EXAMPLES_PATH, 'acme-haproxy-3.2.cfg'));
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const errors = vscode.languages.getDiagnostics(doc.uri)
      .filter((diagnostic) => diagnostic.severity === vscode.DiagnosticSeverity.Error);
    assert.strictEqual(errors.length, 0, errors.map((diagnostic) => diagnostic.message).join(', '));
  });

  test('keeps the diagnostics example aligned with its claims', async () => {
    const doc = await openHaproxyDocument(path.join(EXAMPLES_PATH, 'diagnostics.cfg'));
    const diagnostics = await waitForDiagnostics(doc);
    assert.ok(diagnostics.some((diagnostic) => diagnostic.message.includes("'reqrep' was removed")));
    assert.ok(diagnostics.some((diagnostic) => diagnostic.message.includes("'missing_backend' is referenced")));
    assert.ok(diagnostics.some((diagnostic) => diagnostic.message.includes('milliseconds')));
  });

  test('reports the documented TLS finding', async () => {
    const doc = await openHaproxyDocument(path.join(EXAMPLES_PATH, 'tls-security.cfg'));
    const diagnostics = await waitForDiagnostics(doc);
    assert.ok(diagnostics.some((diagnostic) => diagnostic.code === 'tls-weak-protocol'));
  });

  test('reports the documented certificate key mismatch', async () => {
    const doc = await openHaproxyDocument(path.join(EXAMPLES_PATH, 'certificate-checks.cfg'));
    const diagnostics = await waitForDiagnostics(doc);
    assert.ok(diagnostics.some((diagnostic) => diagnostic.code === 'cert-key-mismatch'));
  });
});

suite('TLS lint', () => {
  test('reports Mozilla profile findings with rule IDs and offers the quick fix', async () => {
    const uri = vscode.Uri.file(path.resolve(__dirname, '../../../test/fixtures/tls-termination.cfg'));
    const tls = await vscode.workspace.openTextDocument(uri);
    await vscode.window.showTextDocument(tls);
    let diags: vscode.Diagnostic[] = [];
    for (let i = 0; i < 40 && diags.length === 0; i++) {
      await new Promise((r) => setTimeout(r, 250));
      diags = vscode.languages.getDiagnostics(tls.uri);
    }
    const tickets = diags.find((d) => d.code === 'tls-session-tickets');
    assert.ok(tickets, `No tls-session-tickets diagnostic in: ${diags.map((d) => String(d.code)).join(', ')}`);
    const actions = await vscode.commands.executeCommand<vscode.CodeAction[]>(
      'vscode.executeCodeActionProvider',
      tls.uri,
      tickets.range
    );
    assert.ok(actions?.some((a) => a.title === "Add 'no-tls-tickets'"), 'Quick fix not offered');
    const titles = actions.map((a) => a.title);
    const report = actions.find((a) => a.title === 'Report false positive (tls-session-tickets)');
    assert.ok(report, `Report not offered in: ${titles.join(', ')}`);
    assert.ok(!report.isPreferred);
    assert.deepStrictEqual(report.command?.arguments, ['tls-session-tickets']);
    assert.ok(titles.indexOf(report.title) > titles.indexOf("Add 'no-tls-tickets'"), `Report listed first: ${titles.join(', ')}`);
    assert.ok((await vscode.commands.getCommands(true)).includes('haproxy.reportFalsePositive'));
  });
});

suite('Certificates', () => {
  test('reports a key mismatch and shows the certificate on hover', async () => {
    const uri = vscode.Uri.file(path.resolve(__dirname, '../../../test/fixtures/certs/haproxy.cfg'));
    const cfg = await vscode.workspace.openTextDocument(uri);
    await vscode.window.showTextDocument(cfg);
    let diags: vscode.Diagnostic[] = [];
    for (let i = 0; i < 40 && diags.length === 0; i++) {
      await new Promise((r) => setTimeout(r, 250));
      diags = vscode.languages.getDiagnostics(cfg.uri);
    }
    assert.ok(diags.some((d) => d.code === 'cert-key-mismatch'), `Diagnostics: ${diags.map((d) => String(d.code)).join(', ')}`);
    const line = cfg.getText().split('\n').findIndex((l) => l.includes('site.pem'));
    const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', cfg.uri, new vscode.Position(line, 30));
    const text = (hovers ?? []).flatMap((h) => h.contents.map((c) => (typeof c === 'string' ? c : c.value))).join('\n');
    assert.ok(text.includes('**Certificate** `site.pem`'), `Hover: ${text}`);
  });
});

suite('Rename', () => {
  const SPLIT = path.resolve(__dirname, '../../../test/fixtures/rename/split');

  async function openFrontend(): Promise<vscode.TextDocument> {
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(path.join(SPLIT, 'conf.d/10-frontend.cfg')));
    const haproxy = await vscode.languages.setTextDocumentLanguage(doc, 'haproxy');
    await vscode.window.showTextDocument(haproxy);
    return haproxy;
  }

  function positionOf(doc: vscode.TextDocument, text: string): vscode.Position {
    return doc.positionAt(doc.getText().indexOf(text) + text.length);
  }

  test('follows a backend into the other files of a split config', async () => {
    const doc = await openFrontend();
    const edit = await vscode.commands.executeCommand<vscode.WorkspaceEdit>(
      'vscode.executeDocumentRenameProvider', doc.uri, positionOf(doc, 'use_backend api'), 'api_v2'
    );
    const touched = edit.entries().map(([uri, edits]) => `${path.basename(uri.fsPath)}:${edits.length}`).sort();
    assert.deepStrictEqual(touched, ['10-frontend.cfg:2', '20-backends.cfg:2']);
  });

  test('explains why a name that is already taken is refused', async () => {
    const doc = await openFrontend();
    await assert.rejects(
      async () => vscode.commands.executeCommand(
        'vscode.executeDocumentRenameProvider', doc.uri, positionOf(doc, 'use_backend api'), 'canary'
      ),
      /A backend named 'canary' already exists at conf\.d\/20-backends\.cfg:/
    );
  });
});
