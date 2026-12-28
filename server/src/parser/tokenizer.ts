import { SourceRange, Token } from './ast';

/**
 * What a backslash left at the end of a line does. HAProxy never joins lines:
 * `refused` when it stands alone or leaves a quote open, `literal` when it
 * becomes the last character of a word.
 */
export type TrailingBackslash = 'refused' | 'literal';

interface LineScan {
  /** End of the significant text (exclusive). */
  readonly endCharacter: number;
  readonly commentStart?: number;
  readonly trailingBackslash?: TrailingBackslash;
}

/**
 * Splits a physical line into words. An escaped space at the end of a word
 * belongs to its source range. A lone backslash at the end of the line is
 * reported but is not a word, so rules do not take it for an argument.
 * @param line Physical source without a newline.
 * @param tokens Optional destination for decoded words.
 * @param lineIndex Zero-based physical line number.
 * @returns The end of significant text, any comment offset and any trailing backslash.
 */
export function scanLine(line: string, tokens?: Token[], lineIndex = 0): LineScan {
  let i = 0;
  let endCharacter = 0;
  while (i < line.length) {
    if (/\s/.test(line[i] ?? '')) {
      i++;
      continue;
    }
    if (line[i] === '#') return { endCharacter: line.trimEnd().length, commentStart: i };
    if (line[i] === '\\' && i === line.length - 1) {
      return { endCharacter: line.length, trailingBackslash: 'refused' };
    }

    const start = i;
    const word = readWord(line, start);
    i = word.end;
    endCharacter = i;
    tokens?.push(makeToken(line, word.value, makeRange(lineIndex, start, lineIndex, i)));
    if (word.trailingBackslash) return { endCharacter, trailingBackslash: word.trailingBackslash };
  }
  return { endCharacter };
}

function makeToken(line: string, value: string, range: SourceRange): Token {
  if (value.length === range.endCharacter - range.startCharacter) return { value, range };
  const sourceColumns: number[] = [];
  readWord(line, range.startCharacter, sourceColumns);
  return { value, range, sourceColumns };
}

interface Word {
  readonly value: string;
  readonly end: number;
  readonly trailingBackslash?: TrailingBackslash;
}

/** Decodes one word; `columns`, when given, receives the source column of each decoded character. */
function readWord(line: string, start: number, columns?: number[]): Word {
  let quote = '';
  let value = '';
  let trailingBackslash: TrailingBackslash | undefined;
  let i = start;
  while (i < line.length) {
    const ch = line[i] ?? '';
    if (!quote && (ch === '#' || /\s/.test(ch))) break;
    if (ch === '\\' && i === line.length - 1) trailingBackslash = quote ? 'refused' : 'literal';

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
  return { value, end: i, trailingBackslash };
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
