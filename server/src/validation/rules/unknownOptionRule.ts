import { Diagnostic } from 'vscode-languageserver/node';
import { BIND_OPTIONS, LineOption, SERVER_OPTIONS } from '../../data/line-options';
import { HaproxyDirective, HaproxyDocument, HaproxySection, SectionType, Token } from '../../parser/ast';
import { VersionRegistry } from '../../registry/versionRegistry';
import { editDistance } from '../../shared/editDistance';
import { VersionContext, isTemplate, keywordOf, removedMessage, ruleError, versionContext } from './shared';

type OptionTable = ReadonlyMap<string, LineOption>;

interface OptionLine {
  readonly options: OptionTable;
  /** Sections where HAProxy reads the options of the line; elsewhere it refuses or ignores the whole line. */
  readonly sections: ReadonlySet<SectionType>;
  /** Number of arguments before the first option. */
  readonly leading: number;
}

const byName = (options: readonly LineOption[]): OptionTable => new Map(options.map((option) => [option.name, option]));
const BIND = byName(BIND_OPTIONS);
const SERVER = byName(SERVER_OPTIONS);

const LINES: ReadonlyMap<string, OptionLine> = new Map<string, OptionLine>([
  ['bind', { options: BIND, sections: new Set<SectionType>(['frontend', 'listen', 'peers', 'log-forward']), leading: 1 }],
  ['server', { options: SERVER, sections: new Set<SectionType>(['backend', 'listen', 'peers', 'ring']), leading: 2 }],
  ['server-template', { options: SERVER, sections: new Set<SectionType>(['backend', 'listen']), leading: 3 }],
  ['default-server', { options: SERVER, sections: new Set<SectionType>(['defaults', 'backend', 'listen', 'peers']), leading: 0 }],
]);

/** `default-server name <name>` is accepted from this version on, except in `peers`. */
const NAMED_DEFAULT_SERVER_SINCE = '3.5';
/** What may follow the address of `source`, each with one value. */
const SOURCE_OPTIONS: ReadonlySet<string> = new Set(['usesrc', 'interface']);

