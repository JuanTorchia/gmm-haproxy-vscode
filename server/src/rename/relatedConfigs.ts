import { pathToFileURL } from 'url';
import { HaproxyDocument } from '../parser/ast';
import { makeRange } from '../parser/tokenizer';
import { FileLookup } from '../validation/rules/shared';
import { MAX_SPOE_CONFIG_BYTES, spoeConfigReference } from '../validation/configSymbols';

const USE_BACKEND = /^(\s*)(use-backend)(\s+)([^\s#]{1,256})/;

/**
 * Reads the SPOE agent configs a set of configs loads through `filter spoe … config <file>`.
 * Their `use-backend` lines name a backend of the HAProxy config, so a rename must follow them.
 *
 * @param documents - HAProxy configs.
 * @param lookupFor - File lookup of a document, confined to the workspace.
 * @returns One document per SPOE file, holding only its `use-backend` lines as `use_backend`.
 */
export function spoeDocuments(
  documents: readonly HaproxyDocument[],
  lookupFor: (uri: string) => FileLookup | undefined
): HaproxyDocument[] {
  const byUri = new Map<string, HaproxyDocument>();
  for (const doc of documents) {
    for (const directive of doc.sections.flatMap((s) => s.directives)) {
      const reference = spoeConfigReference(directive);
      const read = reference ? lookupFor(doc.uri)?.readReferenced?.(reference, MAX_SPOE_CONFIG_BYTES) : undefined;
      if (!read) continue;
      const uri = pathToFileURL(read.path).href;
      if (!byUri.has(uri)) byUri.set(uri, parseSpoe(uri, read.contents.toString('utf8')));
    }
  }
  return [...byUri.values()];
}

function parseSpoe(uri: string, text: string): HaproxyDocument {
  const directives = text.split(/\r?\n/).flatMap((raw, line) => {
    const [, indent = '', keyword = '', gap = '', name = ''] = USE_BACKEND.exec(raw) ?? [];
    if (!name) return [];
    const at = indent.length + keyword.length + gap.length;
    return [{
      keyword: { value: 'use_backend', range: makeRange(line, indent.length, line, indent.length + keyword.length) },
      args: [{ value: name, range: makeRange(line, at, line, at + name.length) }],
      range: makeRange(line, 0, line, raw.length),
      raw,
    }];
  });
  return {
    uri,
    parseErrors: [],
    sections: [{ type: 'unknown', name: '', headerRange: makeRange(0, 0, 0, 0), headerArgs: [], directives, mode: undefined }],
  };
}
