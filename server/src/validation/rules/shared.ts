import * as path from 'path';
import { Diagnostic, DiagnosticSeverity, Range } from 'vscode-languageserver/node';
import { HaproxyDirective, HaproxyDocument, SectionType, SourceRange } from '../../parser/ast';
import { DirectiveDefinition, RemovedDirective, VersionRegistry } from '../../registry/versionRegistry';

/**
 * Everything a per-directive validation rule may read beyond the directive itself.
 *
 * Built once per directive by the validator after the directive has been
 * resolved against the registry. Rules only read it. Document-level concerns
 * (EOL warnings, cross-references) are deliberately absent: a rule sees one
 * directive, its section and the target version.
 */
export interface RuleContext {
  /** Directive name as resolved by the registry, e.g. `timeout connect`. Equal to `definition.name`. */
  readonly resolvedName: string;
  /** The registry definition the directive resolved to. */
  readonly definition: DirectiveDefinition;
  /** Whether the line starts with `no`, which HAProxy only accepts on invertible keywords. */
  readonly inverted: boolean;
  /** Type of the section the directive appears in. */
  readonly sectionType: SectionType;
  /** Effective mode of that section, inherited from `defaults` when not set locally. */
  readonly sectionMode: 'http' | 'tcp' | undefined;
  /** HAProxy version being validated against, as configured by the user. */
  readonly version: string;
  /** Registry for version comparisons and deprecation lookups. */
  readonly registry: VersionRegistry;
  /** Stick counters the config allocates; undefined when it cannot be known (fragment without `global`). */
  readonly stickCounters?: StickCounterLimit;
}

/** How many `track-sc<N>` slots HAProxy allocates for a config. */
export interface StickCounterLimit {
  readonly count: number;
  /** Whether `tune.stick-counters` sets it, rather than the built-in default. */
  readonly explicit: boolean;
}

/**
 * Converts a parser source range into an LSP range.
 *
 * @param r - Range carried by an AST node.
 * @returns The equivalent LSP range.
 */
export function toRange(r: SourceRange): Range {
  return {
    start: { line: r.startLine, character: r.startCharacter },
    end: { line: r.endLine, character: r.endCharacter },
  };
}

/**
 * Builds an error diagnostic — the config will not load.
 *
 * @param range - Source range to underline.
 * @param message - What is wrong and how to fix it.
 * @returns The diagnostic.
 */
export function ruleError(range: SourceRange, message: string): Diagnostic {
  return { severity: DiagnosticSeverity.Error, range: toRange(range), message, source: 'haproxy' };
}

/**
 * Builds a warning diagnostic — the config loads but may behave unexpectedly.
 *
 * @param range - Source range to underline.
 * @param message - What is wrong and how to fix it.
 * @returns The diagnostic.
 */
export function ruleWarning(range: SourceRange, message: string): Diagnostic {
  return { severity: DiagnosticSeverity.Warning, range: toRange(range), message, source: 'haproxy' };
}

/**
 * Builds an information diagnostic — a suggestion; the config loads and behaves as written.
 *
 * @param range - Source range to underline.
 * @param message - What is wrong and how to fix it.
 * @returns The diagnostic.
 */
export function ruleInfo(range: SourceRange, message: string): Diagnostic {
  return { severity: DiagnosticSeverity.Information, range: toRange(range), message, source: 'haproxy' };
}

/**
 * Explains that a directive is no longer accepted, with what to use instead.
 *
 * @param removed - The removed directive as found by the registry.
 * @param version - HAProxy version being validated against.
 * @returns The diagnostic message.
 */
export function removedMessage(removed: RemovedDirective, version: string): string {
  const message = `'${removed.name}' was removed in HAProxy ${removed.removedInVersion} and is not accepted by HAProxy ${version}.`;
  return removed.migration ? `${message} ${removed.migration}` : message;
}

/** Resolves file references (`-f`, `map()`) against the filesystem. */
export interface FileLookup {
  /** Absolute directories a relative or production path may be found under (config dir, workspace roots). */
  readonly searchRoots: readonly string[];
  /**
   * @param absolutePath - Absolute path to probe.
   * @returns Whether a file exists at that path.
   */
  exists(absolutePath: string): boolean;
  /**
   * Reads a referenced file. It is looked up inside the workspace first (symlinks
   * may not lead out of it); only with `allowOutsideWorkspace` is the path also
   * read as written.
   *
   * @param reference - Path as written in the config.
   * @param maxBytes - Larger files are not read.
   * @param allowOutsideWorkspace - The user's opt-in to read outside the workspace.
   * @returns The file, or `undefined` when not found, not allowed or too large.
   */
  readReferenced?(reference: string, maxBytes: number, allowOutsideWorkspace?: boolean): ReadFile | undefined;
}

/** A file read on behalf of a rule or provider. */
export interface ReadFile {
  /** Absolute path that was read. */
  readonly path: string;
  readonly contents: Buffer;
}

/**
 * @param root - Absolute directory.
 * @param candidate - Absolute path.
 * @returns Whether `candidate` is `root` or lies below it.
 */
export function isInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return !relative.startsWith('..') && !path.isAbsolute(relative);
}

