import type { PodEvent } from './detailTypes';
import type { KubeState } from './kubeModel';

/** Mirrors `kube/object_detail.rs` and `kube/object_overview.rs`. CPU in millicores, memory in bytes. */
export type ObjectKind = 'deployment' | 'statefulSet' | 'daemonSet' | 'replicaSet' | 'job' | 'node';
export type ObjectRef = { kind: ObjectKind; namespace: string; name: string };
export type ObjectDetailKind = 'overview' | 'pods' | 'events' | 'yaml';

export type Condition = {
  conditionType: string;
  status: string;
  reason: string;
  message: string;
  changed: string;
};

export type TemplateContainer = {
  name: string;
  image: string;
  init: boolean;
  cpuRequest: number | null;
  memoryRequest: number | null;
  cpuLimit: number | null;
  memoryLimit: number | null;
};

export type Replicas = {
  desired: number | null;
  current: number | null;
  ready: number | null;
  updated: number | null;
  available: number | null;
  unavailable: number | null;
  misscheduled: number | null;
};

export type Rollout = {
  strategy: string;
  maxSurge: string;
  maxUnavailable: string;
  partition: number | null;
  paused: boolean;
  revision: string;
  currentRevision: string;
  updateRevision: string;
  generation: number | null;
  observedGeneration: number | null;
};

export type JobProgress = {
  completions: number | null;
  parallelism: number | null;
  active: number;
  succeeded: number;
  failed: number;
  backoffLimit: number | null;
  suspended: boolean;
  started: string;
  finished: string;
};

export type WorkloadOverview = {
  /** `Deployment` and so on, as the object says. */
  objectKind: string;
  namespace: string;
  name: string;
  uid: string;
  created: string;
  deleting: boolean;
  ownerKind: string;
  ownerName: string;
  replicas: Replicas;
  rollout: Rollout;
  job: JobProgress | null;
  /** `null` when the selector could not be written the way `kubectl -l` takes it. */
  selector: string[] | null;
  conditions: Condition[];
  containers: TemplateContainer[];
};

export type Measure = 'cpu' | 'bytes' | 'count';
export type NodeResource = {
  name: string;
  measure: Measure;
  capacity: number | null;
  allocatable: number | null;
};

export type NodeOverview = {
  name: string;
  uid: string;
  created: string;
  deleting: boolean;
  unschedulable: boolean;
  roles: string[];
  addresses: { addressType: string; address: string }[];
  conditions: Condition[];
  taints: { key: string; value: string; effect: string }[];
  resources: NodeResource[];
  info: { kubelet: string; osImage: string; kernel: string; runtime: string; architecture: string };
};

export type PodRow = {
  namespace: string;
  name: string;
  node: string;
  phase: string;
  reason: string;
  created: string;
  deleting: boolean;
  ready: number;
  total: number;
  restarts: number;
  cpuRequest: number | null;
  memoryRequest: number | null;
};

export type PodList = { namespaceOnly: string; truncated: boolean; items: PodRow[] };

export type ObjectData =
  | ({ kind: 'workload' } & WorkloadOverview)
  | ({ kind: 'node' } & NodeOverview)
  | ({ kind: 'pods' } & PodList)
  | { kind: 'events'; items: PodEvent[] }
  | { kind: 'yaml'; text: string };

export type ObjectDetail = { state: KubeState; data: ObjectData | null };
