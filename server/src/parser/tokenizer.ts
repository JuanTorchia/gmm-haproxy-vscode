import { SourceRange, Token } from './ast';

interface LogicalLine {
  readonly tokens: Token[];
  readonly endLineIndex: number;
  readonly endCharacter: number;
}

interface LineBoundary {
  readonly endCharacter: number;
  readonly continued: boolean;
  readonly commentStart?: number;
}

/**
 * Join only physical lines ending in an unquoted, unescaped continuation marker.
 * @param lines Physical source lines.
 * @param lineIndex Index of the first physical line to read.
 * @returns The logical line, or undefined for a blank or comment-only line.
 */
export function readLogicalLine(lines: readonly string[], lineIndex: number): LogicalLine | undefined {
  const tokens: Token[] = [];
  let endLineIndex = lineIndex;
  let boundary = scanLine(lines[endLineIndex] ?? '', tokens, endLineIndex);
  if (!tokens.length && !boundary.continued) return undefined;
  while (boundary.continued && endLineIndex + 1 < lines.length) {
    endLineIndex++;
    boundary = scanLine(lines[endLineIndex] ?? '', tokens, endLineIndex);
  }
  return { tokens, endLineIndex, endCharacter: boundary.endCharacter };
}

/**
 * Find source boundaries before trimming. Only a bare final backslash continues a
 * line. An escaped space at the end of a word belongs to its source range.
 * @param line Physical source without a newline.
 * @param tokens Optional destination for decoded words.
 * @param lineIndex Zero-based physical line number.
 * @returns The end of significant text, continuation status and any comment offset.
 */
export function scanLine(line: string, tokens?: Token[], lineIndex = 0): LineBoundary {
  let i = 0;
  let endCharacter = 0;
  while (i < line.length) {
    if (/\s/.test(line[i] ?? '')) {
      i++;
      continue;
    }
    if (line[i] === '#') {
      return { endCharacter: line.trimEnd().length, continued: false, commentStart: i };
    }
    if (line[i] === '\\' && i === line.length - 1) {
      return { endCharacter: line.length, continued: true };
    }

    const start = i;
    const word = readWord(line, start);
    i = word.end;
    endCharacter = i;
    tokens?.push(makeToken(line, word.value, makeRange(lineIndex, start, lineIndex, i)));
  }
  return { endCharacter, continued: false };
}

function makeToken(line: string, value: string, range: SourceRange): Token {
  if (value.length === range.endCharacter - range.startCharacter) return { value, range };
  const sourceColumns: number[] = [];
  readWord(line, range.startCharacter, sourceColumns);
  return { value, range, sourceColumns };
}

/** Decodes one word; `columns`, when given, receives the source column of each decoded character. */
function readWord(line: string, start: number, columns?: number[]): { value: string; end: number } {
  let quote = '';
  let value = '';
  let i = start;
  while (i < line.length) {
    const ch = line[i] ?? '';
    if (!quote && (ch === '#' || /\s/.test(ch))) break;
    if (!quote && ch === '\\' && i === line.length - 1) break;

    if (ch === quote) {
      quote = '';
    } else if (!quote && (ch === '"' || ch === "'")) {
      quote = ch;
    } else if (ch === '\\' && quote !== "'") {
      const escape = readEscape(line, i);
      value += escape.value;
      columns?.push(i);
      i += escape.length;
      continue;
    } else {
      value += ch;
      columns?.push(i);
    }
    i++;
  }
  return { value, end: i };
}

// Unknown escapes such as regular expression back-references retain the slash.
function readEscape(line: string, offset: number): { value: string; length: number } {
  const next = line[offset + 1];
  if (next === 'x') {
    const hex = line.slice(offset + 2, offset + 4);
    if (/^[0-9a-f]{2}$/i.test(hex)) {
      return { value: String.fromCharCode(parseInt(hex, 16)), length: 4 };
    }
  }
  if (next === 'n') return { value: '\n', length: 2 };
  if (next === 't') return { value: '\t', length: 2 };
  if (next === 'r') return { value: '\r', length: 2 };
  if (next && ' \t\\#\'"$'.includes(next)) return { value: next, length: 2 };
  return { value: '\\', length: 1 };
}

/**
 * Build a source range.
 *
 * @param startLine Zero-based start line.
 * @param startCharacter Zero-based start character.
 * @param endLine Zero-based end line.
 * @param endCharacter Zero-based end character (exclusive).
 * @returns The source range.
 */
export function makeRange(
  startLine: number,
  startCharacter: number,
  endLine: number,
  endCharacter: number
): SourceRange {
  return { startLine, startCharacter, endLine, endCharacter };
}
