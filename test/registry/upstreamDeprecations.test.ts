import { DIRECTIVES } from '../../server/src/data/directives';
import { GLOBAL_DIRECTIVES } from '../../server/src/data/global';
import { ACTIONS } from '../../server/src/data/actions';
import { SERVER_PARAMS } from '../../server/src/data/server-params';
import { SPECIAL_SECTION_DIRECTIVES } from '../../server/src/data/special-sections';
import upstream from '../../server/src/data/haproxy-keyword-index.json';

/**
 * Every hand-written `deprecated:` tag must match the manuals: a keyword the
 * newest manual still documents without a `(deprecated)` marker is current,
 * and warning on it tells users to migrate away from valid configuration.
 * The keyword index is the checked-in snapshot of those markers
 * (scripts/generate-keyword-index.cjs, kept fresh by `npm run catalog:check`).
 */

interface UpstreamKeyword {
  readonly deprecated?: string;
  readonly lastDocumented?: string;
}

interface Tagged {
  readonly name: string;
  readonly deprecated?: string;
}

const families = upstream.families as Record<string, Record<string, UpstreamKeyword>>;
const newest = upstream.versions[upstream.versions.length - 1] as string;

const tagged: [string, readonly Tagged[]][] = [
  ['proxy', DIRECTIVES.filter((d) => !d.sections.global)],
  ['global', GLOBAL_DIRECTIVES],
  ['action', ACTIONS],
  ['server', SERVER_PARAMS],
  ...SPECIAL_SECTION_DIRECTIVES.flatMap((d) => d.sections.map((s): [string, readonly Tagged[]] => [`section:${s}`, [d]])),
];

const contradictions = tagged.flatMap(([family, defs]) =>
  defs
    .filter((def) => def.deprecated !== undefined)
    .filter((def) => {
      const entry = families[family]?.[def.name];
      return entry !== undefined && entry.lastDocumented === undefined && entry.deprecated === undefined;
    })
    .map((def) => `${family} '${def.name}' is tagged deprecated since ${def.deprecated}, but the ${newest} manual documents it as current`)
);

describe('deprecation tags against the upstream HAProxy manuals', () => {
  it('flags no keyword the newest manual documents without a (deprecated) marker', () => {
    expect(contradictions).toEqual([]);
  });
});
