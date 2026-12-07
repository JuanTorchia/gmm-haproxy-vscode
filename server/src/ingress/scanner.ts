import { Position, Range } from 'vscode-languageserver/node';
import { findConfigMapKey } from './catalog';

export const HAPROXY_ANNOTATION_PREFIX = 'haproxy.org/';

export interface KubernetesIngressEntry {
  readonly key: string;
  readonly value: string;
  readonly rawValue: string;
  readonly kind: 'annotation' | 'configmap';
  readonly keyRange: Range;
  readonly valueRange: Range;
}

export interface KubernetesIngressResource {
  readonly kind: 'Ingress' | 'ConfigMap' | 'Helm values';
  readonly name: string;
  readonly markerRange: Range;
  readonly entries: readonly KubernetesIngressEntry[];
}

export interface KubernetesIngressDocument {
  readonly uri: string;
  readonly resources: readonly KubernetesIngressResource[];
  readonly entries: readonly KubernetesIngressEntry[];
}

interface SourceLine {
  readonly number: number;
  readonly text: string;
}

interface Pair {
  readonly key: string;
  readonly value: string;
}

/** Find HAProxy controller resources while leaving ordinary YAML to the YAML language server. */
export function scanKubernetesIngressYaml(text: string, uri: string): KubernetesIngressDocument {
  const lines = text.split(/\r?\n/).map((line, number) => ({ number, text: line }));
  const resources = chunks(lines).flatMap((documentLines) => scanChunk(documentLines, uri));
  return { uri, resources, entries: resources.flatMap((resource) => resource.entries) };
}

/** Return the catalog entry beneath a cursor, if one exists. */
export function ingressEntryAt(
  document: KubernetesIngressDocument,
  position: Position
): KubernetesIngressEntry | undefined {
  return document.entries.find((entry) => contains(entry.keyRange, position) || contains(entry.valueRange, position));
}

function scanChunk(lines: readonly SourceLine[], uri: string): KubernetesIngressResource[] {
  const rootIndent = minimumMappingIndent(lines);
  const kindLine = rootPair(lines, rootIndent, 'kind');
  const apiLine = rootPair(lines, rootIndent, 'apiVersion');
  const kind = unquote(parsePair(kindLine?.text ?? '')?.value ?? '');
  const apiVersion = unquote(parsePair(apiLine?.text ?? '')?.value ?? '');
  if (kind === 'Ingress' && /(?:networking\.k8s\.io|extensions)\//.test(apiVersion)) {
    const ingress = scanIngress(lines, rootIndent, kindLine);
    return ingress ? [ingress] : [];
  }
  if (kind === 'ConfigMap' && apiVersion === 'v1') {
    const configMap = scanConfigMap(lines, rootIndent, kindLine);
    return configMap ? [configMap] : [];
  }
  if (isValuesUri(uri)) {
    const values = scanHelmValues(lines);
    return values ? [values] : [];
  }
  return [];
}

function scanIngress(
  lines: readonly SourceLine[],
  rootIndent: number,
  kindLine: SourceLine | undefined
): KubernetesIngressResource | undefined {
  const metadata = rootPair(lines, rootIndent, 'metadata');
  const annotationsLine = metadata && findDirectChild(lines, metadata, 'annotations');
  const annotations = annotationsLine
    ? mappingEntries(blockLines(lines, annotationsLine), 'annotation')
      .filter((entry) => entry.key.startsWith(HAPROXY_ANNOTATION_PREFIX))
    : [];
  const spec = rootPair(lines, rootIndent, 'spec');
  const classLine = spec && findDirectChild(lines, spec, 'ingressClassName');
  const legacyClass = annotationsLine && findDirectChild(lines, annotationsLine, 'kubernetes.io/ingress.class');
  if (annotations.length === 0 && !isHaproxyClass(classLine) && !isHaproxyClass(legacyClass)) return undefined;
  return {
    kind: 'Ingress',
    name: metadataValue(lines, metadata, 'name') ?? '(unnamed)',
    markerRange: annotations[0]?.keyRange ?? lineRange(classLine ?? legacyClass ?? kindLine),
    entries: annotations,
  };
}

