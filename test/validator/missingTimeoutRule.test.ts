import fs from 'fs';
import path from 'path';
import { missingTimeoutRule } from '../../server/src/validation/rules/missingTimeoutRule';
import { HaproxyParser } from '../../server/src/parser/parser';
import { Diagnostic, DiagnosticSeverity } from '../__mocks__/vscode-languageserver';
import { linesOf, parseLines } from './lintHelpers';

function lint(...lines: string[]): Diagnostic[] {
  return missingTimeoutRule(parseLines(...lines)) as Diagnostic[];
}

const FULL_DEFAULTS = ['defaults', '    timeout connect 5s', '    timeout client 30s', '    timeout server 30s'];

describe('missingTimeoutRule', () => {
  it('warns about proxies without timeouts and names what is missing', () => {
    const diags = lint(
      'global',
      '    daemon',
      'frontend fe',
      '    bind :80',
      'backend be',
      '    server s1 10.0.0.1:80',
    );
    expect(linesOf(diags)).toEqual([3, 5]);
    expect(diags[0]?.severity).toBe(DiagnosticSeverity.Warning);
    expect(diags[0]?.message).toMatch(/frontend 'fe' has no 'timeout client'/);
    expect(diags[1]?.message).toMatch(/backend 'be' has no 'timeout connect', 'timeout server'/);
  });

  it('accepts timeouts inherited from the last defaults section', () => {
    expect(lint(...FULL_DEFAULTS, 'frontend fe', '    bind :80', 'listen ln', '    server s1 10.0.0.1:80')).toEqual([]);
  });

  it('follows named defaults through from, including chains', () => {
    expect(lint(
      'defaults base', '    timeout connect 5s', '    timeout client 30s',
      'defaults web from base', '    timeout server 30s',
      'defaults empty',
      'backend be from web', '    server s1 10.0.0.1:80',
    )).toEqual([]);
  });

  it('does not inherit across defaults sections without from', () => {
    expect(linesOf(lint(...FULL_DEFAULTS, 'defaults', '    mode http', 'frontend fe', '    bind :80'))).toEqual([7]);
  });

  it('skips backends without servers, like HAProxy', () => {
    expect(lint('global', '    daemon', 'backend be', '    http-request return status 200')).toEqual([]);
  });

  it('accepts timeout tunnel instead of timeout server in TCP mode only', () => {
    const tcp = ['defaults', '    timeout connect 5s', '    timeout tunnel 1h', 'backend be', '    server s1 10.0.0.1:3306'];
    expect(lint(...tcp)).toEqual([]);
    expect(lint(...tcp, '    mode http')).toHaveLength(1);
  });

  it('skips fragments without global or defaults, unknown from targets, other modes and disabled proxies', () => {
    expect(lint('frontend fe', '    bind :80')).toEqual([]);
    expect(lint('global', '    daemon', 'frontend fe from elsewhere', '    bind :80')).toEqual([]);
    expect(lint('global', '    daemon', 'backend logs', '    mode log', '    server s1 udp@10.0.0.1:514')).toEqual([]);
    expect(lint('global', '    daemon', 'frontend fe', '    disabled')).toEqual([]);
  });

  it('reports nothing for the bundled real-world fixtures', () => {
    const dir = path.resolve(__dirname, '../fixtures');
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.cfg') && f !== 'routing-lint.cfg')) {
      const doc = new HaproxyParser().parse(fs.readFileSync(path.join(dir, file), 'utf8'), file);
      expect({ file, diags: missingTimeoutRule(doc) }).toEqual({ file, diags: [] });
    }
  });
});
