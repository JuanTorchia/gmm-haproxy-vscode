import { Diagnostic, DiagnosticSeverity, Range } from 'vscode-languageserver/node';
import { HaproxyDirective, HaproxyDocument, SourceRange } from '../parser/ast';
import { isDynamicName } from '../shared/dynamicName';
import { RuleId } from './ruleIds';
import { ConfigSymbols, resolveImplicitDefaults } from './configSymbols';

const MAX_DIAGNOSTICS = 100;

// ─── Shared helpers ───────────────────────────────────────────────────────────

function toRange(r: SourceRange): Range {
  return {
    start: { line: r.startLine, character: r.startCharacter },
    end: { line: r.endLine, character: r.endCharacter },
  };
}

function warning(code: RuleId, range: Range, message: string): Diagnostic {
  return { severity: DiagnosticSeverity.Warning, range, message, source: 'haproxy', code };
}

function info(code: RuleId, range: Range, message: string): Diagnostic {
  return { severity: DiagnosticSeverity.Information, range, message, source: 'haproxy', code };
}

// ─── Sub-functions for validateUnreferencedSymbols ───────────────────────────

function checkUnreferencedBackends(doc: HaproxyDocument, symbols: ConfigSymbols, out: Diagnostic[]): void {
  if (symbols.anyBackendMayBeUsed) return;
  for (const section of doc.sections) {
    if (out.length >= MAX_DIAGNOSTICS) return;
    if (section.type === 'backend' && section.name && section.nameToken &&
        !symbols.backendRefs.has(section.name.toLowerCase())) {
      out.push(info('unused-backend', toRange(section.nameToken.range),
        `Backend '${section.name}' is never referenced (use_backend, default_backend, table, track or a sample fetch) ` +
        'in this file or the other configs of the workspace.'));
    }
  }
}

function checkUnreferencedDefaults(
  doc: HaproxyDocument, symbols: ConfigSymbols, workspace: ConfigSymbols | undefined, out: Diagnostic[]
): void {
  const implicit = resolveImplicitDefaults(doc);
  for (const section of doc.sections) {
    if (out.length >= MAX_DIAGNOSTICS) return;
    if (section.type !== 'defaults' || !section.name || !section.nameToken) continue;
    const usedByLaterConfig = section === implicit.last && workspace?.inheritsEarlierDefaults === true;
    if (usedByLaterConfig || implicit.users.has(section) || symbols.defaultsRefs.has(section.name.toLowerCase())) continue;
    out.push(info('unused-defaults', toRange(section.nameToken.range),
      `Defaults profile '${section.name}' is never referenced by a 'from' clause nor inherited by a proxy below it ` +
      'in this file or the other configs of the workspace.'));
  }
}

function checkCacheReference(kw: string, directive: HaproxyDirective, symbols: ConfigSymbols, out: Diagnostic[]): void {
  const action = directive.args[0]?.value.toLowerCase();
  const usesCache = (kw === 'http-request' && action === 'cache-use') ||
    (kw === 'http-response' && action === 'cache-store');
  const a = directive.args[1];
  if (usesCache && a && !symbols.caches.has(a.value.toLowerCase())) {
    out.push(warning('undefined-cache', toRange(a.range),
      `Cache section '${a.value}' is not defined in this file or the other configs of the workspace.`));
  }
}

// ─── Exported functions ───────────────────────────────────────────────────────

/**
 * Reports backends and named defaults that nothing references.
 *
 * @param doc - Parsed document.
 * @param symbols - This document's symbols merged with those of the other configs loaded with it.
 * @param workspace - Symbols of the other configs alone, if any.
 * @param out - Diagnostics to append to.
 * @returns Nothing.
 */
export function validateUnreferencedSymbols(
  doc: HaproxyDocument, symbols: ConfigSymbols, workspace: ConfigSymbols | undefined, out: Diagnostic[]
): void {
  if (out.length >= MAX_DIAGNOSTICS) return;
  checkUnreferencedBackends(doc, symbols, out);
  checkUnreferencedDefaults(doc, symbols, workspace, out);
}

/**
 * Warns about named defaults this file uses both through `from` and implicitly, as HAProxy does at startup since 2.6.
 *
 * @param doc - Parsed document.
 * @param out - Diagnostics to append to.
 * @returns Nothing.
 */
export function validateMixedDefaultsUse(doc: HaproxyDocument, out: Diagnostic[]): void {
  const explicit = new Set(doc.sections.map((s) => s.from?.value.toLowerCase()));
  for (const [section, user] of resolveImplicitDefaults(doc).users) {
    if (out.length >= MAX_DIAGNOSTICS) return;
    if (!section.nameToken || !explicit.has(section.name.toLowerCase())) continue;
    out.push(warning('mixed-defaults-use', toRange(section.nameToken.range),
      `Defaults profile '${section.name}' is used both explicitly ('from ${section.name}') and implicitly ` +
      `(${user.type} '${user.name}' has no 'from'). HAProxy warns about this ambiguity. Add 'from ${section.name}' ` +
      'to every proxy that needs it, or add a last defaults section reserved for implicit use.'));
  }
}

/**
 * Reports `from`, `use_backend`/`default_backend` and cache references to names nothing defines.
 *
 * @param doc - Parsed document.
 * @param symbols - This document's symbols merged with those of the other configs loaded with it.
 * @param out - Diagnostics to append to.
 * @returns Nothing.
 */
export function validateCrossReferences(doc: HaproxyDocument, symbols: ConfigSymbols, out: Diagnostic[]): void {
  for (const section of doc.sections) {
    if (section.from && out.length < MAX_DIAGNOSTICS && !symbols.defaults.has(section.from.value.toLowerCase())) {
      out.push(warning('undefined-defaults', toRange(section.from.range),
        `'${section.from.value}' is referenced via 'from' but no defaults section named '${section.from.value}' ` +
        'is defined in this file or the other configs of the workspace.'));
    }

    for (const directive of section.directives) {
      if (out.length >= MAX_DIAGNOSTICS) return;
      const kw = directive.keyword.value.toLowerCase();
      const a = directive.args[0];
      if ((kw === 'use_backend' || kw === 'default_backend') && a && !isDynamicName(a.value) &&
          !symbols.backends.has(a.value.toLowerCase())) {
        out.push(warning('undefined-backend', toRange(a.range),
          `'${a.value}' is referenced by '${kw}' but no backend or listen section named '${a.value}' ` +
          'is defined in this file or the other configs of the workspace.'));
      }
      checkCacheReference(kw, directive, symbols, out);
    }
  }
}