function scanConfigMap(
  lines: readonly SourceLine[],
  rootIndent: number,
  kindLine: SourceLine | undefined
): KubernetesIngressResource | undefined {
  const metadata = rootPair(lines, rootIndent, 'metadata');
  const name = metadataValue(lines, metadata, 'name') ?? '(unnamed)';
  const dataLine = rootPair(lines, rootIndent, 'data');
  const entries = dataLine ? mappingEntries(blockLines(lines, dataLine), 'configmap') : [];
  const identified = /haproxy/i.test(name)
    || lines.some((line) => /haproxytech\/kubernetes-ingress|kubernetes-ingress.*haproxy/i.test(line.text))
    || entries.some((entry) => findConfigMapKey(entry.key));
  if (!identified || !dataLine) return undefined;
  return {
    kind: 'ConfigMap',
    name,
    markerRange: entries[0]?.keyRange ?? lineRange(dataLine ?? kindLine),
    entries,
  };
}

function scanHelmValues(lines: readonly SourceLine[]): KubernetesIngressResource | undefined {
  const ingressLine = lines.find((line) => parsePair(line.text)?.key === 'ingress');
  if (!ingressLine) return undefined;
  const block = blockLines(lines, ingressLine);
  const annotationsLine = findDirectChild(block, ingressLine, 'annotations');
  const annotations = annotationsLine
    ? mappingEntries(blockLines(block, annotationsLine), 'annotation')
      .filter((entry) => entry.key.startsWith(HAPROXY_ANNOTATION_PREFIX))
    : [];
  const classLine = block.find((line) => {
    const key = parsePair(line.text)?.key;
    return (key === 'className' || key === 'ingressClassName' || key === 'class') && isHaproxyClass(line);
  });
  if (annotations.length === 0 && !classLine) return undefined;
  return {
    kind: 'Helm values',
    name: '(Helm values ingress)',
    markerRange: annotations[0]?.keyRange ?? lineRange(classLine ?? ingressLine),
    entries: annotations,
  };
}

function mappingEntries(
  lines: readonly SourceLine[],
  kind: KubernetesIngressEntry['kind']
): KubernetesIngressEntry[] {
  const result: KubernetesIngressEntry[] = [];
  const entryIndent = minimumMappingIndent(lines);
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (indentation(line.text) !== entryIndent) continue;
    const pair = parsePair(line.text);
    if (!pair) continue;
    const keyStart = line.text.indexOf(pair.key);
    const scalar = /^[|>][+-]?$/.test(pair.value);
    const valueLines = scalar ? indentedValueLines(lines, index, entryIndent) : [];
    const value = scalar ? blockValue(valueLines) : unquote(pair.value);
    const firstValue = valueLines[0];
    const valueStart = firstValue ? indentation(firstValue.text) : scalarValueStart(line.text, pair);
    const lastValue = valueLines.at(-1) ?? line;
    result.push({
      key: pair.key,
      value,
      rawValue: pair.value,
      kind,
      keyRange: createRange(line.number, keyStart, line.number, keyStart + pair.key.length),
      valueRange: createRange(firstValue?.number ?? line.number, valueStart, lastValue.number, lastValue.text.length),
    });
  }
  return result;
}

function indentedValueLines(lines: readonly SourceLine[], index: number, parentIndent: number): SourceLine[] {
  const result: SourceLine[] = [];
  for (let cursor = index + 1; cursor < lines.length; cursor++) {
    const line = lines[cursor];
    if (line.text.trim() && indentation(line.text) <= parentIndent) break;
    result.push(line);
  }
  return result;
}

function blockValue(lines: readonly SourceLine[]): string {
  const contentIndent = Math.min(...lines.filter((line) => line.text.trim()).map((line) => indentation(line.text)));
  if (!Number.isFinite(contentIndent)) return '';
  return lines.map((line) => line.text.slice(Math.min(contentIndent, line.text.length))).join('\n');
}

