import { Diagnostic, DiagnosticSeverity } from 'vscode-languageserver/node';
import { HaproxyDocument, HaproxySection, HaproxyDirective } from '../parser/ast';
import { isDynamicName } from '../shared/dynamicName';
import { VersionRegistry, VERSION_EOL } from '../registry/versionRegistry';
import { validateCrossReferences, validateMixedDefaultsUse, validateUnreferencedSymbols } from './validatorCrossRef';
import { ConfigSymbols, collectConfigSymbols, mergeConfigSymbols } from './configSymbols';
import { DocumentRuleContext, FileLookup, RuleContext, StickCounterLimit, removedMessage, ruleError, ruleWarning } from './rules/shared';
import { deprecationRule } from './rules/deprecationRule';
import { wrongSectionRule } from './rules/sectionRule';
import { modeConflictRule } from './rules/modeRule';
import { actionKeywordRule, stickCounterLimit } from './rules/actionRule';
import { timeoutValueRule } from './rules/timeoutRule';
import { portRangeRule } from './rules/portRule';
import { arityRule } from './rules/arityRule';
import { updateRule } from './rules/updateRule';
import { nameRules } from './rules/nameRules';
import { oldSyntaxRule } from './rules/oldSyntaxRule';
import { unknownOptionRule } from './rules/unknownOptionRule';
import { undefinedReferenceRule } from './rules/undefinedReferenceRule';
import { ruleOrderRule } from './rules/ruleOrderRule';
import { unreachableBackendRule } from './rules/unreachableBackendRule';
import { unusedAclRule } from './rules/unusedAclRule';
import { missingTimeoutRule } from './rules/missingTimeoutRule';
import { missingFileRule } from './rules/missingFileRule';
import { DEFAULT_TLS_LINT, TlsLintSettings, tlsLint } from './tls/tlsLint';
import { certificateLint } from './certificates/certificateLint';
import { CertificateSettings, DEFAULT_CERTIFICATE_SETTINGS } from '../certificates/options';

const MAX_DIAGNOSTICS = 100;
/** First version that warns about a `defaults` section used both explicitly and implicitly. */
const MIXED_DEFAULTS_WARNING_SINCE = '2.6';

/** A per-directive validation strategy. */
type DirectiveRule = (directive: HaproxyDirective, context: RuleContext) => Diagnostic[];

/** Rules applied, in order, to every directive that resolved to a known definition. */
const DIRECTIVE_RULES: readonly DirectiveRule[] = [
  deprecationRule,
  wrongSectionRule,
  modeConflictRule,
  actionKeywordRule,
  timeoutValueRule,
  portRangeRule,
  arityRule,
  updateRule,
];

/** A whole-document lint strategy: looks across directives and sections. */
type DocumentRule = (doc: HaproxyDocument, context: DocumentRuleContext) => Diagnostic[];

/** Per-rule switches for the routing and hygiene lint rules. All default to on. */
export interface LintToggles {
  readonly ruleOrder: boolean;
  readonly unreachableBackends: boolean;
  readonly unusedAcls: boolean;
  readonly missingTimeouts: boolean;
  readonly missingFiles: boolean;
}

export const DEFAULT_LINT_TOGGLES: LintToggles = {
  ruleOrder: true,
  unreachableBackends: true,
  unusedAcls: true,
  missingTimeouts: true,
  missingFiles: true,
};

/** Lint rules, each gated by its toggle. */
const DOCUMENT_RULES: ReadonlyArray<readonly [keyof LintToggles, DocumentRule]> = [
  ['ruleOrder', ruleOrderRule],
  ['unreachableBackends', unreachableBackendRule],
  ['unusedAcls', unusedAclRule],
  ['missingTimeouts', missingTimeoutRule],
  ['missingFiles', missingFileRule],
];

/** Optional inputs that change what the validator reports. */
export interface ValidationOptions {
  /** Which lint rules run. Defaults to all of them. */
  readonly lint?: LintToggles;
  /** File lookup for the missing-file and DH-parameter rules. Without it they report nothing. */
  readonly files?: FileLookup;
  /** TLS lint profile and switches. Defaults to the intermediate profile, all rules on. */
  readonly tls?: TlsLintSettings;
  /** Certificate inspection. Defaults to on, workspace files only, 30-day expiry warning. */
  readonly certificates?: CertificateSettings;
  /**
   * Symbols of the other configs HAProxy may load together with this one (`-f conf.d/`).
   * Without it, cross-references resolve within the document only.
   */
  readonly workspace?: ConfigSymbols;
  /**
   * The document is only part of a section, such as a Kubernetes Ingress snippet, so the
   * ACLs it uses may be declared in the rest of it.
   */
  readonly fragment?: boolean;
  /** Reference time for certificate expiry. Defaults to the current time. */
  readonly now?: Date;
}

