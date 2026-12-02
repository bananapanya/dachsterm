import { describe, expect, it, vi } from 'vitest';
import { workspaceItems, type WorkspaceLinks } from './workspaceItems';

const links = (more: Partial<WorkspaceLinks> = {}): WorkspaceLinks => ({
  entries: [
    { id: 'w1', name: '운영', updated: 1 },
    { id: 'w2', name: '개발', updated: 2 },
  ],
  saveBlocked: () => null,
  save: vi.fn(),
  list: vi.fn(),
  open: vi.fn(),
  ...more,
});

describe('palette items for named workspaces', () => {
  it('saves, lists and opens each saved workspace under one heading', () => {
    const l = links();
    const items = workspaceItems(l);
    expect(items.map((i) => [i.id, i.title, i.group, i.detail ?? ''])).toEqual([
      ['workspace.save', '지금 배치를 작업 공간으로 저장…', 'workspace', ''],
      ['workspace.list', '작업 공간 열기…', 'workspace', ''],
      ['workspace:w1', '운영', 'workspace', '작업 공간 열기'],
      ['workspace:w2', '개발', 'workspace', '작업 공간 열기'],
    ]);
    expect(items.every((i) => !i.keys)).toBe(true);
    items[0].run();
    items[1].run();
    items[3].run();
    expect(l.save).toHaveBeenCalledOnce();
    expect(l.list).toHaveBeenCalledOnce();
    expect(l.open).toHaveBeenCalledWith(l.entries[1]);
  });

  it('blocks saving with the reason when nothing can be kept', () => {
    const [save, list] = workspaceItems(
      links({ entries: [], saveBlocked: () => '저장할 터미널·채팅 탭이 없습니다.' }),
    );
    expect(save.blocked).toBe('저장할 터미널·채팅 탭이 없습니다.');
    expect(list.blocked ?? null).toBeNull();
  });
});
