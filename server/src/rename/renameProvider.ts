import { Position, Range, TextEdit, WorkspaceEdit } from 'vscode-languageserver/node';
import { HaproxyDocument, SourceRange } from '../parser/ast';
import { Definition, LocatedMention, SymbolTable } from '../shared/symbolResolver';

/** A rename that would break the config; the message tells the user why. */
export class RenameError extends Error {}

/** Characters HAProxy accepts in section, ACL and server names. */
const VALID_NAME = /^[A-Za-z0-9_.:-]{1,256}$/;
const MAX_CACHE_NAME = 32;
const PROXY_TYPES: ReadonlySet<string> = new Set(['frontend', 'backend', 'listen']);

/** Loads the other configs that may refer to the symbol; called only when they are needed. */
export type RelatedConfigs = () => readonly HaproxyDocument[];

/**
 * Renames backends, frontends, named defaults, ACLs, servers, caches, userlists, resolvers and
 * peers together with everything that refers to them, across the files HAProxy loads together.
 *
 * A rename that cannot produce a working config is refused with a {@link RenameError} instead of
 * being applied halfway: undefined or ambiguous names, names already taken, invalid characters.
 */
export class RenameProvider {
  /**
   * Called before the rename box opens.
   *
   * @param doc - Document holding the cursor.
   * @param position - Cursor position.
   * @param related - Other configs of the workspace.
   * @returns The range and text of the name under the cursor, or `null` when it cannot be renamed.
   */
  prepareRename(
    doc: HaproxyDocument,
    position: Position,
    related: RelatedConfigs = () => []
  ): { range: Range; placeholder: string } | null {
    let table = new SymbolTable([doc]);
    let mention = table.mentionAt(doc.uri, position);
    if (mention && table.bind(mention).definitions.length === 0) {
      table = new SymbolTable([doc, ...related()]);
      mention = table.mentionAt(doc.uri, position);
    }
    if (!mention || table.bind(mention).definitions.length === 0) return null;
    const placeholder = mention.name.slice(0, table.bind(mention).length);
    return { range: toRange(table.occurrence(mention).range), placeholder };
  }

  /**
   * @param doc - Document holding the cursor.
   * @param position - Cursor position.
   * @param newName - Name typed by the user.
   * @param related - Other configs of the workspace.
   * @returns The edit replacing every occurrence, or `null` when the cursor is not on a defined name.
   * @throws {RenameError} When the result would not be a working config.
   */
  provideRename(
    doc: HaproxyDocument,
    position: Position,
    newName: string,
    related: RelatedConfigs = () => []
  ): WorkspaceEdit | null {
    const table = new SymbolTable([doc, ...related()]);
    const mention = table.mentionAt(doc.uri, position);
    const definition = mention && singleDefinition(table, mention);
    if (!mention || !definition) return null;
    if (newName === definition.mention.name) return { changes: {} };
    checkName(definition, newName);
    checkConflicts(table, definition, newName);
    return { changes: collectEdits(table, mention, newName) };
  }
}

function collectEdits(table: SymbolTable, mention: LocatedMention, newName: string): Record<string, TextEdit[]> {
  const changes: Record<string, TextEdit[]> = {};
  for (const related of table.related(mention)) {
    singleDefinition(table, related);
    const { uri, range, replaceable } = table.occurrence(related);
    if (!replaceable) {
      throw new RenameError(`Cannot rename '${mention.name}': quotes or escapes split the name at ${place(uri, range)}. Write it without them first.`);
    }
    (changes[uri] ??= []).push({ range: toRange(range), newText: newName });
  }
  return changes;
}

function singleDefinition(table: SymbolTable, mention: LocatedMention): Definition | undefined {
  const { definitions } = table.bind(mention);
  if (definitions.length > 1) {
    const places = definitions.map((d) => place(d.uri, d.mention.token.range)).join(' and ');
    throw new RenameError(`Cannot rename '${mention.name}': ${place(mention.uri, mention.token.range)} may refer to ${places}.`);
  }
  return definitions[0];
}

function checkName({ mention }: Definition, newName: string): void {
  if (!VALID_NAME.test(newName) || (mention.role === 'acl' && newName === 'or')) {
    throw new RenameError(`'${newName}' is not a valid HAProxy name. Use letters, digits, '-', '_', '.' and ':'.`);
  }
  if (mention.role === 'cache' && newName.length > MAX_CACHE_NAME) {
    throw new RenameError(`HAProxy limits cache names to ${MAX_CACHE_NAME} characters.`);
  }
}

function checkConflicts(table: SymbolTable, definition: Definition, newName: string): void {
  const { role, section } = definition.mention;
  if (role === 'acl' || role === 'server') {
    if (!table.isScopedNameTaken(definition, newName)) return;
    throw new RenameError(`The ${role} name '${newName}' is already used in this section. Choose another name.`);
  }
  // Configs that share nothing with this one are other deployments, free to use the same name.
  const files = table.linkedFiles(definition.uri);
  const taken = table.sectionsNamed(newName).find(({ uri, mention }) => files.has(uri) &&
    (mention.section.type === section.type || (PROXY_TYPES.has(section.type) && PROXY_TYPES.has(mention.section.type))));
  if (taken) {
    throw new RenameError(`A ${taken.mention.section.type} named '${newName}' already exists at ${place(taken.uri, taken.mention.token.range)}. Choose another name.`);
  }
}

/** File, with its directory to tell `prod/be.cfg` from `staging/be.cfg`, and line. */
function place(uri: string, range: SourceRange): string {
  return `${decodeURIComponent(uri.split('/').slice(-2).join('/'))}:${range.startLine + 1}`;
}

function toRange(r: SourceRange): Range {
  return {
    start: { line: r.startLine, character: r.startCharacter },
    end: { line: r.endLine, character: r.endCharacter },
  };
}
