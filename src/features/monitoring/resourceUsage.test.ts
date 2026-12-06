import { describe, expect, it } from 'vitest';
import { formatBytes, formatCpu, formatRate, sortTabs, type TabUsage } from './resourceUsage';

describe('app resource formatting', () => {
  it('scales bytes to the largest unit under 1024', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(312 * 1024 * 1024)).toBe('312 MB');
    expect(formatBytes(2.25 * 1024 ** 3)).toBe('2.3 GB');
  });

  it('shows a dash before there is an interval to measure', () => {
    expect(formatCpu(null)).toBe('—');
    expect(formatRate(null)).toBe('—');
    expect(formatCpu(1.234)).toBe('1.2%');
    expect(formatRate(2048)).toBe('2.0 KB/s');
  });

  it('lists local tabs by memory before connections by traffic', () => {
    const share = (memory: number) => ({
      cpu: 0,
      memory,
      processes: 1,
      gpu: null,
      gpuMemory: null,
    });
    const net = (received: number) => ({ received, sent: 0, receivedRate: 0, sentRate: 0 });
    const tabs: TabUsage[] = [
      { id: 'a', name: 'quiet', kind: 'ssh', usage: null, network: net(10) },
      { id: 'b', name: 'small', kind: 'local', usage: share(5), network: null },
      { id: 'c', name: 'busy', kind: 'ssh', usage: null, network: net(900) },
      { id: 'd', name: 'big', kind: 'local', usage: share(50), network: null },
      { id: 'e', name: 'ftp', kind: 'ftp', usage: null, network: null },
    ];
    expect(sortTabs(tabs).map((t) => t.name)).toEqual(['big', 'small', 'busy', 'quiet', 'ftp']);
  });
});
