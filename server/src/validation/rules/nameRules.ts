import { Diagnostic } from 'vscode-languageserver/node';
import { HaproxyDocument } from '../../parser/ast';
import { VersionRegistry } from '../../registry/versionRegistry';
import { duplicateProxyRule } from './duplicateProxyRule';
import { duplicateServerRule } from './duplicateServerRule';
import { isTemplate, versionContext } from './shared';
import { undefinedAclRule } from './undefinedAclRule';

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
  const context = versionContext(registry, version);
  return [
    ...duplicateProxyRule(doc, context),
    ...duplicateServerRule(doc, context),
    ...(fragment ? [] : undefinedAclRule(doc)),
  ];
}
