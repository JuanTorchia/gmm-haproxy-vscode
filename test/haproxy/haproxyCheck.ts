import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Files } from '../rename/renameFixtures';

/** Pinned like the other CI inputs; HAProxy itself decides whether a config loads. */
export const IMAGE = process.env.HAPROXY_IMAGE ?? 'haproxy:3.4.10';
/** Checks one case directory, writing `ok` or HAProxy's output on one line; `-L` names the local peer so `peers` sections are kept. */
const CHECK_ONE = 'cd "/cases/$1"; if out=$(haproxy -L local -c -f "$(cat .load)" 2>&1); then echo ok; else echo "$out" | tr "\\n" " "; echo; fi > "/tmp/$1"';
/** Checks four cases at a time and prints the results in case order. */
const CHECK_ALL = `ls /cases | xargs -P 4 -I '{}' sh -c '${CHECK_ONE}' check '{}'; cd /tmp; for c in $(ls /cases); do cat "$c"; done`;

export interface LoadCase {
  readonly label: string;
  /** Argument of `haproxy -f`, relative to the case directory. */
  readonly load: string;
  readonly files: Files;
}

function writeCase(root: string, index: number, { load, files }: LoadCase): void {
  const dir = path.join(root, String(index).padStart(4, '0'));
  for (const [file, text] of Object.entries({ ...files, '.load': load })) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  }
}

/** One result per case: `ok` or the output of `haproxy -c`. */
export function check(cases: readonly LoadCase[], image = IMAGE): string[] {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'haproxy-check-'));
  try {
    fs.chmodSync(root, 0o755);
    cases.forEach((c, i) => writeCase(root, i, c));
    const args = ['run', '--rm', '--network', 'none', '-v', `${root}:/cases:ro`, image, 'sh', '-c', CHECK_ALL];
    const run = spawnSync('docker', args, { encoding: 'utf8' });
    if (run.status !== 0) throw new Error(`docker failed: ${run.stderr}`);
    return run.stdout.trimEnd().split('\n');
  } finally {
    fs.rmSync(root, { recursive: true });
  }
}
