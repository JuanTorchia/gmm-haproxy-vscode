import { Diagnostic } from 'vscode-languageserver/node';
import { HaproxyDirective } from '../../parser/ast';
import { RuleContext, removedMessage, ruleError } from './shared';

/**
 * Reports a directive used in a section type that does not accept it.
 *
 * @param directive - The directive node to inspect.
 * @param context - Resolved directive metadata.
 * @returns A single error listing the valid sections, or saying the keyword was removed from this
 *   section; empty when the section is valid.
 */
export function wrongSectionRule(directive: HaproxyDirective, context: RuleContext): Diagnostic[] {
  const { definition, sectionType } = context;
  if (definition.sections.includes(sectionType)) return [];

  const removed = context.registry.getRemovedDirective(definition.name, context.version, sectionType);
  if (removed) return [ruleError(directive.keyword.range, removedMessage(removed, context.version))];

  return [
    ruleError(
      directive.keyword.range,
      `'${definition.name}' is not valid in a '${sectionType}' section. Valid sections: ${definition.sections.join(', ')}.`
    ),
  ];
}
