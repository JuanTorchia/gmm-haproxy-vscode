import { SectionType } from '../parser/ast';
import { DIRECTIVES } from '../data/directives';
import { GLOBAL_DIRECTIVES } from '../data/global';
import { SPECIAL_SECTION_DIRECTIVES, SpecialSectionDef } from '../data/special-sections';
import { matrixToSections } from '../data/types';
import { UPSTREAM_DIRECTIVES, UPSTREAM_SECTION_DIRECTIVES } from './upstreamKeywords';

/** A directive definition as used by providers (completion, hover, validation). */
export interface DirectiveDefinition {
  readonly name: string;
  readonly sections: readonly SectionType[];
  readonly description: string;
  readonly signature: string;
  readonly sinceVersion: string;
  readonly deprecatedSinceVersion?: string;
  readonly removedInVersion?: string;
  /** What to use instead, when deprecated or removed. */
  readonly migration?: string;
  readonly docsUrl?: string;
  readonly tcpOnly?: boolean;
  readonly httpOnly?: boolean;
  readonly invertible?: boolean;
  readonly category?: string;
  /** Minimum argument count after the resolved name; undefined means unchecked. */
  readonly minArgs?: number;
  /** Maximum argument count after the resolved name; undefined means unbounded. */
  readonly maxArgs?: number;
  /** Human-readable names of the required arguments, used in diagnostics. */
  readonly requiredArgs?: readonly string[];
}

/** A directive that is no longer accepted by the selected HAProxy version. */
export interface RemovedDirective {
  readonly name: string;
  readonly removedInVersion: string;
  readonly migration?: string;
}

/** Ordered list of known versions from oldest to newest. */
const KNOWN_VERSIONS = ['2.4', '2.6', '2.8', '3.0', '3.1', '3.2', '3.3', '3.4', '3.5'] as const;
export type KnownVersion = (typeof KNOWN_VERSIONS)[number];

/**
 * Versions that reached end of life (no fixes at all).
 * Versions in "critical fixes only" phase (2.6, 2.8) are intentionally excluded.
 * Source: https://www.haproxy.org/ version table.
 */
export const VERSION_EOL: Record<string, string> = {
  '2.4': '2026-Q2',
  '3.1': '2026-01',
};

function fromSpecialSection(d: SpecialSectionDef): DirectiveDefinition {
  return {
    name: d.name,
    sections: [...d.sections],
    description: d.description,
    signature: d.signature,
    sinceVersion: d.since,
    deprecatedSinceVersion: d.deprecated,
    removedInVersion: d.removed,
    migration: d.migration,
    docsUrl: d.docsUrl,
  };
}

/**
 * Registry that resolves directive definitions against a specific HAProxy version.
 * Uses the canonical DIRECTIVES list from server/src/data/directives.ts.
 */
export class VersionRegistry {
  private readonly cache = new Map<string, Map<string, DirectiveDefinition>>();
  /** Per version, the special sections' own definitions keyed by `<section>/<name>`. */
  private readonly sectionCache = new Map<string, Map<string, DirectiveDefinition>>();

  /** Returns all directives valid for a given version as a name→definition map. */
  getDirectives(version: string): Map<string, DirectiveDefinition> {
    const resolved = this.resolveVersion(version);
    const cached = this.cache.get(resolved);
    if (cached) return cached;

    const map = new Map<string, DirectiveDefinition>();

    // Proxy and global directives
    const ALL_DIRECTIVES = [...DIRECTIVES, ...GLOBAL_DIRECTIVES, ...UPSTREAM_DIRECTIVES];
    for (const d of ALL_DIRECTIVES) {
      if (this.compareVersions(resolved, d.since) < 0) continue;
      if (d.removed && this.compareVersions(resolved, d.removed) >= 0) continue;

      const def: DirectiveDefinition = {
        name: d.name,
        sections: matrixToSections(d.sections),
        description: d.description,
        signature: d.signature,
        sinceVersion: d.since,
        deprecatedSinceVersion: d.deprecated,
        removedInVersion: d.removed,
        migration: d.migration,
        docsUrl: d.docsUrl,
        httpOnly: d.httpOnly,
        tcpOnly: d.tcpOnly,
        invertible: d.invertible,
        category: d.category,
        minArgs: d.minArgs,
        maxArgs: d.maxArgs,
        requiredArgs: d.requiredArgs,
      };
      // Don't overwrite an existing entry — proxy definitions take precedence
      // (e.g. 'bind' or 'server' as proxy directives vs special-section variants)
      if (!map.has(d.name.toLowerCase())) {
        map.set(d.name.toLowerCase(), def);
      } else {
        // Merge sections: the same keyword may be valid in more sections
        const existing = map.get(d.name.toLowerCase())!;
        const merged: DirectiveDefinition = {
          ...existing,
          sections: Array.from(new Set([...existing.sections, ...matrixToSections(d.sections)])),
        };
        map.set(d.name.toLowerCase(), merged);
      }
    }

    // Special-section directives (peers, resolvers, userlist, mailers, etc.)
    for (const d of [...SPECIAL_SECTION_DIRECTIVES, ...UPSTREAM_SECTION_DIRECTIVES]) {
      if (this.compareVersions(resolved, d.since) < 0) continue;
      if (d.removed && this.compareVersions(resolved, d.removed) >= 0) continue;

      const key = d.name.toLowerCase();
      if (map.has(key)) {
        // Directive already known (e.g. 'bind', 'server', 'timeout connect') —
        // extend its valid sections rather than overwriting.
        const existing = map.get(key)!;
        const merged: DirectiveDefinition = {
          ...existing,
          sections: Array.from(new Set([...existing.sections, ...d.sections])),
        };
        map.set(key, merged);
      } else {
        map.set(key, fromSpecialSection(d));
      }
    }

    this.cache.set(resolved, map);
    return map;
  }

