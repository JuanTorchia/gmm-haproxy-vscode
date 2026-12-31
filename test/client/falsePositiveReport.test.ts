import { it } from '@jest/globals';
import * as fs from 'fs';
import * as path from 'path';
import * as manifest from '../../package.json';
import {
  FALSE_POSITIVE_TEMPLATE,
  falsePositiveUrl,
  groupByRule,
  isRuleId,
  REPORT_FALSE_POSITIVE_COMMAND,
} from '../../client/src/falsePositiveReport';
import { RULE_IDS } from '../../server/src/validation/ruleIds';

const REPORT = { ruleId: 'undefined-backend', extensionVersion: '0.16.0', haproxyVersion: '3.2' };

describe('falsePositiveUrl', () => {
  it('sends the rule and the two versions, and nothing else', () => {
    const url = new URL(falsePositiveUrl(REPORT));
    expect(`${url.origin}${url.pathname}`).toBe(`${manifest.bugs.url}/new`);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      template: FALSE_POSITIVE_TEMPLATE,
      title: 'False positive: undefined-backend',
      rule: 'undefined-backend',
      'extension-version': '0.16.0',
      'haproxy-version': '3.2',
    });
  });

  it.each(['/etc/haproxy/prod.cfg', 'lb1.example.com', '3.2 on lb1', '10.0.0.1', ''])(
    'does not send %p, which haproxy.version accepts as text', (haproxyVersion) => {
      const url = new URL(falsePositiveUrl({ ...REPORT, haproxyVersion }));
      expect(url.searchParams.get('haproxy-version')).toBe('unknown');
    });

  it('fills fields the issue form has', () => {
    const form = fs.readFileSync(path.join(__dirname, '../../.github/ISSUE_TEMPLATE', FALSE_POSITIVE_TEMPLATE), 'utf8');
    const ids = [...form.matchAll(/^ {4}id: (\S+)$/gm)].map((match) => match[1]);
    const fields = [...new URL(falsePositiveUrl(REPORT)).searchParams.keys()].filter((k) => k !== 'template' && k !== 'title');
    expect(ids).toEqual(expect.arrayContaining(fields));
  });
});

describe('groupByRule', () => {
  it('groups by rule and keeps the order', () => {
    const first = { source: 'haproxy', code: 'unknown-directive' };
    const other = { source: 'haproxy-kubernetes-ingress', code: 'snippet-wrong-section' };
    const second = { source: 'haproxy', code: 'unknown-directive' };
    expect([...groupByRule([first, other, second])]).toEqual([
      ['unknown-directive', [first, second]],
      ['snippet-wrong-section', [other]],
    ]);
  });

  it('skips diagnostics of other extensions and those without a rule ID', () => {
    expect(groupByRule([
      { source: 'yaml', code: 'unknown-directive' },
      { code: 'unknown-directive' },
      { source: 'haproxy' },
      { source: 'haproxy', code: 12 },
      { source: 'haproxy', code: 'certs/site.pem' },
    ]).size).toBe(0);
  });
});

describe('isRuleId', () => {
  it('accepts every rule of the server', () => {
    expect(RULE_IDS.filter((id) => !isRuleId(id))).toEqual([]);
  });

  it.each(['/etc/haproxy.cfg', 'lb1.example.com', 'two words', 'a&title=x', '', undefined, 4])('rejects %p', (value) => {
    expect(isRuleId(value)).toBe(false);
  });
});

it('keeps the command out of the palette, where it would have no rule', () => {
  expect(manifest.contributes.commands.some((c) => c.command === REPORT_FALSE_POSITIVE_COMMAND)).toBe(true);
  expect(manifest.contributes.menus.commandPalette).toContainEqual({ command: REPORT_FALSE_POSITIVE_COMMAND, when: 'false' });
});
