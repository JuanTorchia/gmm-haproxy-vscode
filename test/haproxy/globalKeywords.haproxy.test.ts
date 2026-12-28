import { spawnSync } from 'child_process';
import { HaproxyParser } from '../../server/src/parser/parser';
import { VersionRegistry } from '../../server/src/registry/versionRegistry';
import { ValidationProvider } from '../../server/src/validation/validator';
import { IMAGE } from './haproxyCheck';

/** Names under the `global` heading of `haproxy -dKcfg`, which lists the keywords its parser registers. */
function registeredGlobals(): string[] {
  const args = ['run', '--rm', '--network', 'none', IMAGE, 'haproxy', '-dKcfg', '-c', '-f', '/dev/null'];
  const run = spawnSync('docker', args, { encoding: 'utf8' });
  const section = /^global\n((?:\t.*\n)+)/m.exec(run.stdout ?? '');
  if (!section) throw new Error(`no keyword listing: ${run.error?.message ?? run.stderr}`);
  return (section[1] as string).trim().split(/\n\t/);
}

describe('global keywords HAProxy registers', () => {
  let names: string[] = [];

  beforeAll(() => {
    names = registeredGlobals();
  }, 120_000);

  it('are all in the catalog, documented in the manual or not', () => {
    expect(names).toContain('tune.vars.proc-max-size');
    const doc = new HaproxyParser().parse(`global\n${names.map((n) => `    ${n}\n`).join('')}`, 'file:///test.cfg');
    // A version gate or a removal still names a keyword the catalog knows.
    const unknown = new ValidationProvider(new VersionRegistry(), '3.4')
      .validate(doc)
      .filter((d) => /^Unknown directive '[^']+'\.$/.test(d.message as string))
      .map((d) => names[d.range.start.line - 1]);
    expect(unknown).toEqual([]);
  });
});