/**
 * Validates a parsed HAProxy document against a specific version's directive set.
 *
 * This class is the composition root: it resolves each directive against the
 * registry and hands the result to the rules in `rules/`. Two things stay here
 * on purpose rather than becoming rules:
 *  - Directive resolution (combined-name lookup and the since-version fallback
 *    for unknown directives) produces the definition every rule reads, so it
 *    cannot itself be a rule.
 *  - The end-of-life warning is about the whole document, not one directive,
 *    and does not fit the `(directive, context)` rule signature.
 */
export class ValidationProvider {
  constructor(
    private readonly registry: VersionRegistry,
    private readonly version: string,
    private readonly options: ValidationOptions = {}
  ) {}

  validate(doc: HaproxyDocument): Diagnostic[] {
    const diagnostics: Diagnostic[] = [];

    // Warn once per document when validating against an end-of-life HAProxy version
    const eolDate = VERSION_EOL[this.registry.resolveVersion(this.version)];
    if (eolDate) {
      diagnostics.push({
        severity: DiagnosticSeverity.Warning,
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
        message: `HAProxy ${this.registry.resolveVersion(this.version)} reached end of life (${eolDate}). Consider upgrading to 3.2 LTS or 3.4 LTS.`,
        source: 'haproxy',
      });
    }

    // Surface parse errors first
    for (const err of doc.parseErrors) {
      diagnostics.push((err.severity === 'error' ? ruleError : ruleWarning)(err.range, err.message));
      if (diagnostics.length >= MAX_DIAGNOSTICS) return diagnostics;
    }

    const stickCounters = stickCounterLimit(doc, this.registry, this.version);
    for (const section of doc.sections) {
      this.validateSection(section, diagnostics, stickCounters);
      if (diagnostics.length >= MAX_DIAGNOSTICS) return diagnostics;
    }

    diagnostics.push(...oldSyntaxRule(doc, this.registry, this.version));
    diagnostics.push(...unknownOptionRule(doc, this.registry, this.version));
    diagnostics.push(...nameRules(doc, this.registry, this.version, this.options.fragment === true));
    if (diagnostics.length >= MAX_DIAGNOSTICS) return diagnostics.slice(0, MAX_DIAGNOSTICS);

    const symbols = this.crossReferenceSymbols(doc);
    validateCrossReferences(doc, symbols, diagnostics);
    if (!this.options.fragment) diagnostics.push(...undefinedReferenceRule(doc, symbols.definedNames));
    validateUnreferencedSymbols(doc, symbols, this.options.workspace, diagnostics);
    if (this.registry.compareVersions(this.version, MIXED_DEFAULTS_WARNING_SINCE) >= 0) {
      validateMixedDefaultsUse(doc, diagnostics);
    }
    this.runDocumentRules(doc, diagnostics);

    return diagnostics.slice(0, MAX_DIAGNOSTICS);
  }

  private crossReferenceSymbols(doc: HaproxyDocument): ConfigSymbols {
    const own = collectConfigSymbols(doc, this.options.files);
    return this.options.workspace ? mergeConfigSymbols([own, this.options.workspace]) : own;
  }

  private runDocumentRules(doc: HaproxyDocument, out: Diagnostic[]): void {
    const lint = this.options.lint ?? DEFAULT_LINT_TOGGLES;
    const context: DocumentRuleContext = { files: this.options.files };
    for (const [toggle, rule] of DOCUMENT_RULES) {
      if (out.length >= MAX_DIAGNOSTICS) return;
      if (lint[toggle]) out.push(...rule(doc, context));
    }
    if (out.length < MAX_DIAGNOSTICS) out.push(...tlsLint(doc, this.options.tls ?? DEFAULT_TLS_LINT, this.options.files));
    if (out.length < MAX_DIAGNOSTICS) {
      const certificates = this.options.certificates ?? DEFAULT_CERTIFICATE_SETTINGS;
      out.push(...certificateLint(doc, certificates, this.options.files, this.options.now ?? new Date()));
    }
  }

