import { ChildProcess, spawn } from 'child_process';
import * as esbuild from 'esbuild';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { createMessageConnection, MessageConnection, StreamMessageReader, StreamMessageWriter } from 'vscode-jsonrpc/node';
import { createFileLookup } from '../../server/src/fileLookup';
import { WorkspaceIndex } from '../../server/src/workspaceIndex';

interface PublishDiagnosticsParams {
  uri: string;
  diagnostics: { message: string }[];
}

// Bundling the server with esbuild and starting it takes a few seconds.
jest.setTimeout(60_000);

// POSIX permissions only: root ignores file modes and Windows does not map chmod to ACLs.
const describeAsUser = process.platform === 'win32' || process.getuid?.() === 0 ? describe.skip : describe;

describeAsUser('paths the user cannot read', () => {
  let tmp: string;
  /** Mode 000: nothing below it can be listed or stat'ed. */
  let locked: string;
  /** Mode 444: its entries can be listed but not stat'ed. */
  let unsearchable: string;

  beforeAll(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'haproxy-eacces-'));
    locked = path.join(tmp, 'private');
    unsearchable = path.join(tmp, 'conf.d');
    fs.mkdirSync(locked);
    fs.mkdirSync(unsearchable);
    fs.writeFileSync(path.join(locked, 'blocked.lst'), '10.0.0.1\n');
    fs.writeFileSync(path.join(unsearchable, 'backends.cfg'), 'backend be\n    server s1 127.0.0.1:80\n');
    fs.chmodSync(locked, 0o000);
    fs.chmodSync(unsearchable, 0o444);
  });

  afterAll(() => {
    fs.chmodSync(locked, 0o700);
    fs.chmodSync(unsearchable, 0o700);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('treats a file below an unreadable directory as missing', () => {
    const lookup = createFileLookup(pathToFileURL(path.join(tmp, 'haproxy.cfg')).href, [tmp]);
    expect(lookup?.exists(path.join(locked, 'blocked.lst'))).toBe(false);
  });

  it('skips workspace configs it cannot stat', () => {
    const index = new WorkspaceIndex();
    expect(() => index.symbolsFor(pathToFileURL(path.join(tmp, 'haproxy.cfg')).href, [tmp], new Map())).not.toThrow();
  });

  describe('language server process', () => {
    let child: ChildProcess;
    let connection: MessageConnection;
    const waiters = new Map<string, (params: PublishDiagnosticsParams) => void>();

    beforeAll(async () => {
      const bundle = path.join(tmp, 'server.js');
      await esbuild.build({
        entryPoints: [path.join(__dirname, '../../server/src/server.ts')],
        bundle: true,
        outfile: bundle,
        format: 'cjs',
        platform: 'node',
        logLevel: 'silent',
      });
      child = spawn(process.execPath, [bundle, '--stdio'], { stdio: ['pipe', 'pipe', 'inherit'] });
      connection = createMessageConnection(new StreamMessageReader(child.stdout!), new StreamMessageWriter(child.stdin!));
      connection.onNotification('textDocument/publishDiagnostics', (params: PublishDiagnosticsParams) => {
        waiters.get(params.uri)?.(params);
      });
      connection.onRequest(() => null);
      connection.listen();
      const root = pathToFileURL(tmp).href;
      await connection.sendRequest('initialize', {
        processId: process.pid,
        rootUri: root,
        capabilities: {},
        workspaceFolders: [{ uri: root, name: 'eacces' }],
      });
      await connection.sendNotification('initialized', {});
    });

    afterAll(() => {
      connection?.dispose();
      child?.kill();
    });

    function open(name: string, text: string): Promise<PublishDiagnosticsParams> {
      const uri = pathToFileURL(path.join(tmp, name)).href;
      const result = new Promise<PublishDiagnosticsParams>((resolve, reject) => {
        waiters.set(uri, resolve);
        child.once('exit', (code) => reject(new Error(`language server exited with code ${code}`)));
      });
      void connection.sendNotification('textDocument/didOpen', { textDocument: { uri, languageId: 'haproxy', version: 1, text } });
      return result;
    }

    it('keeps publishing diagnostics after validating references into those directories', async () => {
      const first = await open(
        'haproxy.cfg',
        'frontend fe\n    mode http\n    bind :80\n    acl blocked src -f private/blocked.lst\n' +
          '    http-request deny if blocked\n    default_backend be\n'
      );
      expect(first.diagnostics.some((d) => d.message.includes('private/blocked.lst'))).toBe(true);

      const second = await open('other.cfg', 'backend web\n    bogus_directive on\n');
      expect(second.diagnostics.some((d) => d.message.includes('bogus_directive'))).toBe(true);
      expect(child.exitCode).toBeNull();
    });
  });
});
