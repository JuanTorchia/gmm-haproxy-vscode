import { Diagnostic } from 'vscode-languageserver/node';
import {
  ACCEPTED_WITHOUT_CAPABILITY,
  FLAG_OPTIONS,
  FLAG_OPTIONS_REFUSED_SINCE,
  REFUSED_WITHOUT_CAPABILITY,
} from '../../data/proxy-capability';
import { HaproxyDirective, SectionType } from '../../parser/ast';
import { RuleContext, removedMessage, ruleError, ruleWarning } from './shared';

const PROXY_TYPES: ReadonlySet<SectionType> = new Set<SectionType>(['defaults', 'frontend', 'listen', 'backend']);

/**
 * Reports a directive used in a section type that does not accept it.
 *
 * @param directive - The directive node to inspect.
 * @param context - Resolved directive metadata.
 * @returns A warning when HAProxy ignores the directive and loads the config, an error when it
 *   refuses it or removed the keyword from this section; empty when the section is valid.
 */
export function wrongSectionRule(directive: HaproxyDirective, context: RuleContext): Diagnostic[] {
  const { definition, sectionType } = context;
  if (definition.sections.includes(sectionType)) return [];

  const removed = context.registry.getRemovedDirective(definition.name, context.version, sectionType);
  if (removed) return [ruleError('removed-directive', directive.keyword.range, removedMessage(removed, context.version))];

  if (isIgnoredForCapability(context)) {
    if (ACCEPTED_WITHOUT_CAPABILITY.has(definition.name)) return [];
    return [
      ruleWarning(
        'ignored-directive',
        directive.keyword.range,
        `'${definition.name}' is ignored because a '${sectionType}' section has no ${otherProxyType(context)} capability. ` +
          `Remove it or move it to one of: ${definition.sections.filter((s) => PROXY_TYPES.has(s)).join(', ')}.`
      ),
    ];
  }
  return [
    ruleError(
      'wrong-section',
      directive.keyword.range,
      `'${definition.name}' is not valid in a '${sectionType}' section. Valid sections: ${definition.sections.join(', ')}.`
    ),
  ];
}

/**
 * @param context - Resolved directive metadata.
 * @returns Whether HAProxy loads the config but the directive has no effect, because it applies
 *   to frontends and is written in a backend, or the reverse.
 */
export function isIgnoredForCapability(context: RuleContext): boolean {
  const { definition, sectionType, registry, version } = context;
  const other = otherProxyType(context);
  if (!other || definition.sections.includes(sectionType) || !definition.sections.includes(other)) return false;
  if (REFUSED_WITHOUT_CAPABILITY.has(definition.name)) return false;
  if (context.inverted && !definition.invertible && !FLAG_OPTIONS.has(definition.name)) return false;
  return !FLAG_OPTIONS.has(definition.name) || registry.compareVersions(version, FLAG_OPTIONS_REFUSED_SINCE) < 0;
}

function otherProxyType({ sectionType }: RuleContext): 'frontend' | 'backend' | undefined {
  if (sectionType === 'backend') return 'frontend';
  return sectionType === 'frontend' ? 'backend' : undefined;
}
