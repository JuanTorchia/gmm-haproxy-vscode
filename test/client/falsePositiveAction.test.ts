const handlers = new Map<string, (...args: unknown[]) => Promise<void>>();
const openExternal = jest.fn();
let configuredVersion = '3.0';

jest.mock('vscode', () => {
  class Kind {
    constructor(readonly value: string) {}
    contains(other: Kind): boolean {
      return other.value === this.value || other.value.startsWith(`${this.value}.`);
    }
  }
  return {
    CodeAction: class {
      constructor(readonly title: string, readonly kind: Kind) {}
    },
    CodeActionKind: { QuickFix: new Kind('quickfix'), Source: new Kind('source') },
    commands: {
      registerCommand: (name: string, handler: (...args: unknown[]) => Promise<void>) => {
        handlers.set(name, handler);
        return { dispose: () => undefined };
      },
    },
    env: { openExternal: (uri: unknown) => openExternal(uri) },
    Uri: { parse: (value: string) => value },
    workspace: { getConfiguration: () => ({ get: () => configuredVersion }) },
  };
}, { virtual: true });

import { it } from '@jest/globals';
import type { CodeAction, CodeActionContext, Diagnostic, ExtensionContext } from 'vscode';
import { appendFalsePositiveActions, registerReportFalsePositiveCommand } from '../../client/src/falsePositiveAction';
import { falsePositiveUrl, REPORT_FALSE_POSITIVE_COMMAND } from '../../client/src/falsePositiveReport';

const { CodeActionKind } = jest.requireMock('vscode') as typeof import('vscode');

const diagnostic = {
  source: 'haproxy',
  code: 'undefined-backend',
  message: "'payments-prod' is referenced by 'use_backend' but no backend or listen section named 'payments-prod' is defined.",
} as Diagnostic;
const fix = { title: "Add 'no-tls-tickets'", isPreferred: true } as CodeAction;

function append(actions: CodeAction[] | null, context: Partial<CodeActionContext> = {}): CodeAction[] {
  return appendFalsePositiveActions(actions, { diagnostics: [diagnostic], only: undefined, ...context }) as CodeAction[];
}

describe('appendFalsePositiveActions', () => {
  it('adds the report after the existing fixes and never as preferred', () => {
    const [first, report, ...rest] = append([fix]);
    expect(first).toBe(fix);
    expect(rest).toEqual([]);
    expect(report?.title).toBe('Report false positive (undefined-backend)');
    expect(report?.kind).toBe(CodeActionKind.QuickFix);
    expect(report?.isPreferred).toBeUndefined();
    expect(report?.edit).toBeUndefined();
    expect(report?.diagnostics).toEqual([diagnostic]);
  });

  it('passes only the rule ID to the command', () => {
    expect(append(null)[0]?.command?.arguments).toEqual(['undefined-backend']);
  });

  it('offers each rule once', () => {
    expect(append([], { diagnostics: [diagnostic, { ...diagnostic }] })).toHaveLength(1);
  });

  it('adds nothing without diagnostics or when another kind of action is requested', () => {
    expect(append([fix], { diagnostics: [] })).toEqual([fix]);
    expect(append([], { only: CodeActionKind.Source })).toEqual([]);
    expect(append([], { only: CodeActionKind.QuickFix })).toHaveLength(1);
  });
});

describe('report command', () => {
  const context = { extension: { packageJSON: { version: '9.8.7' } } } as unknown as ExtensionContext;

  beforeEach(() => {
    openExternal.mockClear();
    registerReportFalsePositiveCommand(context);
  });

  it('opens the issue with the extension version and the configured HAProxy version', async () => {
    configuredVersion = '3.0';
    await handlers.get(REPORT_FALSE_POSITIVE_COMMAND)?.('undefined-backend');
    expect(openExternal.mock.calls).toEqual([
      [falsePositiveUrl({ ruleId: 'undefined-backend', extensionVersion: '9.8.7', haproxyVersion: '3.0' })],
    ]);
  });

  it.each([undefined, '/etc/haproxy/haproxy.cfg', { code: 'x' }])('opens nothing for %p', async (argument) => {
    await handlers.get(REPORT_FALSE_POSITIVE_COMMAND)?.(argument);
    expect(openExternal).not.toHaveBeenCalled();
  });
});
