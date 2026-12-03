import { DEFAULT_SETTINGS, parseServerSettings } from '../../server/src/settings';
import { DEFAULT_LINT_TOGGLES } from '../../server/src/validation/validator';
import { DEFAULT_TLS_LINT } from '../../server/src/validation/tls/tlsLint';
import { DEFAULT_CERTIFICATE_SETTINGS } from '../../server/src/certificates/options';

describe('parseServerSettings', () => {
  it('reads nested VS Code configuration values', () => {
    const settings = parseServerSettings({
      version: '2.8',
      validate: { enable: false },
      completion: { enable: false },
    });

    expect(settings).toEqual({
      version: '2.8',
      validationEnabled: false,
      completionEnabled: false,
      lint: DEFAULT_LINT_TOGGLES,
      tls: DEFAULT_TLS_LINT,
      certificates: DEFAULT_CERTIFICATE_SETTINGS,
      certViewCodeLens: true,
    });
  });

  it('falls back to flat keys for non-VS Code clients', () => {
    const settings = parseServerSettings({
      version: '3.0',
      'validate.enable': false,
      'completion.enable': false,
    });

    expect(settings).toEqual({
      version: '3.0',
      validationEnabled: false,
      completionEnabled: false,
      lint: DEFAULT_LINT_TOGGLES,
      tls: DEFAULT_TLS_LINT,
      certificates: DEFAULT_CERTIFICATE_SETTINGS,
      certViewCodeLens: true,
    });
  });

  it('uses defaults for malformed values', () => {
    const settings = parseServerSettings({
      version: 31,
      validate: { enable: 'false' },
      completion: { enable: null },
    });

    expect(settings).toEqual(DEFAULT_SETTINGS);
  });

  it('reads the TLS lint settings from nested and flat keys', () => {
    expect(parseServerSettings({ tls: { profile: 'modern', lint: { enable: false, disabledRules: ['tls-hsts-missing', 3] } } }).tls)
      .toEqual({ enabled: false, profile: 'modern', disabledRules: ['tls-hsts-missing'] });
    expect(parseServerSettings({ 'tls.profile': 'modern', 'tls.lint.enable': false }).tls)
      .toEqual({ enabled: false, profile: 'modern', disabledRules: [] });
    expect(parseServerSettings({ tls: { profile: 'old' } }).tls).toEqual(DEFAULT_TLS_LINT);
  });

  it('reads the certificate settings from nested and flat keys', () => {
    expect(parseServerSettings({ certificates: { diagnostics: false, expiryWarningDays: 14.7, allowOutsideWorkspace: true }, certView: { codeLens: false } }))
      .toMatchObject({ certificates: { diagnostics: false, expiryWarningDays: 14, allowOutsideWorkspace: true }, certViewCodeLens: false });
    expect(parseServerSettings({ 'certificates.expiryWarningDays': 7, 'certView.codeLens': false }))
      .toMatchObject({ certificates: { ...DEFAULT_CERTIFICATE_SETTINGS, expiryWarningDays: 7 }, certViewCodeLens: false });
    expect(parseServerSettings({ certificates: { expiryWarningDays: -1 } }).certificates).toEqual(DEFAULT_CERTIFICATE_SETTINGS);
  });

  it('reads per-rule lint toggles from nested and flat keys', () => {
    const nested = parseServerSettings({ validate: { missingFiles: false, unusedAcls: false } });
    expect(nested.lint).toEqual({ ...DEFAULT_LINT_TOGGLES, missingFiles: false, unusedAcls: false });

    const flat = parseServerSettings({ 'validate.ruleOrder': false, 'validate.missingTimeouts': 'no' });
    expect(flat.lint).toEqual({ ...DEFAULT_LINT_TOGGLES, ruleOrder: false });
  });

  it('uses defaults when config is not an object', () => {
    expect(parseServerSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(parseServerSettings('haproxy')).toEqual(DEFAULT_SETTINGS);
  });
});
