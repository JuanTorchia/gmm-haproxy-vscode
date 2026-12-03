import * as path from 'path';
import { DirectiveArg, HaproxyDirective, HaproxyDocument, SectionType } from '../parser/ast';

/** Options that point at certificate material. */
export type CertificateReferenceKind = 'crt' | 'crt-list' | 'ca-file';

/** A `crt`, `crt-list` or `ca-file` option on a `bind` or `server` line. */
export interface CertificateReference {
  readonly kind: CertificateReferenceKind;
  /** `bind`: served to clients; `server`: presented to or trusted for a backend server. */
  readonly side: 'bind' | 'server';
  /** The path argument as written. */
  readonly arg: DirectiveArg;
  /** The path HAProxy opens: `crt-base` / `ca-base` applied to relative paths. */
  readonly path: string;
  readonly directive: HaproxyDirective;
}

/** Certificate references of a document and the global settings that change how they are read. */
export interface CertificateConfig {
  readonly references: readonly CertificateReference[];
  /** `issuers-chain-path` is set: HAProxy completes chains from that directory. */
  readonly completesChains: boolean;
  /** `crt-base`, applied to relative `crt-list` entries too. */
  readonly crtBase?: string;
}

const KINDS: ReadonlySet<string> = new Set<CertificateReferenceKind>(['crt', 'crt-list', 'ca-file']);
const SIDES: ReadonlyMap<string, 'bind' | 'server'> = new Map([
  ['bind', 'bind'],
  ['server', 'server'],
  ['default-server', 'server'],
  ['server-template', 'server'],
]);
const LINE_SECTIONS: ReadonlySet<SectionType> = new Set<SectionType>(['frontend', 'backend', 'listen', 'defaults']);
const MAX_REFERENCES = 50;

/**
 * Joins a relative path to a base directory the way HAProxy does (POSIX paths).
 *
 * @param base - `crt-base` / `ca-base`, if set.
 * @param value - Path as written.
 * @returns The path HAProxy opens.
 */
export function withBase(base: string | undefined, value: string): string {
  return base && !value.startsWith('/') ? path.posix.join(base, value) : value;
}

function globalValue(doc: HaproxyDocument, keyword: string): string | undefined {
  const directive = doc.sections
    .filter((s) => s.type === 'global')
    .flatMap((s) => s.directives)
    .filter((d) => d.keyword.value.toLowerCase() === keyword)
    .pop();
  return directive?.args[0]?.value;
}

function referencesOn(directive: HaproxyDirective, side: 'bind' | 'server', bases: Record<string, string | undefined>): CertificateReference[] {
  const out: CertificateReference[] = [];
  directive.args.forEach((option, i) => {
    const arg = directive.args[i + 1];
    if (!arg || !KINDS.has(option.value) || arg.value.includes('$')) return;
    const kind = option.value as CertificateReferenceKind;
    out.push({ kind, side, arg, path: withBase(kind === 'ca-file' ? bases.ca : bases.crt, arg.value), directive });
  });
  return out;
}

/**
 * Collects certificate references from `bind`, `server`, `default-server` and
 * `server-template` lines. Values built from environment variables are skipped.
 *
 * @param doc - Parsed document.
 * @returns The references and the global settings that affect them.
 */
export function collectCertificateConfig(doc: HaproxyDocument): CertificateConfig {
  const bases = { crt: globalValue(doc, 'crt-base'), ca: globalValue(doc, 'ca-base') };
  const references: CertificateReference[] = [];
  for (const section of doc.sections) {
    if (!LINE_SECTIONS.has(section.type)) continue;
    for (const directive of section.directives) {
      const side = SIDES.get(directive.keyword.value.toLowerCase());
      if (side) references.push(...referencesOn(directive, side, bases));
    }
  }
  return {
    references: references.slice(0, MAX_REFERENCES),
    completesChains: globalValue(doc, 'issuers-chain-path') !== undefined,
    crtBase: bases.crt,
  };
}

/**
 * @param config - Collected configuration.
 * @param line - 0-based line.
 * @param character - 0-based character.
 * @returns The reference whose path argument contains the position.
 */
export function referenceAt(config: CertificateConfig, line: number, character: number): CertificateReference | undefined {
  return config.references.find(({ arg }) =>
    arg.range.startLine === line && character >= arg.range.startCharacter && character <= arg.range.endCharacter);
}
