import { Diagnostic } from 'vscode-languageserver/node';
import { HaproxyDirective, HaproxyDocument, HaproxySection, SectionType, Token } from '../../parser/ast';
import { isPlainName, keywordOf, ruleError } from './shared';

/** ACLs HAProxy declares itself (`default_acl_list` in `src/acl.c`). Names are case-sensitive. */
const PREDEFINED_ACLS: ReadonlySet<string> = new Set([
  'TRUE', 'FALSE', 'LOCALHOST', 'HTTP', 'HTTP_1.0', 'HTTP_1.1', 'HTTP_2.0', 'HTTP_3.0',
  'METH_CONNECT', 'METH_DELETE', 'METH_GET', 'METH_HEAD', 'METH_OPTIONS', 'METH_POST', 'METH_PUT', 'METH_TRACE',
  'HTTP_URL_ABS', 'HTTP_URL_SLASH', 'HTTP_URL_STAR', 'HTTP_CONTENT', 'RDP_COOKIE', 'REQ_CONTENT', 'WAIT_END',
]);

/** Sections with their own ACLs. ACLs of a `defaults` section are not visible in the proxies that inherit it. */
const ACL_SECTIONS: ReadonlySet<SectionType> = new Set<SectionType>(['defaults', 'frontend', 'backend', 'listen', 'fcgi-app']);

/** Directives that take an `if`/`unless` condition, with how many arguments always come before it. */
const CONDITIONAL_DIRECTIVES: ReadonlyMap<string, number> = new Map([
  ['use_backend', 1], ['use-server', 1], ['redirect', 2],
  ['http-request', 1], ['http-response', 1], ['http-after-response', 1],
  ['tcp-request', 1], ['tcp-response', 1], ['quic-initial', 1],
  ['stick', 2], ['monitor', 1], ['stats', 1],
  ['force-persist', 0], ['ignore-persist', 0], ['force-be-switch', 0],
  ['set-param', 2], ['pass-header', 1],
]);
/** Actions that take free text, where `if` may be a value: `set-header if x`. */
const ACTION_ARGUMENTS: ReadonlyMap<string, number> = new Map([
  ['set-header', 2], ['add-header', 2], ['early-hint', 2], ['replace-header', 3], ['replace-value', 3], ['set-map', 2],
]);
/** Words followed by free text inside `return`, `deny` or a `track-sc` rule, with how many arguments they take. */
const VALUE_WORDS: ReadonlyMap<string, number> = new Map([
  ['hdr', 2], ['string', 1], ['lf-string', 1], ['file', 1], ['lf-file', 1], ['content-type', 1], ['table', 1],
]);
/** Not an operator in HAProxy, but often written as one. */
const AND_OPERATOR = '&&';
const HTTP_RULES: ReadonlySet<string> = new Set(['http-request', 'http-response', 'http-after-response']);

/** The words after `if`/`unless`, or none when the directive has no condition. */
function conditionWords(directive: HaproxyDirective): readonly Token[] {
  const keyword = keywordOf(directive);
  const before = CONDITIONAL_DIRECTIVES.get(keyword);
  if (before === undefined) return [];
  const { args } = directive;
  const action = args[0]?.value.replace(/\(.*$/, '') ?? '';
  let i = before + (HTTP_RULES.has(keyword) ? ACTION_ARGUMENTS.get(action) ?? 0 : 0);
  while (i < args.length) {
    const word = args[i]?.value ?? '';
    if (word === 'if' || word === 'unless') return args.slice(i + 1);
    i += 1 + (VALUE_WORDS.get(word) ?? 0);
  }
  return [];
}

/**
 * ACL names in a condition: `!a b || { path /x } c` → a, b, c. Stops at a word HAProxy
 * cannot take for a name (`{path`, a template placeholder), since the rest cannot be trusted.
 */
function referencedAcls(directive: HaproxyDirective): Token[] {
  const words = conditionWords(directive);
  const names: Token[] = [];
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const name = word.value.replace(/^!+/, '');
    if (name === '{') {
      const close = words.findIndex((w, j) => j > i && w.value === '}');
      if (close === -1) break;
      i = close;
    } else if (name !== '' && name !== '||' && name.toLowerCase() !== 'or') {
      if (!isPlainName(name) && name !== AND_OPERATOR) break;
      const { range } = word;
      const skipped = range.endCharacter - range.startCharacter === word.value.length ? word.value.length - name.length : 0;
      names.push({ value: name, range: { ...range, startCharacter: range.startCharacter + skipped } });
    }
  }
  return names;
}

function explain(name: string, declarations: readonly Token[]): string {
  if (name.toLowerCase() === 'and' || name === AND_OPERATOR) {
    return `'${name}' is not an operator in HAProxy conditions, so it is read as an ACL that is not declared. ` +
      'Remove it: conditions written one after another must all match.';
  }
  const later = declarations.find((d) => d.value === name);
  if (later) {
    return `ACL '${name}' is used before its declaration on line ${later.range.startLine + 1}, so HAProxy does not load ` +
      'the config. Move the \'acl\' line above this one.';
  }
  const similar = [...declarations.map((d) => d.value), ...PREDEFINED_ACLS].find((d) => d.toLowerCase() === name.toLowerCase());
  const fix = similar ? `ACL names are case-sensitive: did you mean '${similar}'?` : `Add 'acl ${name} <criterion>' above this line.`;
  return `ACL '${name}' is not declared in this section, so HAProxy does not load the config. ${fix}`;
}

function checkSection(section: HaproxySection): Diagnostic[] {
  const declarations = section.directives.flatMap((d) => (keywordOf(d) === 'acl' && d.args[0] ? [d.args[0]] : []));
  // An ACL named by a variable or a template may be any of the names used below.
  if (declarations.some((d) => !isPlainName(d.value))) return [];
  const out: Diagnostic[] = [];
  const declared = new Set(PREDEFINED_ACLS);
  for (const directive of section.directives) {
    if (keywordOf(directive) === 'acl') {
      if (directive.args[0]) declared.add(directive.args[0].value);
    } else if (!directive.conditional) {
      for (const { value, range } of referencedAcls(directive)) {
        if (!declared.has(value)) out.push(ruleError('undefined-acl', range, explain(value, declarations)));
      }
    }
  }
  return out;
}

/**
 * Reports conditions that use an ACL HAProxy does not know at that point: not declared in the
 * section, declared further down, or written with different case. Lines inside `.if` blocks are
 * not checked, and ACLs declared in one count as declared.
 *
 * @param doc - Parsed document.
 * @returns An error per unknown name, because HAProxy does not load the config.
 */
export function undefinedAclRule(doc: HaproxyDocument): Diagnostic[] {
  return doc.sections.filter((section) => ACL_SECTIONS.has(section.type)).flatMap(checkSection);
}
