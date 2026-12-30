import * as net from 'node:net';
import {
  CompletionItem,
  CompletionItemKind,
  CompletionItemTag,
  Diagnostic,
  DiagnosticSeverity,
  Hover,
  InsertTextFormat,
  MarkupKind,
  Position,
  Range,
} from 'vscode-languageserver/node';
import { HaproxyParser } from '../parser/parser';
import { VersionRegistry } from '../registry/versionRegistry';
import { ValidationProvider } from '../validation/validator';
import {
  findConfigMapKey,
  findIngressAnnotation,
  getKubernetesIngressCatalog,
  KubernetesIngressDefinition,
} from './catalog';
import { ingressEntryAt, KubernetesIngressDocument, KubernetesIngressEntry } from './scanner';

const SOURCE = 'haproxy-kubernetes-ingress';
const SNIPPET_SECTIONS = new Map([
  ['backend-config-snippet', 'backend'],
  ['frontend-config-snippet', 'frontend'],
]);

/** Validate recognized HAProxy Ingress and controller ConfigMap resources. */
export function validateKubernetesIngressYaml(
  document: KubernetesIngressDocument,
  registry: VersionRegistry,
  haproxyVersion: string
): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  for (const entry of document.entries) {
    const definition = definitionFor(entry);
    if (!definition) {
      const suggestion = nearestKey(entry);
      diagnostics.push(diagnostic(entry.keyRange, 'unknown-key', `Unknown HAProxy Kubernetes Ingress Controller ${entry.kind === 'annotation' ? 'annotation' : 'ConfigMap key'}.${suggestion ? ` Did you mean ${suggestion}?` : ''}`));
      continue;
    }
    if (definition.removedIn) {
      diagnostics.push(diagnostic(entry.keyRange, 'removed-key', `Removed in HAProxy Kubernetes Ingress Controller ${definition.removedIn}: ${entry.key}. Use a v3 custom resource or ValidationRules custom annotation instead.`));
    } else if (definition.deprecated) {
      diagnostics.push(diagnostic(entry.keyRange, 'deprecated-key', `Deprecated HAProxy Kubernetes Ingress Controller key. ${definition.deprecated}`));
    }
    const invalid = invalidValue(entry, definition);
    if (invalid) diagnostics.push(diagnostic(entry.valueRange, 'invalid-value', invalid));
    diagnostics.push(...validateSnippet(entry, registry, haproxyVersion));
  }
  return diagnostics;
}

/** Provide official documentation for the annotation or ConfigMap key beneath the cursor. */
export function provideKubernetesIngressHover(
  document: KubernetesIngressDocument,
  position: Position
): Hover | null {
  const entry = ingressEntryAt(document, position);
  if (!entry) return null;
  const definition = definitionFor(entry);
  if (!definition) return {
    range: entry.keyRange,
    contents: { kind: MarkupKind.Markdown, value: `Unknown HAProxy Kubernetes Ingress Controller key \`${entry.key}\`.` },
  };
  const lifecycle = definition.removedIn
    ? ` · **Removed:** controller ${definition.removedIn}`
    : definition.deprecated ? ' · **Deprecated**' : '';
  return {
    range: entry.keyRange,
    contents: {
      kind: MarkupKind.Markdown,
      value: [
        `### \`${entry.key}\``,
        '',
        definition.description,
        '',
        `**Value:** \`${definition.type}\` · **Since:** controller ${definition.since}${lifecycle}`,
        '',
        `[HAProxy Kubernetes Ingress documentation](${definition.docsUrl})`,
      ].join('\n'),
    },
  };
}

