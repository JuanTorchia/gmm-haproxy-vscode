import { Diagnostic } from 'vscode-languageserver/node';
import { HaproxyDocument } from '../../parser/ast';
import { VersionRegistry } from '../../registry/versionRegistry';
import { duplicateProxyRule } from './duplicateProxyRule';
import { duplicateServerRule } from './duplicateServerRule';
import { NameRuleContext } from './shared';
import { undefinedAclRule } from './undefinedAclRule';

/** Branches and loops of Jinja, Go templates and ERB, as in `haproxy.cfg.j2`. `{%[src]}` is a HAProxy log format instead. */
const TEMPLATE_BLOCK = /\{%[-+]?\s|\{\{-?\s*(?:if|else|range|with|end)\b|<%/;

/** A template with branches or loops may repeat a name in two of them, or declare ACLs in one. */
function isTemplate(doc: HaproxyDocument): boolean {
  return doc.sections.some((section) => section.directives.some((directive) => TEMPLATE_BLOCK.test(directive.raw)));
}

/**
 * Runs the rules about names HAProxy refuses while loading a config. They are not lint, so no
 * setting turns them off. Templates with branches are skipped: HAProxy loads their output.
 *
 * @param doc - Parsed document.
 * @param registry - Registry used to compare versions.
 * @param version - HAProxy version being validated against.
 * @param fragment - Whether the document is part of a section, whose ACLs may be declared elsewhere.
 * @returns Duplicate names and undeclared ACLs.
 */
export function nameRules(doc: HaproxyDocument, registry: VersionRegistry, version: string, fragment: boolean): Diagnostic[] {
  if (isTemplate(doc)) return [];
  const resolved = registry.resolveVersion(version);
  const context: NameRuleContext = { isAtLeast: (other) => registry.compareVersions(resolved, other) >= 0 };
  return [
    ...duplicateProxyRule(doc, context),
    ...duplicateServerRule(doc, context),
    ...(fragment ? [] : undefinedAclRule(doc)),
  ];
}
