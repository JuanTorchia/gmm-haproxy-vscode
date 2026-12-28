import { HaproxyParser } from '../../server/src/parser/parser';
import { VersionRegistry } from '../../server/src/registry/versionRegistry';
import { ValidationProvider } from '../../server/src/validation/validator';

const parser = new HaproxyParser();
const registry = new VersionRegistry();

function globalMessages(line: string, version: string): string[] {
  const doc = parser.parse(`global\n    ${line}\n`, 'file:///test.cfg');
  return new ValidationProvider(registry, version)
    .validate(doc)
    .filter((d) => d.range.start.line === 1)
    .map((d) => d.message as string);
}

/** Registered in src/vars.c since 2.2 but missing from every configuration manual. */
describe('tune.vars.check-max-size', () => {
  registry.getKnownVersions().forEach((version) => {
    it(`is accepted in HAProxy ${version}`, () => {
      expect(globalMessages('tune.vars.check-max-size 4096', version)).toEqual([]);
    });
  });

  it('does not hide a misspelled name', () => {
    expect(globalMessages('tune.vars.chek-max-size 4096', '3.2')).toHaveLength(1);
  });
});
