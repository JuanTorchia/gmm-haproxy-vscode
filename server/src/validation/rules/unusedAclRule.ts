import { Diagnostic, DiagnosticTag } from 'vscode-languageserver/node';
import { HaproxyDocument, HaproxySection, SourceRange } from '../../parser/ast';
import { PROXY_SECTIONS, conditionIndex, keywordOf, ruleInfo } from './shared';

/** ACL names: letters, digits, '-', '_', '.' and ':' (HAProxy manual, section 7.1). */
const ACL_NAME = /^[\w][\w\-.:]{0,255}$/;
/** The `acl(<name>[,<name>]*)` sample fetch evaluates named ACLs outside a condition. */
const ACL_FETCH = /(?:^|[^\w-])acl\(([^)]{1,1024})\)/g;

function collectUsedNames(section: HaproxySection): Set<string> {
  const used = new Set<string>();
  for (const dir of section.directives) {
    for (const arg of dir.args) {
      for (const match of arg.value.matchAll(ACL_FETCH)) {
        for (const name of (match[1] ?? '').split(',')) used.add(name.trim().toLowerCase());
      }
    }
    const ifIdx = conditionIndex(dir);
    if (ifIdx === -1) continue;
    for (const a of dir.args.slice(ifIdx + 1)) {
      const name = a.value.startsWith('!') ? a.value.slice(1) : a.value;
      if (ACL_NAME.test(name)) used.add(name.toLowerCase());
    }
  }
  return used;
}

function collectDefinitions(section: HaproxySection): Map<string, SourceRange> {
  const defined = new Map<string, SourceRange>();
  for (const dir of section.directives) {
    const name = dir.args[0];
    if (keywordOf(dir) === 'acl' && name && !defined.has(name.value.toLowerCase())) {
      defined.set(name.value.toLowerCase(), name.range);
    }
  }
  return defined;
}

/**
 * Reports ACLs that are defined in a proxy section but never referenced there.
 * Named ACLs are local to their section, so usage is checked per section.
 *
 * @param doc - Parsed document.
 * @returns An information diagnostic, tagged unnecessary, per unused ACL.
 */
export function unusedAclRule(doc: HaproxyDocument): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const section of doc.sections) {
    if (!PROXY_SECTIONS.has(section.type)) continue;
    const used = collectUsedNames(section);
    for (const [name, range] of collectDefinitions(section)) {
      if (used.has(name)) continue;
      const diagnostic = ruleInfo('unused-acl', range,
        `ACL '${name}' is defined but never used in an if/unless condition in this section. ` +
        'Reference it in a rule or remove it.');
      diagnostic.tags = [DiagnosticTag.Unnecessary];
      out.push(diagnostic);
    }
  }
  return out;
}
