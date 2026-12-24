import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { FIXTURE_SETS, Files, definitions, readFiles, renameIn } from '../rename/renameFixtures';

/** Pinned like the other CI inputs; HAProxy itself decides whether a renamed config still loads. */
const IMAGE = process.env.HAPROXY_IMAGE ?? 'haproxy:3.4.10';
/** Checks every case directory in one container; `-L` names the local peer so `peers` sections are kept. */
const CHECK_ALL = 'for d in /cases/*/; do cd "$d"; if out=$(haproxy -L local -c -f "$(cat .load)" 2>&1); then echo "ok"; else echo "$out" | tr "\\n" " "; echo; fi; done';

interface Case {
  readonly label: string;
  readonly load: string;
  readonly files: Files;
}

function writeCase(root: string, index: number, { load, files }: Case): void {
  const dir = path.join(root, String(index).padStart(4, '0'));
  for (const [file, text] of Object.entries({ ...files, '.load': load })) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  }
}

/** One result per case: `ok` or the output of `haproxy -c`. */
function check(cases: readonly Case[]): string[] {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'haproxy-rename-'));
  try {
    fs.chmodSync(root, 0o755);
    cases.forEach((c, i) => writeCase(root, i, c));
    const args = ['run', '--rm', '--network', 'none', '-v', `${root}:/cases:ro`, IMAGE, 'sh', '-c', CHECK_ALL];
    const run = spawnSync('docker', args, { encoding: 'utf8' });
    if (run.status !== 0) throw new Error(`docker failed: ${run.stderr}`);
    return run.stdout.trimEnd().split('\n');
  } finally {
    fs.rmSync(root, { recursive: true });
  }
}

describe('haproxy -c accepts every rename', () => {
  const cases: Case[] = FIXTURE_SETS.flatMap((fixture) => [
    { label: `${fixture.name}: untouched`, load: fixture.load, files: readFiles(fixture.root) },
    ...definitions(fixture).map((at) => ({
      label: `${fixture.name}: ${at.label} (${at.file}:${at.line + 1})`,
      load: fixture.load,
      files: renameIn(fixture, at, 'renamed_x'),
    })),
  ]);
  let results: string[] = [];

  beforeAll(() => {
    results = check(cases);
  }, 120_000);

  it('checks every case', () => expect(results).toHaveLength(cases.length));

  cases.forEach(({ label }, i) => it(label, () => expect(results[i]).toBe('ok')));
});
