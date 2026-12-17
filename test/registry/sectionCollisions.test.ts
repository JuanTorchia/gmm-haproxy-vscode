import { GLOBAL_DIRECTIVES } from '../../server/src/data/global';
import { DIRECTIVES } from '../../server/src/data/directives';
import { SPECIAL_SECTION_DIRECTIVES } from '../../server/src/data/special-sections';
import { UPSTREAM_DIRECTIVES, UPSTREAM_SECTION_DIRECTIVES } from '../../server/src/registry/upstreamKeywords';
import { VersionRegistry } from '../../server/src/registry/versionRegistry';

/**
 * A special section may reuse the name of a global or proxy keyword that was
 * deprecated or removed. Its own definition must decide, not the namesake's.
 */

const registry = new VersionRegistry();
const obsolete = new Set(
  [...DIRECTIVES, ...GLOBAL_DIRECTIVES, ...UPSTREAM_DIRECTIVES]
    .filter((d) => d.deprecated ?? d.removed)
    .map((d) => d.name.toLowerCase())
);
const collisions = [...SPECIAL_SECTION_DIRECTIVES, ...UPSTREAM_SECTION_DIRECTIVES].filter((d) =>
  obsolete.has(d.name.toLowerCase())
);

describe('special-section keywords named like an obsolete global or proxy keyword', () => {
  it('covers the known collision', () => {
    expect(collisions.map((d) => `${d.sections.join()}/${d.name}`)).toContain('traces/trace');
  });

  it('resolve to the definition of their own section in every version', () => {
    const problems: string[] = [];
    for (const own of collisions) {
      for (const section of own.sections) {
        for (const version of registry.getKnownVersions()) {
          if (registry.compareVersions(version, own.since) < 0) continue;
          if (own.removed && registry.compareVersions(version, own.removed) >= 0) continue;
          const def = registry.getDirective(own.name, version, section);
          const expected = own.deprecated !== undefined && registry.compareVersions(version, own.deprecated) >= 0;
          if (def?.sinceVersion !== own.since || registry.isDeprecated(own.name, version, section) !== expected) {
            problems.push(`${section}/${own.name} resolves to another section's definition in ${version}`);
          }
        }
      }
    }
    expect(problems).toEqual([]);
  });
});

describe('VersionRegistry section lookup', () => {
  it('keeps the global definition of trace deprecated', () => {
    expect(registry.isDeprecated('trace', '3.1', 'global')).toBe(true);
    expect(registry.isDeprecated('trace', '3.1')).toBe(true);
  });

  it('keeps every valid section and a docs link on the section definition', () => {
    const def = registry.getDirective('server', '3.2', 'peers');
    expect(def?.description).toContain('peers section');
    expect(def?.sections).toEqual(expect.arrayContaining(['backend', 'listen', 'peers', 'ring']));
    expect(def?.docsUrl).toBeDefined();
  });
});
