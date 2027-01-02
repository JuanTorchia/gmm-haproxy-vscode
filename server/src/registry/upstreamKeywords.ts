import index from '../data/haproxy-keyword-index.json';
import { ACTIONS, ActionDef, ActionRulesets } from '../data/actions';
import { DIRECTIVES } from '../data/directives';
import { GLOBAL_DIRECTIVES } from '../data/global';
import { SERVER_PARAMS, ServerParamDef } from '../data/server-params';
import { SPECIAL_SECTION_DIRECTIVES, SpecialSectionDef } from '../data/special-sections';
import { DirectiveDef, SectionMatrix } from '../data/types';
import { SectionType } from '../parser/ast';

/**
 * Keywords generated from the official HAProxy manuals
 * (`scripts/generate-keyword-index.cjs`), turned into catalog definitions.
 *
 * The hand-written tables in `data/` stay authoritative: an upstream keyword
 * is only added when no hand-written definition of the same name covers its
 * section family. Everything the manual documents is therefore known, with the
 * version that introduced it, while curated entries keep their richer metadata.
 */

interface UpstreamEntry {
  readonly since: string;
  readonly deprecated?: string;
  readonly lastDocumented?: string;
  readonly sections?: readonly string[];
  readonly rulesets?: readonly string[];
  readonly signature?: string;
  readonly description?: string;
  readonly chapter?: string;
}

type Family = Readonly<Record<string, UpstreamEntry>>;

const FAMILIES = index.families as Readonly<Record<string, Family>>;
const VERSIONS = index.versions as readonly string[];
const SECTION_PREFIX = 'section:';

/**
 * Manual entries that are documentation errata rather than keywords: the 3.2+
 * proxy matrix lists `crt` where the reference documents `ssl-f-use`, and no
 * supported version accepts the `no-verifyhost` the server options describe.
 */
export const UPSTREAM_ERRATA: ReadonlySet<string> = new Set(['proxy:crt', 'server:no-verifyhost']);

/**
 * The actions matrix only exists since 3.0, so an action it lists from the
 * start may be older; it is accepted from the oldest supported version.
 */
function actionSince(entry: UpstreamEntry): string {
  return entry.since === index.floors.action ? (VERSIONS[0]) : entry.since;
}

const GLOBAL_ONLY: SectionMatrix = { global: true, defaults: false, frontend: false, listen: false, backend: false };

function docsUrl(entry: UpstreamEntry): string {
  const version = entry.lastDocumented ?? (VERSIONS[VERSIONS.length - 1]);
  const anchor = entry.chapter ? `#${entry.chapter}` : '';
  return `https://docs.haproxy.org/${version}/configuration.html${anchor}`;
}

/** The version after the last manual that documents the keyword. */
function undocumentedSince(entry: UpstreamEntry): string | undefined {
  if (!entry.lastDocumented) return undefined;
  return VERSIONS[VERSIONS.indexOf(entry.lastDocumented) + 1];
}

/** Drops the keyword itself from a manual signature, leaving its arguments. */
function argumentsOf(name: string, signature: string | undefined): string {
  if (!signature?.startsWith(name)) return '';
  return signature.slice(name.length).trim();
}

/** Deprecation shown for a keyword the latest manuals stopped documenting. */
function deprecation(entry: UpstreamEntry): Pick<DirectiveDef, 'deprecated' | 'migration'> {
  const dropped = undocumentedSince(entry);
  if (dropped) {
    return {
      deprecated: dropped,
      migration: `It is no longer documented since HAProxy ${dropped}; check the release notes before relying on it.`,
    };
  }
  return entry.deprecated ? { deprecated: entry.deprecated } : {};
}

function description(name: string, entry: UpstreamEntry): string {
  return entry.description ?? `HAProxy keyword '${name}'. See the configuration manual.`;
}

function toDirective(name: string, entry: UpstreamEntry, sections: SectionMatrix): DirectiveDef {
  return {
    name,
    signature: entry.signature ?? name,
    description: description(name, entry),
    sections,
    since: entry.since,
    docsUrl: docsUrl(entry),
    ...deprecation(entry),
  };
}

function proxyMatrix(sections: readonly string[] | undefined): SectionMatrix {
  const has = (section: string): boolean => sections?.includes(section) ?? false;
  return { defaults: has('defaults'), frontend: has('frontend'), listen: has('listen'), backend: has('backend') };
}

function inProxy(m: SectionMatrix): boolean {
  return m.defaults || m.frontend || m.listen || m.backend;
}

function hasHandWritten(name: string, inGlobal: boolean): boolean {
  return [...DIRECTIVES, ...GLOBAL_DIRECTIVES].some(
    (d) => d.name === name && (inGlobal ? d.sections.global === true : inProxy(d.sections))
  );
}

function entriesOf(family: string): [string, UpstreamEntry][] {
  return Object.entries(FAMILIES[family] ?? {}).filter(([name]) => !UPSTREAM_ERRATA.has(`${family}:${name}`));
}

/** Global and proxy keywords the hand-written tables do not define. */
export const UPSTREAM_DIRECTIVES: readonly DirectiveDef[] = [
  ...entriesOf('global')
    .filter(([name]) => !hasHandWritten(name, true))
    .map(([name, entry]) => toDirective(name, entry, GLOBAL_ONLY)),
  ...entriesOf('proxy')
    .filter(([name]) => !hasHandWritten(name, false))
    .map(([name, entry]) => toDirective(name, entry, proxyMatrix(entry.sections))),
];

function sectionDirectives(family: string): SpecialSectionDef[] {
  const section = family.slice(SECTION_PREFIX.length) as SectionType;
  return entriesOf(family)
    .filter(([name]) => !SPECIAL_SECTION_DIRECTIVES.some((d) => d.name === name && d.sections.includes(section)))
    .map(([name, entry]) => ({
      name,
      sections: [section],
      signature: entry.signature ?? name,
      description: description(name, entry),
      since: entry.since,
      docsUrl: docsUrl(entry),
      ...deprecation(entry),
    }));
}

/** Keywords of the non-proxy sections (acme, healthcheck, crt-store, …) the hand-written tables lack. */
export const UPSTREAM_SECTION_DIRECTIVES: readonly SpecialSectionDef[] = Object.keys(FAMILIES)
  .filter((family) => family.startsWith(SECTION_PREFIX))
  .flatMap(sectionDirectives);

function rulesetFlags(rulesets: readonly string[] | undefined): ActionRulesets {
  return Object.fromEntries((rulesets ?? []).map((key) => [key, true]));
}

/** Every rule action: the hand-written ones first, then those only the manual documents. */
export const ACTION_CATALOG: readonly ActionDef[] = [
  ...ACTIONS,
  ...entriesOf('action')
    .filter(([name]) => !ACTIONS.some((a) => a.name === name))
    .map(([name, entry]) => ({
      name,
      signature: argumentsOf(name, entry.signature),
      description: description(name, entry),
      rulesets: rulesetFlags(entry.rulesets),
      since: actionSince(entry),
      ...(entry.deprecated ? { deprecated: entry.deprecated } : {}),
    })),
];

/** Every server/default-server option: the hand-written ones first, then those only the manual documents. */
export const SERVER_PARAM_CATALOG: readonly ServerParamDef[] = [
  ...SERVER_PARAMS,
  ...entriesOf('server')
    .filter(([name]) => !SERVER_PARAMS.some((p) => p.name === name))
    .map(([name, entry]) => ({
      name,
      signature: argumentsOf(name, entry.signature),
      description: description(name, entry),
      since: entry.since,
    })),
];
