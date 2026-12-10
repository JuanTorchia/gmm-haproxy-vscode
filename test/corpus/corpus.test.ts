import * as fs from 'node:fs';
import * as path from 'node:path';
import { performance } from 'node:perf_hooks';
import { HaproxyParser } from '../../server/src/parser/parser';
import { VersionRegistry } from '../../server/src/registry/versionRegistry';
import { ValidationProvider } from '../../server/src/validation/validator';
import { scanKubernetesIngressYaml } from '../../server/src/ingress/scanner';
import { validateKubernetesIngressYaml } from '../../server/src/ingress/providers';

interface CorpusEntry {
  readonly kind: 'haproxy' | 'vtc' | 'kubernetes';
  readonly repository: string;
  readonly path: string;
  readonly file: string;
  readonly knownInvalid?: boolean;
  /** HAProxy version the file targets; the real-world configs are checked against 3.4. */
  readonly version?: string;
}

const CACHE = path.resolve(__dirname, '..', '..', '.cache', 'haproxy-corpus');
const entries = JSON.parse(fs.readFileSync(path.join(CACHE, 'index.json'), 'utf8')) as CorpusEntry[];
const parser = new HaproxyParser();
const registry = new VersionRegistry();

describe('real-world HAProxy corpus', () => {
  it('contains between 50 and 200 pinned public files', () => {
    const pinned = entries.filter((candidate) => candidate.kind !== 'vtc');
    expect(pinned.length).toBeGreaterThanOrEqual(50);
    expect(pinned.length).toBeLessThanOrEqual(200);
  });

  it('contains the upstream reg-tests', () => {
    expect(entries.filter((candidate) => candidate.kind === 'vtc').length).toBeGreaterThanOrEqual(400);
  });

  for (const entry of entries.filter((candidate) => candidate.kind === 'haproxy' || candidate.kind === 'vtc')) {
    it(`parses and validates ${entry.repository}/${entry.path} (${path.basename(entry.file)})`, () => {
      const text = fs.readFileSync(path.join(CACHE, entry.file), 'utf8');
      const document = parser.parse(text, `corpus://${entry.repository}/${entry.path}`);
      expect(document.parseErrors).toEqual([]);
      const diagnostics = new ValidationProvider(registry, entry.version ?? '3.4').validate(document);
      const errors = diagnostics.filter((diagnostic) => diagnostic.severity === 1);
      if (!entry.knownInvalid) expect(errors.map((diagnostic) => diagnostic.message)).toEqual([]);
    });
  }

  for (const entry of entries.filter((candidate) => candidate.kind === 'kubernetes')) {
    it(`scans and validates ${entry.repository}/${entry.path}`, () => {
      const text = fs.readFileSync(path.join(CACHE, entry.file), 'utf8');
      const document = scanKubernetesIngressYaml(text, `corpus://${entry.repository}/${entry.path}`);
      expect(() => validateKubernetesIngressYaml(document, registry, '3.4')).not.toThrow();
    });
  }

  it('parses and validates a real-world-derived file above 5,000 lines in under one second', () => {
    const configs = entries.filter((candidate) => candidate.kind === 'haproxy');
    const samples = configs.map((entry) => fs.readFileSync(path.join(CACHE, entry.file), 'utf8'));
    let text = samples.join('\n');
    while (text.split('\n').length <= 5_000) text += `\n${samples.join('\n')}`;

    const started = performance.now();
    const document = parser.parse(text, 'corpus://large/haproxy.cfg');
    new ValidationProvider(registry, '3.4').validate(document);
    const elapsed = performance.now() - started;

    expect(elapsed).toBeLessThan(1_000);
  });
});
