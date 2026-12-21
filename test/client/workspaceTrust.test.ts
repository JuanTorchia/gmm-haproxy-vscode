import * as fs from 'fs';
import * as path from 'path';

const root = path.join(__dirname, '../..');
// Supporting untrusted workspaces is safe only while nothing runs a program or opens a connection.
const PROCESS_OR_NETWORK = /\b(?:from\s+|require\()\s*['"](?:node:)?(?:child_process|tls|dgram|http|https|http2)['"]|\bfetch\(/;
const NET_IMPORT = /import\s+(?:\*\s+as\s+(\w+)|\{([^}]*)\})\s+from\s+['"](?:node:)?net['"]/;
const ADDRESS_HELPER = /^isIP(?:v4|v6)?$/;

// node:net is fine for its address helpers (isIP, isIPv4, isIPv6), which open nothing.
function runsOrConnects(text: string): boolean {
  if (PROCESS_OR_NETWORK.test(text)) return true;
  const net = NET_IMPORT.exec(text);
  if (!net) return /require\(\s*['"](?:node:)?net['"]/.test(text);
  if (net[1]) return new RegExp(`\\b${net[1]}\\.(?!isIP(?:v4|v6)?\\b)`).test(text);
  return net[2].split(',').map((name) => name.trim()).filter(Boolean).some((name) => !ADDRESS_HELPER.test(name));
}

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.[cm]?[jt]s$/.test(entry.name) ? [full] : [];
  });
}

describe('Workspace Trust', () => {
  it('declares full support for untrusted workspaces', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    expect(manifest.capabilities?.untrustedWorkspaces).toEqual({ supported: true });
  });

  it('runs no programs and opens no connections, so nothing needs a trust check', () => {
    const offenders = ['client/src', 'server/src']
      .flatMap((dir) => sourceFiles(path.join(root, dir)))
      .filter((file) => runsOrConnects(fs.readFileSync(file, 'utf8')))
      .map((file) => path.relative(root, file));
    expect(offenders).toEqual([]);
  });
});
