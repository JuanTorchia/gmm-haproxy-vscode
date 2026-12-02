import { Diagnostic, DiagnosticSeverity, Range } from 'vscode-languageserver/node';
import { HaproxyDirective, SectionType, SourceRange } from '../../parser/ast';
import { DirectiveDefinition, VersionRegistry } from '../../registry/versionRegistry';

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
  /** Type of the section the directive appears in. */
  readonly sectionType: SectionType;
  /** Effective mode of that section, inherited from `defaults` when not set locally. */
  readonly sectionMode: 'http' | 'tcp' | undefined;
  /** HAProxy version being validated against, as configured by the user. */
  readonly version: string;
  /** Registry for version comparisons and deprecation lookups. */
  readonly registry: VersionRegistry;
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

/** Resolves file references (`-f`, `map()`) against the filesystem. */
export interface FileLookup {
  /** Absolute directories a relative or production path may be found under (config dir, workspace roots). */
  readonly searchRoots: readonly string[];
  /**
   * @param absolutePath - Absolute path to probe.
   * @returns Whether a file exists at that path.
   */
  exists(absolutePath: string): boolean;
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
