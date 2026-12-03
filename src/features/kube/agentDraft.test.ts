import { describe, expect, it } from 'vitest';
import { DRAFT_LIMIT } from '../../lib/agentDraft';
import { setLocale } from '../../lib/i18n';
import { causeDraft, logDraft, problemDraft } from './agentDraft';
import type { ContainerDetail, PodEvent, PodOverview } from './detailTypes';
import type { KubePod } from './snapshotTypes';

const pod: KubePod = {
  namespace: 'web',
  name: 'api-1',
  node: 'n1',
  phase: 'Running',
  reason: '',
  created: '2026-11-08T11:00:00Z',
  deleting: false,
  ownerKind: 'ReplicaSet',
  ownerName: 'api-7f9c',
  labels: {},
  defaultContainer: 'app',
  containerCount: 1,
  cpuRequest: null,
  memoryRequest: null,
  cpuLimit: null,
  memoryLimit: null,
  initContainers: [],
  containers: [
    {
      name: 'app',
      ready: false,
      restarts: 3,
      waiting: 'CrashLoopBackOff',
      terminated: '',
      lastReason: 'OOMKilled',
      lastFinished: '2026-11-08T11:59:00Z',
      lastExitCode: 137,
    },
  ],
};

const event = (time: string, eventType: string, reason: string, message: string): PodEvent => ({
  eventType,
  reason,
  count: 1,
  time,
  message,
});

const container: ContainerDetail = {
  name: 'app',
  image: 'api:1',
  ready: false,
  restarts: 3,
  state: 'waiting',
  reason: 'CrashLoopBackOff',
  message: 'back-off 5m0s',
  exitCode: null,
  startedAt: '',
  finishedAt: '',
  containerId: '',
  last: {
    reason: 'OOMKilled',
    message: '',
    exitCode: 137,
    startedAt: '',
    finishedAt: '2026-11-08T11:59:00Z',
  },
  cpuRequest: null,
  memoryRequest: null,
  cpuLimit: null,
  memoryLimit: null,
};

const overview = {
  namespace: 'web',
  name: 'api-1',
  phase: 'Running',
  reason: '',
  message: '',
  initContainers: [],
  containers: [container],
} as unknown as PodOverview;

describe('drafts about Kubernetes', () => {
  it('names the problem, the containers and the newest events, warnings first', () => {
    const events = [
      event('2026-11-08T11:00:00Z', 'Normal', 'Pulled', 'image pulled'),
      event('2026-11-08T11:59:00Z', 'Warning', 'BackOff', 'Back-off restarting\u001b[0m'),
    ];
    const made = problemDraft({
      context: 'prod',
      kind: '문제 파드',
      object: 'web/api-1',
      detail: 'CrashLoopBackOff · OOMKilled',
      pod,
      events: { items: events, note: '' },
    });
    expect(made.title).toBe('문제 파드 · web/api-1');
    expect(made.text).toContain(
      '컨텍스트: prod\n대상: web/api-1\n문제: 문제 파드 · CrashLoopBackOff · OOMKilled',
    );
    expect(made.text).toContain(
      'app: 대기 CrashLoopBackOff · 재시작 3 · 마지막 종료 OOMKilled (종료 코드 137) 2026-11-08T11:59:00Z',
    );
    expect(made.text).toContain(
      '2026-11-08T11:59:00Z Warning BackOff: Back-off restarting\n2026-11-08T11:00:00Z Normal Pulled',
    );
  });

  it('says why events are missing, and leaves out what a non-pod problem has not', () => {
    const failed = problemDraft({
      context: 'prod',
      kind: '문제 파드',
      object: 'web/api-1',
      detail: 'Pending',
      pod,
      events: { items: [], note: '권한이 없습니다.' },
    });
    expect(failed.text).toContain('최근 이벤트: 권한이 없습니다.');
    const workload = problemDraft({
      context: '',
      kind: '미달 워크로드',
      object: 'Deployment/web/api',
      detail: '준비 1/2',
      pod: null,
      events: null,
    });
    expect(workload.text).toContain('컨텍스트: (기본)');
    expect(workload.text).not.toContain('컨테이너 상태');
    expect(workload.text).not.toContain('최근 이벤트');
    // Nothing from the cluster is in a block, so there is no warning about one.
    expect(workload.text).not.toContain('코드 블록');
  });

  it('carries the cause view with the end of its log, within the limit', () => {
    const log = Array.from({ length: 200 }, (_, i) => `log line ${i}`).join('\n');
    const made = causeDraft({
      context: 'prod',
      overview,
      events: { items: [], note: '' },
      log: { container: 'app', previous: true, text: log },
    });
    expect(made.title).toBe('파드 원인 · web/api-1');
    expect(made.text).toContain('app: CrashLoopBackOff · 마지막 종료 OOMKilled · 종료 코드 137');
    expect(made.text).toContain('직전 인스턴스 로그 끝부분 · app:');
    expect(made.text).toContain('log line 199\n```');
    expect(made.text).not.toContain('log line 100\n');
    expect(new TextEncoder().encode(made.text).length).toBeLessThanOrEqual(DRAFT_LIMIT);
  });

  it('puts picked log lines in a block, cut from the front when long', () => {
    const made = logDraft({
      context: 'prod',
      source: 'web/api-1 app',
      lines: ['ERROR boom', 'at main'],
    });
    expect(made.title).toBe('로그 2줄 · web/api-1 app');
    expect(made.text).toContain('로그:\n```text\nERROR boom\nat main\n```');
    const many = logDraft({
      context: 'prod',
      source: 'web/api-1 app',
      lines: Array.from({ length: 3000 }, (_, i) => `line ${i}`),
    });
    expect(new TextEncoder().encode(many.text).length).toBeLessThanOrEqual(DRAFT_LIMIT);
    expect(many.text).toContain('로그 (앞부분 생략');
    expect(many.text).toContain('line 2999');
  });

  it('writes the draft in the display language and leaves cluster text as it is', () => {
    setLocale('en');
    try {
      const made = problemDraft({
        context: '',
        kind: 'Problem pod',
        object: 'web/api-1',
        detail: 'CrashLoopBackOff',
        pod,
        events: null,
      });
      expect(made.text).toContain(
        'Context: (default)\nTarget: web/api-1\nProblem: Problem pod · CrashLoopBackOff',
      );
      expect(made.text).toContain(
        'app: Waiting CrashLoopBackOff · Restarts 3 · Last terminated OOMKilled (exit code 137)',
      );
      expect(logDraft({ context: 'prod', source: 'web/api-1', lines: ['boom'] }).title).toBe(
        'Log lines (1) · web/api-1',
      );
    } finally {
      setLocale('ko');
    }
  });
});
