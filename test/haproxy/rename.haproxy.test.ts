import { FIXTURE_SETS, definitions, readFiles, renameIn } from '../rename/renameFixtures';
import { LoadCase, check } from './haproxyCheck';

describe('haproxy -c accepts every rename', () => {
  const cases: LoadCase[] = FIXTURE_SETS.flatMap((fixture) => [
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
