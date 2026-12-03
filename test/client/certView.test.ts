jest.mock('vscode', () => ({ extensions: {}, commands: {}, window: {}, Uri: {} }), { virtual: true });

import { filterCertViewLenses, OPEN_IN_CERTVIEW_COMMAND } from '../../client/src/certView';

describe('filterCertViewLenses', () => {
  const lenses = [{ command: { command: OPEN_IN_CERTVIEW_COMMAND, title: 'Open' } }, { command: { command: 'other', title: 'x' } }];

  it('keeps every lens when CertView is installed', () => {
    expect(filterCertViewLenses(lenses, true)).toHaveLength(2);
  });

  it('drops the CertView lens otherwise', () => {
    expect(filterCertViewLenses(lenses, false).map((l) => l.command.command)).toEqual(['other']);
  });
});
