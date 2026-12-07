import * as fs from 'node:fs';
import * as path from 'node:path';
import { getKubernetesIngressCatalog } from '../../server/src/ingress/catalog';
import {
  provideKubernetesIngressCompletions,
  provideKubernetesIngressHover,
  validateKubernetesIngressYaml,
} from '../../server/src/ingress/providers';
import { scanKubernetesIngressYaml } from '../../server/src/ingress/scanner';
import { VersionRegistry } from '../../server/src/registry/versionRegistry';

const fixture = fs.readFileSync(
  path.join(__dirname, '..', 'fixtures', 'kubernetes-ingress', 'real-manifests.yaml'),
  'utf8'
);

describe('HAProxy Kubernetes Ingress Controller YAML support', () => {
  it('loads the reproducible controller 3.4 catalog', () => {
    const catalog = getKubernetesIngressCatalog();
    expect(catalog.controllerVersion).toBe('3.4');
    expect(catalog.sourceCommit).toHaveLength(40);
    expect(catalog.sourceSha256).toHaveLength(64);
    expect(catalog.annotations).toHaveLength(51);
    expect(catalog.configMapKeys).toHaveLength(89);
  });

  it('recognizes real Ingress and controller ConfigMap documents', () => {
    const document = scanKubernetesIngressYaml(fixture, 'file:///workspace/ingress.yaml');
    expect(document.resources.map((resource) => resource.kind)).toEqual(['Ingress', 'ConfigMap']);
    expect(document.entries.some((entry) => entry.key === 'haproxy.org/timeout-server')).toBe(true);
    expect(document.entries.some((entry) => entry.key === 'frontend-config-snippet')).toBe(true);
  });

  it('leaves unrelated YAML and embedded manifests alone', () => {
    const ordinary = scanKubernetesIngressYaml(
      'apiVersion: v1\nkind: Service\nmetadata:\n  annotations:\n    example.com/haproxy.org: yes\n',
      'file:///workspace/service.yaml'
    );
    const embedded = scanKubernetesIngressYaml(
      'apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: ordinary\ndata:\n  manifest: |\n    haproxy.org/timeout-server: 5s\n',
      'file:///workspace/configmap.yaml'
    );
    expect(ordinary.resources).toHaveLength(0);
    expect(embedded.resources).toHaveLength(0);
  });

  it('recognizes HAProxy Helm values without claiming other values files', () => {
    const document = scanKubernetesIngressYaml(
      'ingress:\n  enabled: true\n  className: haproxy\n  annotations:\n    haproxy.org/ssl-redirect: "true"\n',
      'file:///chart/values-production.yaml'
    );
    expect(document.resources).toHaveLength(1);
    expect(document.resources[0].kind).toBe('Helm values');
    expect(scanKubernetesIngressYaml('ingress:\n  enabled: true\n', 'file:///chart/values.yaml').resources).toHaveLength(0);
  });

  it('reports misspellings, removed snippets, and invalid embedded HAProxy config', () => {
    const document = scanKubernetesIngressYaml(fixture, 'file:///workspace/ingress.yaml');
    const diagnostics = validateKubernetesIngressYaml(document, new VersionRegistry(), '3.4');
    expect(diagnostics.some((item) => item.code === 'haproxy-kubernetes-ingress-unknown-key' && diagnosticText(item.message).includes('dontlognull'))).toBe(true);
    expect(diagnostics.some((item) => item.code === 'haproxy-kubernetes-ingress-removed-key')).toBe(true);
    expect(diagnostics.some((item) => String(item.code).startsWith('snippet-') && diagnosticText(item.message).includes('timeout'))).toBe(true);
  });

  it('provides scoped completion and hover', () => {
    const document = scanKubernetesIngressYaml(fixture, 'file:///workspace/ingress.yaml');
    const completions = provideKubernetesIngressCompletions(document, { line: 5, character: 15 }, '    haproxy.org/');
    expect(completions.some((item) => item.label === 'haproxy.org/timeout-server')).toBe(true);
    const entry = document.entries.find((candidate) => candidate.key === 'haproxy.org/timeout-server');
    expect(entry).toBeDefined();
    const hover = provideKubernetesIngressHover(document, entry!.keyRange.start);
    expect(JSON.stringify(hover)).toContain('HAProxy Kubernetes Ingress documentation');
  });

  it('completes keys in an empty named controller ConfigMap', () => {
    const document = scanKubernetesIngressYaml(
      'apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: haproxy-kubernetes-ingress\ndata:\n',
      'file:///workspace/controller.yaml'
    );
    const completions = provideKubernetesIngressCompletions(document, { line: 5, character: 2 }, '  ');
    expect(completions.some((item) => item.label === 'timeout-connect')).toBe(true);
  });
});

function diagnosticText(message: string | { value: string }): string {
  return typeof message === 'string' ? message : message.value;
}