  /**
   * Looks up a single directive.
   *
   * @param name - Directive name, case-insensitive.
   * @param version - HAProxy version to resolve against.
   * @param section - Section the directive is written in. A special section that defines the name
   *   itself (`trace` in `traces`) gets that definition instead of its global or proxy namesake.
   * @returns The definition, listing every section the name is valid in, or undefined if unknown.
   */
  getDirective(name: string, version: string, section?: SectionType): DirectiveDefinition | undefined {
    const key = name.toLowerCase();
    const own = section && this.getSectionDefinitions(version).get(`${section}/${key}`);
    return own ?? this.getDirectives(version).get(key);
  }

  private getSectionDefinitions(version: string): Map<string, DirectiveDefinition> {
    const resolved = this.resolveVersion(version);
    const cached = this.sectionCache.get(resolved);
    if (cached) return cached;

    const merged = this.getDirectives(resolved);
    const map = new Map<string, DirectiveDefinition>();
    for (const d of [...SPECIAL_SECTION_DIRECTIVES, ...UPSTREAM_SECTION_DIRECTIVES]) {
      if (this.compareVersions(resolved, d.since) < 0) continue;
      if (d.removed && this.compareVersions(resolved, d.removed) >= 0) continue;
      const name = d.name.toLowerCase();
      const own = fromSpecialSection(d);
      const shared = merged.get(name);
      const definition = { ...own, sections: shared?.sections ?? own.sections, docsUrl: own.docsUrl ?? shared?.docsUrl };
      for (const section of d.sections) map.set(`${section}/${name}`, definition);
    }
    this.sectionCache.set(resolved, map);
    return map;
  }

  /**
   * Looks up a directive that existed in an earlier HAProxy release but is
   * removed in this version, so callers can report it as removed rather than unknown.
   *
   * @param name - Directive name, case-insensitive.
   * @param version - HAProxy version to check against.
   * @param section - When given, only a removed directive that was valid in this section matches
   *   (the proxy `grace` was removed while the global `grace` lives on).
   * @returns The removal version and migration hint, or undefined if the name was never removed.
   */
  getRemovedDirective(name: string, version: string, section?: SectionType): RemovedDirective | undefined {
    const resolved = this.resolveVersion(version);
    const key = name.toLowerCase();
    const removed = [
      ...[...DIRECTIVES, ...GLOBAL_DIRECTIVES].map((d) => ({ ...d, sections: matrixToSections(d.sections) })),
      ...SPECIAL_SECTION_DIRECTIVES,
    ];
    const match = removed.find(
      (d) =>
        d.name.toLowerCase() === key &&
        d.removed &&
        this.compareVersions(resolved, d.removed) >= 0 &&
        (!section || d.sections.includes(section))
    );
    if (!match?.removed) return undefined;
    return { name: match.name, removedInVersion: match.removed, migration: match.migration };
  }

  /** True if the directive exists and is not removed in this version. */
  isAvailable(name: string, version: string): boolean {
    return this.getDirectives(version).has(name.toLowerCase());
  }

  /**
   * @param name - Directive name, case-insensitive.
   * @param version - HAProxy version to check against.
   * @param section - Section the directive is written in; see {@link getDirective}.
   * @returns Whether the directive is deprecated (but not yet removed) in this version.
   */
  isDeprecated(name: string, version: string, section?: SectionType): boolean {
    const def = this.getDirective(name, version, section);
    if (!def?.deprecatedSinceVersion) return false;
    return this.compareVersions(version, def.deprecatedSinceVersion) >= 0;
  }

  getKnownVersions(): readonly string[] {
    return KNOWN_VERSIONS;
  }

  /** Find the nearest lower known version for an arbitrary version string. */
  resolveVersion(version: string): string {
    if ((KNOWN_VERSIONS as readonly string[]).includes(version)) return version;
    for (let i = KNOWN_VERSIONS.length - 1; i >= 0; i--) {
      const known = KNOWN_VERSIONS[i] as string;
      if (this.compareVersions(version, known) >= 0) return known;
    }
    return KNOWN_VERSIONS[0];
  }

  /**
   * Compare two version strings.
   * Returns negative if a < b, 0 if equal, positive if a > b.
   */
  compareVersions(a: string, b: string): number {
    const aParts = a.split('.').map(Number);
    const bParts = b.split('.').map(Number);
    const len = Math.max(aParts.length, bParts.length);
    for (let i = 0; i < len; i++) {
      const diff = (aParts[i] ?? 0) - (bParts[i] ?? 0);
      if (diff !== 0) return diff;
    }
    return 0;
  }
}
