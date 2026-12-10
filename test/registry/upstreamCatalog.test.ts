import { VersionRegistry } from '../../server/src/registry/versionRegistry';
import {
  ACTION_CATALOG,
  SERVER_PARAM_CATALOG,
  UPSTREAM_ERRATA,
  UPSTREAM_SECTION_DIRECTIVES,
} from '../../server/src/registry/upstreamKeywords';
import { SPECIAL_SECTION_DIRECTIVES } from '../../server/src/data/special-sections';
import { SectionType } from '../../server/src/parser/ast';
import upstream from '../../server/src/data/haproxy-keyword-index.json';

/**
 * Checks the hand-written catalog against the keyword index generated from the
 * official HAProxy manuals (scripts/generate-keyword-index.cjs). A keyword the
 * manual documents for a version must be known for that version, and new
 * keywords must carry the version that introduced them.
 */

interface UpstreamKeyword {
  readonly since: string;
  readonly deprecated?: string;
  readonly lastDocumented?: string;
  readonly sections?: readonly string[];
  readonly rulesets?: readonly string[];
  readonly contexts?: readonly string[];
}

const registry = new VersionRegistry();
const families = upstream.families as Record<string, Record<string, UpstreamKeyword>>;
const floors = upstream.floors as Record<string, string>;
const versions = registry.getKnownVersions();
const newest = versions[versions.length - 1] as string;

/** Versions in which the manual documents the keyword and that this extension supports. */
function documentedIn(entry: UpstreamKeyword): string[] {
  return versions.filter(
    (v) =>
      registry.compareVersions(v, entry.since) >= 0 &&
      (!entry.lastDocumented || registry.compareVersions(v, entry.lastDocumented) <= 0)
  );
}

/** A `since` equal to the family floor only means "documented from the first indexed manual". */
function exactSince(family: string, entry: UpstreamKeyword): boolean {
  return registry.compareVersions(entry.since, floors[family] as string) > 0;
}

interface CatalogEntry {
  readonly since: string;
  /** Proxy sections or action rule sets the catalog accepts the keyword in. */
  readonly scope?: readonly string[];
  /** The only proxy mode the catalog accepts the keyword in, if it restricts it. */
  readonly onlyMode?: 'http' | 'tcp';
  /** Whether the catalog flags the keyword as deprecated or removed at some version. */
  readonly flagged?: boolean;
}

function lookup(family: string, name: string, version: string): CatalogEntry | undefined {
  if (family === 'action') {
    const action = ACTION_CATALOG.find((a) => a.name === name);
    if (!action || registry.compareVersions(version, action.since) < 0) return undefined;
    return { since: action.since, scope: Object.keys(action.rulesets), flagged: action.deprecated !== undefined };
  }
  if (family === 'server') {
    const param = SERVER_PARAM_CATALOG.find((p) => p.name === name);
    if (!param || registry.compareVersions(version, param.since) < 0) return undefined;
    return param.removed && registry.compareVersions(version, param.removed) >= 0 ? undefined : param;
  }
  const def = registry.getDirective(name, version);
  if (!def) return undefined;
  if (family.startsWith('section:')) {
    const section = family.slice('section:'.length) as SectionType;
    if (!def.sections.includes(section)) return undefined;
    // The registry merges a name across sections; the section's own entry carries its version.
    const own = [...SPECIAL_SECTION_DIRECTIVES, ...UPSTREAM_SECTION_DIRECTIVES].find(
      (d) => d.name === name && d.sections.includes(section)
    );
    return { since: own?.since ?? upstreamEntry(family, name).since, scope: def.sections };
  } else if (family === 'global' && !def.sections.includes('global')) {
    return undefined;
  }
  const onlyMode = def.httpOnly ? 'http' : def.tcpOnly ? 'tcp' : undefined;
  const flagged = def.deprecatedSinceVersion !== undefined || def.removedInVersion !== undefined;
  return { since: def.sinceVersion, scope: def.sections, onlyMode, flagged };
}

function upstreamEntry(family: string, name: string): UpstreamKeyword {
  return families[family]?.[name] as UpstreamKeyword;
}

/**
 * Keywords the manual still documents after HAProxy stopped accepting them, so
 * the parser can explain the removal (verified in the branch's src/).
 */
const REMOVED_BUT_DOCUMENTED = new Map([['global:master-worker', '3.5']]);

function stillAccepted(family: string, name: string, version: string): boolean {
  const removed = REMOVED_BUT_DOCUMENTED.get(`${family}:${name}`);
  return !removed || registry.compareVersions(version, removed) < 0;
}

const problems: string[] = [];
for (const [family, keywords] of Object.entries(families)) {
  for (const [name, entry] of Object.entries(keywords)) {
    if (UPSTREAM_ERRATA.has(`${family}:${name}`)) continue;
    const missing = documentedIn(entry).filter((v) => stillAccepted(family, name, v) && !lookup(family, name, v));
    if (missing.length > 0) {
      problems.push(`${family} '${name}' is documented but unknown in ${missing.join(', ')}`);
      continue;
    }
    const known = lookup(family, name, entry.lastDocumented ?? newest) ?? lookup(family, name, entry.since);
    if (!known) continue;
    if (exactSince(family, entry) ? known.since !== entry.since : registry.compareVersions(known.since, entry.since) > 0) {
      problems.push(`${family} '${name}' is tagged since ${known.since}, upstream documents it since ${entry.since}`);
    }
    const expected = entry.sections ?? entry.rulesets ?? [];
    const narrower = expected.filter((scope) => !known.scope?.includes(scope));
    if (narrower.length > 0) problems.push(`${family} '${name}' is not accepted in ${narrower.join(', ')}`);
    if (entry.deprecated && known.flagged === false) {
      problems.push(`${family} '${name}' is deprecated upstream since ${entry.deprecated} but not in the catalog`);
    }
    const otherMode = entry.contexts?.find((mode) => known.onlyMode && mode !== known.onlyMode);
    if (otherMode) problems.push(`${family} '${name}' is restricted to ${known.onlyMode} mode but upstream allows ${otherMode}`);
  }
}

describe('catalog against the upstream HAProxy manuals', () => {
  it('knows every documented keyword in every version that documents it', () => {
    expect(problems).toEqual([]);
  });
});