/** Upper bound on a word we are willing to compare with every option: config content is untrusted input. */
const MAX_WORD_LENGTH = 64;
/** A literal word. Anything else is an expansion or something to fill in. */
const PLAIN_WORD = /^\w[\w.:,;()/+=-]*$/;
/** `SERVER_OPTIONS`: text to replace before HAProxy reads the file. */
const UPPER_CASE_WORD = /^[A-Z][A-Z0-9_]*$/;
/** Placeholders of Jinja, ERB, Ansible and similar tools, whose words are not HAProxy arguments. */
const PLACEHOLDER = /\{\{|\{%|<%|<\w|@@|%\(|\[%|\$\(|(?:^|\W)__\w/;
const VARIABLE = /\$(?:\w+|\{[^{}]*\})/g;

/**
 * Whether the options after this argument cannot be told. Variables may expand to several words, or to
 * nothing when they are the whole argument, and HAProxy up to 3.2 ignores the line from an empty argument on.
 */
function hidesRest({ value }: Token): boolean {
  return value.includes('[*]') || value.replace(VARIABLE, '') === '' || PLACEHOLDER.test(value);
}

/** The option a word names. HAProxy reads the word up to a parenthesis, as in `set-proxy-v2-tlv-fmt(0x20)`. */
function optionOf(word: string, options: OptionTable): LineOption | undefined {
  return options.get(word.replace(/\(.*$/, ''));
}

/** Index of the first option of the line in `args`. */
function firstOption({ keyword, args }: HaproxyDirective, section: SectionType, { options, leading }: OptionLine, context: VersionContext): number {
  const name = keyword.value.toLowerCase();
  if (name === 'default-server') {
    const named = args[0]?.value === 'name' && section !== 'peers' && context.isAtLeast(NAMED_DEFAULT_SERVER_SINCE);
    return named ? 2 : leading;
  }
  // The local peer has no address when a `bind` line sets it: `server local ssl crt peer.pem`.
  const withoutAddress = name === 'server' && section === 'peers' && args[1] !== undefined && optionOf(args[1].value, options);
  return withoutAddress ? 1 : leading;
}

function isAccepted(option: LineOption, context: VersionContext): boolean {
  return context.isAtLeast(option.since) && !(option.removed && context.isAtLeast(option.removed));
}

/** The first argument HAProxy does not accept as an option; undefined when there is none or it cannot be told. */
function refusedWord(args: readonly Token[], start: number, options: OptionTable, context: VersionContext): Token | undefined {
  if (args.slice(0, start).some(hidesRest)) return undefined;
  let index = start;
  while (index < args.length) {
    const word = args[index];
    if (hidesRest(word)) return undefined;
    const option = optionOf(word.value, options);
    if (!option || !isAccepted(option, context)) return word;
    const end = index + 1 + option.values;
    if (args.slice(index + 1, end).some(hidesRest)) return undefined;
    index = end;
    while (option.name === 'source' && SOURCE_OPTIONS.has(args[index]?.value ?? '')) {
      if (args[index + 1] && hidesRest(args[index + 1])) return undefined;
      index += 2;
    }
  }
  return undefined;
}

/** The accepted option closest to a misspelled one, if any is close enough. */
function similarOption(word: string, options: OptionTable, context: VersionContext): string | undefined {
  const lower = word.toLowerCase();
  let best: string | undefined;
  let bestDistance = lower.length > 4 ? 3 : 2;
  for (const option of options.values()) {
    if (!isAccepted(option, context)) continue;
    const distance = editDistance(lower, option.name);
    if (distance < bestDistance) [best, bestDistance] = [option.name, distance];
  }
  return best;
}

function message(word: string, keyword: string, options: OptionTable, context: VersionContext, version: string): string {
  const option = optionOf(word, options);
  if (option?.removed && context.isAtLeast(option.removed)) {
    return removedMessage({ name: `${keyword} … ${option.name}`, removedInVersion: option.removed, migration: option.migration }, version);
  }
  if (option) return `'${option.name}' on a '${keyword}' line needs HAProxy ${option.since} or later. HAProxy ${version} does not load it.`;
  const similar = similarOption(word, options, context);
  return `Unknown option '${word}' on a '${keyword}' line. ${similar ? `Did you mean '${similar}'?` : 'Correct it or remove it: HAProxy does not load the config.'}`;
}

function lineProblem(section: HaproxySection, directive: HaproxyDirective, context: VersionContext, version: string): Diagnostic[] {
  const keyword = keywordOf(directive);
  const line = LINES.get(keyword);
  if (!line?.sections.has(section.type) || directive.conditional) return [];
  const start = firstOption(directive, section.type, line, context);
  const word = refusedWord(directive.args, start, line.options, context);
  if (!word || word.value.length > MAX_WORD_LENGTH || !PLAIN_WORD.test(word.value)) return [];
  if (UPPER_CASE_WORD.test(word.value) && !line.options.has(word.value.toLowerCase())) return [];
  return [ruleError(word.range, message(word.value, keyword, line.options, context, version))];
}

/**
 * Reports the first word on a `bind`, `server`, `server-template` or `default-server` line that the
 * selected version does not accept as an option: a typo, or an option it no longer or not yet has.
 * No setting turns it off, because HAProxy does not load these configs. Lines inside `.if` blocks,
 * templates, placeholders, and words after an argument that may expand to nothing are skipped.
 *
 * @param doc - Parsed document.
 * @param registry - Registry used to compare versions.
 * @param version - HAProxy version being validated against.
 * @returns At most one error per line, as HAProxy stops reading it there.
 */
export function unknownOptionRule(doc: HaproxyDocument, registry: VersionRegistry, version: string): Diagnostic[] {
  if (isTemplate(doc)) return [];
  const context = versionContext(registry, version);
  const resolved = registry.resolveVersion(version);
  return doc.sections.flatMap((section) =>
    section.directives.flatMap((directive) => lineProblem(section, directive, context, resolved)));
}
