/** One certificate line of a `crt-list` file. */
export interface CrtListEntry {
  /** Certificate path as written in the list. */
  readonly path: string;
  /** 1-based line in the list file. */
  readonly line: number;
  /** SNI filters (`www.example.com`, `*.example.com`, `!secure.example.com`). */
  readonly sniFilters: readonly string[];
}

const MAX_ENTRIES = 50;
const MAX_LINE_LENGTH = 4096;

function filtersAfterOptions(tokens: readonly string[]): string[] {
  let i = 1;
  if (tokens[i]?.startsWith('[')) {
    while (i < tokens.length && !(tokens[i] ?? '').endsWith(']')) i++;
    i++;
  }
  return tokens.slice(i);
}

/**
 * Parses a HAProxy `crt-list` file: `<crtfile> [[ssl options]] [[!]sni filter ...]`
 * per line, `#` comments and blank lines ignored.
 *
 * @param text - File contents.
 * @returns Up to 50 entries.
 */
export function parseCrtList(text: string): CrtListEntry[] {
  const entries: CrtListEntry[] = [];
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length && entries.length < MAX_ENTRIES; index++) {
    const line = (lines[index] ?? '').trim();
    if (line === '' || line.startsWith('#') || line.length > MAX_LINE_LENGTH) continue;
    const tokens = line.split(/\s+/);
    const path = tokens[0];
    if (path) entries.push({ path, line: index + 1, sniFilters: filtersAfterOptions(tokens) });
  }
  return entries;
}

/**
 * @param filters - SNI filters of an entry.
 * @returns The names the certificate must cover: positive, literal or `*.domain` filters.
 */
export function requiredNames(filters: readonly string[]): string[] {
  return filters.filter((f) => f !== '*' && !f.startsWith('!') && !f.includes('$') && f.includes('.'));
}