/**
 * Candidate locations for a referenced file: every trailing part of it under each
 * search root. `/etc/haproxy/maps/hosts.map` is found as
 * `<root>/etc/haproxy/maps/hosts.map`, `<root>/maps/hosts.map`, … so a repository
 * that mirrors the production layout is recognised.
 *
 * The reference itself is never probed: it comes from untrusted config text, and
 * an absolute or UNC path (`\\host\share`) would reach outside the workspace.
 * Candidates that `..` would lead out of their root are dropped for the same reason.
 *
 * @param reference - Path as written in the config.
 * @param roots - Absolute directories to look under.
 * @returns Candidate absolute paths, most specific first.
 */
export function referenceCandidates(reference: string, roots: readonly string[]): string[] {
  const parts = reference.split(/[\\/]+/).filter((p) => p.length > 0 && p !== '.');
  const out: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const suffix = parts.slice(i);
    for (const root of roots) {
      const candidate = path.join(root, ...suffix);
      if (isInside(root, candidate)) out.push(candidate);
    }
  }
  return out;
}

/**
 * Everything a whole-document lint rule may read beyond the document itself.
 * Lint rules look across directives (ordering, inheritance, usage), so they do
 * not fit the per-directive `(directive, context)` signature.
 */
export interface DocumentRuleContext {
  /** File lookup for rules that check referenced files. Absent when the document is not on disk. */
  readonly files?: FileLookup;
}

/** What a rule about lines HAProxy refuses while loading may read beyond the document. */
export interface VersionContext {
  /**
   * @param version - A HAProxy version such as `3.3`.
   * @returns Whether the config is validated against that version or a later one.
   */
  isAtLeast(version: string): boolean;
}

/**
 * @param registry - Registry used to compare versions.
 * @param version - HAProxy version being validated against.
 * @returns The context for that version, or the nearest known one.
 */
export function versionContext(registry: VersionRegistry, version: string): VersionContext {
  const resolved = registry.resolveVersion(version);
  return { isAtLeast: (other) => registry.compareVersions(resolved, other) >= 0 };
}

/** Branches and loops of Jinja, Go templates and ERB, as in `haproxy.cfg.j2`. `{%[src]}` is a HAProxy log format instead. */
const TEMPLATE_BLOCK = /\{%[-+]?\s|\{\{-?\s*(?:if|else|range|with|end)\b|<%/;

/**
 * @param doc - Parsed document.
 * @returns Whether it is a template with branches or loops, whose output HAProxy loads instead.
 */
export function isTemplate(doc: HaproxyDocument): boolean {
  return doc.sections.some((section) => section.directives.some((directive) => TEMPLATE_BLOCK.test(directive.raw)));
}

/** Characters HAProxy accepts in proxy, server and ACL names. Anything else is an expansion or a template placeholder. */
const PLAIN_NAME = /^[\w.:-]{1,256}$/;

/**
 * @param name - Name as written in the config.
 * @returns Whether it is a literal HAProxy name, comparable with others.
 */
export function isPlainName(name: string): boolean {
  return PLAIN_NAME.test(name);
}

/** `server-template <prefix> <num | low-high>`. */
const TEMPLATE_BOUND = /^\d{1,6}$/;
/** Servers expanded per `server-template`; the rest of a larger pool is left out. */
export const MAX_TEMPLATE_SERVERS = 1024;

/**
 * @param prefix - Name prefix of a `server-template` line.
 * @param range - Its `<num | low-high>` argument.
 * @returns The server names it creates, up to {@link MAX_TEMPLATE_SERVERS}; none when the range is not a number.
 */
export function templateServerNames(prefix: string, range: string | undefined): string[] {
  const bounds = (range ?? '').split('-');
  if (bounds.length > 2 || !bounds.every((b) => TEMPLATE_BOUND.test(b))) return [];
  const [low, last] = bounds.length === 2 ? [Number(bounds[0]), Number(bounds[1])] : [1, Number(bounds[0])];
  const high = Math.min(last, low + MAX_TEMPLATE_SERVERS - 1);
  return Array.from({ length: Math.max(high - low + 1, 0) }, (_, i) => `${prefix}${low + i}`);
}

/**
 * Links a diagnostic to the line it conflicts with.
 *
 * @param diagnostic - Diagnostic to extend.
 * @param uri - Document of the related line.
 * @param range - Range of the related line.
 * @param message - What is there.
 * @returns The diagnostic with its related information.
 */
export function withRelated(diagnostic: Diagnostic, uri: string, range: SourceRange, message: string): Diagnostic {
  return { ...diagnostic, relatedInformation: [{ location: { uri, range: toRange(range) }, message }] };
}

/** Section types that hold proxy rules (`acl`, `http-request`, `use_backend`, …). */
export const PROXY_SECTIONS: ReadonlySet<SectionType> = new Set<SectionType>(['frontend', 'backend', 'listen']);

/**
 * Finds where a directive's `if`/`unless` condition starts.
 *
 * @param directive - Directive to inspect.
 * @returns Index into `directive.args` of the `if`/`unless` keyword, or -1 when unconditional.
 */
export function conditionIndex(directive: HaproxyDirective): number {
  return directive.args.findIndex((a) => {
    const v = a.value.toLowerCase();
    return v === 'if' || v === 'unless';
  });
}

/**
 * @param directive - Directive to inspect.
 * @returns Its keyword, lower-cased.
 */
export function keywordOf(directive: HaproxyDirective): string {
  return directive.keyword.value.toLowerCase();
}
