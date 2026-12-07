import catalogJson from '../data/kubernetes-ingress-3.4.json';

export interface KubernetesIngressDefinition {
  readonly key: string;
  readonly type: string;
  readonly description: string;
  readonly default: string | null;
  readonly values: readonly string[];
  readonly scopes: readonly string[];
  readonly since: string;
  readonly removedIn: string | null;
  readonly deprecated: string | null;
  readonly docsUrl: string;
}

interface KubernetesIngressCatalog {
  readonly schemaVersion: number;
  readonly controllerVersion: string;
  readonly source: string;
  readonly sourceCommit: string;
  readonly sourceSha256: string;
  readonly annotations: readonly KubernetesIngressDefinition[];
  readonly configMapKeys: readonly KubernetesIngressDefinition[];
}

const catalog = catalogJson as KubernetesIngressCatalog;
const annotations = new Map(catalog.annotations.map((entry) => [entry.key, entry]));
const configMapKeys = new Map(catalog.configMapKeys.map((entry) => [entry.key, entry]));

/** Return the immutable, generated HAProxy Kubernetes Ingress Controller catalog. */
export function getKubernetesIngressCatalog(): KubernetesIngressCatalog {
  return catalog;
}

/** Find an Ingress annotation definition by its full `haproxy.org/*` key. */
export function findIngressAnnotation(key: string): KubernetesIngressDefinition | undefined {
  return annotations.get(key);
}

/** Find a controller ConfigMap key definition. */
export function findConfigMapKey(key: string): KubernetesIngressDefinition | undefined {
  return configMapKeys.get(key);
}