/** Complete catalog keys only inside a previously recognized controller resource. */
export function provideKubernetesIngressCompletions(
  document: KubernetesIngressDocument,
  position: Position,
  linePrefix: string
): CompletionItem[] {
  if (document.resources.length === 0) return [];
  const indent = linePrefix.length - linePrefix.trimStart().length;
  const typed = linePrefix.trim().replace(/^['"]/, '');
  const annotationContext = typed.startsWith('haproxy.org/') || 'haproxy.org/'.startsWith(typed);
  const hasIngress = document.resources.some((resource) => resource.kind !== 'ConfigMap');
  const hasConfigMap = document.resources.some((resource) => resource.kind === 'ConfigMap');
  const definitions = annotationContext && hasIngress
    ? getKubernetesIngressCatalog().annotations
    : hasConfigMap ? getKubernetesIngressCatalog().configMapKeys : [];
  if (definitions.length === 0 || !safeKeyPrefix(typed)) return [];
  const range = createRange(position.line, indent, position.line, position.character);
  return definitions.map((definition) => completion(definition, range));
}

function completion(definition: KubernetesIngressDefinition, range: Range): CompletionItem {
  const snippet = SNIPPET_SECTIONS.has(suffix(definition.key)) ? `${definition.key}: |\n  \${1}` : `${definition.key}: "\${1}"`;
  return {
    label: definition.key,
    kind: CompletionItemKind.Property,
    tags: definition.removedIn || definition.deprecated ? [CompletionItemTag.Deprecated] : undefined,
    detail: `HAProxy Kubernetes Ingress · ${definition.type}`,
    documentation: { kind: MarkupKind.Markdown, value: `${definition.description}\n\n[Official documentation](${definition.docsUrl})` },
    textEdit: { range, newText: snippet },
    insertTextFormat: InsertTextFormat.Snippet,
  };
}

function validateSnippet(
  entry: KubernetesIngressEntry,
  registry: VersionRegistry,
  haproxyVersion: string
): Diagnostic[] {
  const section = SNIPPET_SECTIONS.get(suffix(entry.key));
  if (!section || entry.value.trim().length === 0 || /^\{\{/.test(entry.value.trim())) return [];
  const source = `${section} kubernetes-ingress-snippet\n${entry.value}`;
  const parsed = new HaproxyParser().parse(source, 'inmemory://kubernetes-ingress-snippet.cfg');
  const diagnostics = new ValidationProvider(registry, haproxyVersion, { fragment: true }).validate(parsed);
  return diagnostics.filter((item) => item.range.start.line > 0).map((item) => ({
    ...item,
    source: SOURCE,
    code: `snippet-${String(item.code ?? 'invalid')}`,
    message: `Invalid ${suffix(entry.key)}: ${typeof item.message === 'string' ? item.message : item.message.value}`,
    range: shiftRange(item.range, entry.valueRange.start.line - 1, entry.valueRange.start.character),
  }));
}

function invalidValue(entry: KubernetesIngressEntry, definition: KubernetesIngressDefinition): string | undefined {
  if (/^\{\{/.test(entry.rawValue) || /^[|>][+-]?$/.test(entry.rawValue)) return undefined;
  if (!/^['"]/.test(entry.rawValue) && isYamlNonStringScalar(entry.rawValue)) {
    return 'Kubernetes annotation and ConfigMap values must be YAML strings; quote this value.';
  }
  const type = definition.type.toLowerCase();
  const value = entry.value;
  if (type === 'bool' && !/^(?:true|false)$/i.test(value)) return `Expected "true" or "false", got ${JSON.stringify(value)}.`;
  if (type === 'number' && (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)))) return `Expected a non-negative integer, got ${JSON.stringify(value)}.`;
  if (type === 'time' && !/^\d+(?:ms|s|m|h|d)?$/.test(value)) return `Expected a HAProxy duration such as "500ms", "5s", or "1m", got ${JSON.stringify(value)}.`;
  if (/ips|cidrs/i.test(type) && !value.startsWith('patterns/') && !value.split(',').every(validCidr)) {
    return 'Expected a comma-separated list of IP addresses or CIDR ranges.';
  }
  const choices = definition.values.filter((choice) => /^[\w.-]+$/.test(choice));
  if (choices.length > 0 && choices.length === definition.values.length && !choices.includes(value)) {
    return `Expected one of ${choices.map((choice) => `"${choice}"`).join(', ')}.`;
  }
  return undefined;
}

function definitionFor(entry: KubernetesIngressEntry): KubernetesIngressDefinition | undefined {
  return entry.kind === 'annotation' ? findIngressAnnotation(entry.key) : findConfigMapKey(entry.key);
}

function nearestKey(entry: KubernetesIngressEntry): string | undefined {
  const candidates = entry.kind === 'annotation'
    ? getKubernetesIngressCatalog().annotations
    : getKubernetesIngressCatalog().configMapKeys;
  let best: { key: string; distance: number } | undefined;
  for (const candidate of candidates) {
    const distance = levenshtein(entry.key, candidate.key);
    if (!best || distance < best.distance) best = { key: candidate.key, distance };
  }
  return best && best.distance <= 5 ? best.key : undefined;
}

function diagnostic(range: Range, code: string, message: string): Diagnostic {
  return { range, severity: DiagnosticSeverity.Warning, source: SOURCE, code: `${SOURCE}-${code}`, message };
}

function validCidr(candidate: string): boolean {
  const [address, prefix, extra] = candidate.trim().split('/');
  const version = net.isIP(address);
  if (!version || extra !== undefined) return false;
  return prefix === undefined || (/^\d+$/.test(prefix) && Number(prefix) <= (version === 4 ? 32 : 128));
}

function isYamlNonStringScalar(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.toLowerCase() === 'true' || trimmed.toLowerCase() === 'false') return true;
  return trimmed.length > 0 && Number.isFinite(Number(trimmed));
}

function safeKeyPrefix(value: string): boolean {
  return value.length === 0 || /^[a-zA-Z0-9./_-]+$/.test(value);
}

function suffix(key: string): string {
  return key.slice(key.indexOf('/') + 1);
}

function shiftRange(range: Range, lineOffset: number, firstLineCharacterOffset: number): Range {
  const startLine = range.start.line + lineOffset;
  const endLine = range.end.line + lineOffset;
  return createRange(
    startLine,
    range.start.character + (range.start.line === 1 ? firstLineCharacterOffset : 0),
    endLine,
    range.end.character + (range.end.line === 1 ? firstLineCharacterOffset : 0)
  );
}

function createRange(startLine: number, startCharacter: number, endLine: number, endCharacter: number): Range {
  return {
    start: { line: startLine, character: startCharacter },
    end: { line: endLine, character: endCharacter },
  };
}

function levenshtein(left: string, right: string): number {
  const row = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i++) {
    let previous = row[0];
    row[0] = i;
    for (let j = 1; j <= right.length; j++) {
      const saved = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (left[i - 1] === right[j - 1] ? 0 : 1));
      previous = saved;
    }
  }
  return row[right.length];
}