  private validateSection(section: HaproxySection, out: Diagnostic[], stickCounters?: StickCounterLimit): void {
    // use-server cross-reference: server must be defined in the same section
    if (section.type === 'backend' || section.type === 'listen') {
      const definedServers = new Set<string>();
      for (const dir of section.directives) {
        const kw = dir.keyword.value.toLowerCase();
        if (kw === 'server' || kw === 'server-template') {
          const a = dir.args[0];
          if (a) definedServers.add(a.value.toLowerCase());
        }
      }
      for (const dir of section.directives) {
        if (out.length >= MAX_DIAGNOSTICS) break;
        if (dir.keyword.value.toLowerCase() !== 'use-server') continue;
        const a = dir.args[0];
        if (a && !isDynamicName(a.value) && !definedServers.has(a.value.toLowerCase())) {
          out.push(ruleError(a.range,
            `'${a.value}' is referenced by 'use-server' but no server named '${a.value}' is defined in this section.`));
        }
      }
    }

    for (const directive of section.directives) {
      this.validateDirective(directive, section, out, stickCounters);
      if (out.length >= MAX_DIAGNOSTICS) return;
    }
  }

  private validateDirective(
    directive: HaproxyDirective,
    section: HaproxySection,
    out: Diagnostic[],
    stickCounters?: StickCounterLimit
  ): void {
    const target = withoutInversionPrefix(directive);
    const candidates = candidateNames(target);
    const def = candidates.map((name) => this.registry.getDirective(name, this.version, section.type)).find(Boolean);

    if (!def) {
      out.push(ruleError(target.keyword.range, this.unresolvedMessage(candidates)));
      return;
    }

    const context: RuleContext = {
      resolvedName: def.name,
      definition: def,
      inverted: directive.keyword.value.toLowerCase() === 'no' && target !== directive,
      sectionType: section.type,
      sectionMode: section.mode,
      version: this.version,
      registry: this.registry,
      stickCounters,
    };
    for (const rule of DIRECTIVE_RULES) {
      out.push(...rule(target, context));
    }
  }

  /** Explains why a directive did not resolve: removed, not yet available, or unknown. */
  private unresolvedMessage(candidates: readonly string[]): string {
    const removed = candidates.map((name) => this.registry.getRemovedDirective(name, this.version)).find(Boolean);
    if (removed) return removedMessage(removed, this.version);

    const kwName = candidates[candidates.length - 1];
    const combinedName = candidates.length > 1 ? (candidates[candidates.length - 2]) : null;
    const combinedSince = candidates.slice(0, -1).map((name) => this.findSinceVersion(name)).find(Boolean);
    const nearestVersion = combinedSince ?? this.findSinceVersion(kwName);
    // Only show the two-word form when it names a real directive family
    // (`option foo`); otherwise the second word is just an argument.
    const useCombined = combinedName !== null && (combinedSince !== undefined || this.hasCombinedNames(kwName));
    const displayName = useCombined ? combinedName : kwName;
    return nearestVersion
      ? `Unknown directive '${displayName}'. It may be available since HAProxy ${nearestVersion}.`
      : `Unknown directive '${displayName}'.`;
  }

  private hasCombinedNames(kwName: string): boolean {
    const prefix = `${kwName} `;
    for (const name of this.registry.getDirectives(this.version).keys()) {
      if (name.startsWith(prefix)) return true;
    }
    return false;
  }

  private findSinceVersion(name: string): string | undefined {
    for (const v of this.registry.getKnownVersions()) {
      const def = this.registry.getDirective(name, v);
      if (def) return def.sinceVersion;
    }
    return undefined;
  }
}

/** Prefixes that invert or reset a keyword (`no option httplog`, `default option httplog`). */
const INVERSION_PREFIXES = new Set(['no', 'default']);

/** The directive without a leading `no`/`default`, which HAProxy applies to the keyword that follows. */
function withoutInversionPrefix(directive: HaproxyDirective): HaproxyDirective {
  const [next, ...rest] = directive.args;
  if (!next || !INVERSION_PREFIXES.has(directive.keyword.value.toLowerCase())) return directive;
  return { ...directive, keyword: { value: next.value, range: next.range }, args: rest };
}

/**
 * Names to look a directive up by, most specific first: up to three words
 * (`capture request header`), with parenthesised arguments dropped
 * (`http-check set-var(check.path)` → `http-check set-var`).
 */
function candidateNames(directive: HaproxyDirective): string[] {
  const words = [directive.keyword.value, ...directive.args.slice(0, 2).map((a) => a.value)].map((w) =>
    w.toLowerCase().replace(/\(.*$/, '')
  );
  const names: string[] = [];
  for (let n = words.length; n >= 1; n--) names.push(words.slice(0, n).join(' '));
  return names;
}