function chunks(lines: readonly SourceLine[]): SourceLine[][] {
  const result: SourceLine[][] = [];
  let current: SourceLine[] = [];
  for (const line of lines) {
    const trimmed = line.text.trim();
    if ((trimmed === '---' || trimmed.startsWith('--- #')) && current.length > 0) {
      result.push(current);
      current = [];
    } else current.push(line);
  }
  if (current.length > 0) result.push(current);
  return result;
}

function rootPair(lines: readonly SourceLine[], indent: number, key: string): SourceLine | undefined {
  return lines.find((line) => indentation(line.text) === indent && parsePair(line.text)?.key === key);
}

function findDirectChild(lines: readonly SourceLine[], parent: SourceLine, key: string): SourceLine | undefined {
  const children = blockLines(lines, parent);
  const childIndent = minimumMappingIndent(children);
  return children.find((line) => indentation(line.text) === childIndent && parsePair(line.text)?.key === key);
}

function blockLines(lines: readonly SourceLine[], parent: SourceLine): SourceLine[] {
  const index = lines.indexOf(parent);
  const parentIndent = indentation(parent.text);
  const result: SourceLine[] = [];
  for (let cursor = index + 1; cursor < lines.length; cursor++) {
    const line = lines[cursor];
    if (line.text.trim() && !line.text.trimStart().startsWith('{{') && indentation(line.text) <= parentIndent) break;
    result.push(line);
  }
  return result;
}

function metadataValue(lines: readonly SourceLine[], metadata: SourceLine | undefined, key: string): string | undefined {
  const line = metadata && findDirectChild(lines, metadata, key);
  return line ? unquote(parsePair(line.text)?.value ?? '') : undefined;
}

function parsePair(line: string): Pair | undefined {
  const match = line.match(/^\s*(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^:#][^:]*?))\s*:\s*(.*?)\s*$/);
  if (!match) return undefined;
  return { key: (match[1] ?? match[2] ?? match[3]).trim(), value: match[4].trim() };
}

function unquote(value: string): string {
  const uncommented = value.replace(/\s+#.*$/, '').trim();
  return (/^"[\s\S]*"$/.test(uncommented) || /^'[\s\S]*'$/.test(uncommented))
    ? uncommented.slice(1, -1)
    : uncommented;
}

function minimumMappingIndent(lines: readonly SourceLine[]): number {
  const indents = lines.filter((line) => parsePair(line.text)).map((line) => indentation(line.text));
  return indents.length > 0 ? Math.min(...indents) : -1;
}

function scalarValueStart(line: string, pair: Pair): number {
  const raw = line.indexOf(pair.value, line.indexOf(':') + 1);
  return Math.max(0, raw + (/^['"]/.test(pair.value) ? 1 : 0));
}

function indentation(line: string): number {
  return line.match(/^\s*/)?.[0].length ?? 0;
}

function isHaproxyClass(line: SourceLine | undefined): boolean {
  return line ? /^haproxy(?:\b|$)/i.test(unquote(parsePair(line.text)?.value ?? '')) : false;
}

function isValuesUri(uri: string): boolean {
  const file = decodeURIComponent(uri).split('/').at(-1)?.toLowerCase() ?? '';
  const extension = file.endsWith('.yaml') ? '.yaml' : file.endsWith('.yml') ? '.yml' : '';
  if (!extension) return false;
  const base = file.slice(0, -extension.length);
  return base === 'values' || base.startsWith('values-') || base.startsWith('values.') || base.endsWith('-values');
}

function lineRange(line: SourceLine | undefined): Range {
  return line ? createRange(line.number, 0, line.number, line.text.length) : createRange(0, 0, 0, 0);
}

function createRange(startLine: number, startCharacter: number, endLine: number, endCharacter: number): Range {
  return {
    start: { line: startLine, character: startCharacter },
    end: { line: endLine, character: endCharacter },
  };
}

function contains(range: Range, position: Position): boolean {
  if (position.line < range.start.line || position.line > range.end.line) return false;
  if (position.line === range.start.line && position.character < range.start.character) return false;
  return position.line !== range.end.line || position.character <= range.end.character;
}
