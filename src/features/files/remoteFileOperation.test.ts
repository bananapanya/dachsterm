import { describe, expect, it, vi } from 'vitest';
import { submitRemoteFileOperation, type RemoteFilePreferences } from './remoteFileOperation';

const preferences: RemoteFilePreferences = {
  archiveFormat: 'tar.gz',
  archiveEncoding: 'cp949',
  archiveLimit: 300,
  editor: 'code',
  editorArgs: '["--new-window"]',
  uploadMode: 'manual',
  fileEncoding: 'utf-8',
};

function actions() {
  return {
    connectionId: 'conn',
    profileId: 'profile',
    run: vi.fn().mockResolvedValue(true),
    refresh: vi.fn(),
    remove: vi.fn().mockResolvedValue({ completed: [], errors: [] }),
    setWorking: vi.fn(),
  };
}

describe('remote file dialogs', () => {
  it('renames the captured path and refreshes its original directory', async () => {
    const io = actions();
    const op = { kind: 'rename', directory: '/', path: '/old', value: 'old' } as const;
    expect(await submitRemoteFileOperation(op, 'new', preferences, io, vi.fn())).toBe(true);
    expect(io.run).toHaveBeenCalledWith('sftp_change', {
      id: 'conn',
      operation: 'rename',
      path: '/old',
      value: '/new',
    });
    expect(io.refresh).toHaveBeenCalledWith('/');
  });

  it('passes intact and distinct edit and transfer IDs to their commands', async () => {
    const io = actions();
    const editId = 'saved:edit';
    const transferId = 'queue:row';
    await submitRemoteFileOperation(
      { kind: 'saveAs', editId, value: '/old.copy' },
      '/new.copy',
      preferences,
      io,
      vi.fn(),
    );
    await submitRemoteFileOperation({ kind: 'overwrite', editId }, '', preferences, io, vi.fn());
    await submitRemoteFileOperation({ kind: 'discard', transferId }, '', preferences, io, vi.fn());
    expect(io.run.mock.calls).toEqual([
      [
        'edit_resolve',
        {
          connectionId: 'conn',
          profileId: 'profile',
          id: editId,
          choice: 'saveAs',
          path: '/new.copy',
        },
      ],
      [
        'edit_resolve',
        { connectionId: 'conn', profileId: 'profile', id: editId, choice: 'overwrite', path: null },
      ],
      ['transfer_discard', { connectionId: 'conn', id: transferId }],
    ]);
  });

  it.each([
    { outcome: { completed: ['/work/a', '/work/b'], errors: [] }, close: true },
    { outcome: { completed: ['/work/a'], errors: ['b failed'] }, close: true },
    { outcome: { completed: [], errors: ['a and b failed'] }, close: false },
    { outcome: null, close: false },
  ])(
    'closes a delete confirmation only when the deletion completes or changes its targets ($outcome)',
    async ({ outcome, close }) => {
      const io = actions();
      io.remove.mockResolvedValue(outcome);
      const paths = ['/work/a', '/work/b'];
      const ok = await submitRemoteFileOperation(
        {
          kind: 'delete',
          directory: '/work',
          paths,
          names: ['a', 'a/file', 'b'],
        },
        '',
        preferences,
        io,
        vi.fn(),
      );
      expect(io.remove).toHaveBeenCalledWith(paths, '/work');
      expect(io.run).not.toHaveBeenCalled();
      expect(ok).toBe(close);
    },
  );

  it('stops changing permissions at the first failure', async () => {
    const io = actions();
    io.run.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const ok = await submitRemoteFileOperation(
      {
        kind: 'chmod',
        directory: '/work',
        count: 3,
        paths: ['/work/a', '/work/b', '/work/c'],
        value: '644',
      },
      '600',
      preferences,
      io,
      vi.fn(),
    );
    expect(io.run.mock.calls).toEqual(
      ['/work/a', '/work/b'].map((path) => [
        'sftp_change',
        { id: 'conn', operation: 'chmod', path, value: '600' },
      ]),
    );
    expect(ok).toBe(false);
  });

  it('releases a busy archive dialog after failure and keeps its choices on retry', async () => {
    const io = actions();
    io.run.mockResolvedValueOnce(false);
    const op = {
      kind: 'compress' as const,
      directory: '/work',
      paths: ['/work/a'],
      value: '/a.tar.gz',
    };
    expect(await submitRemoteFileOperation(op, '/changed.tar.gz', preferences, io, vi.fn())).toBe(
      false,
    );
    expect(io.setWorking.mock.calls).toEqual([[true], [false]]);
    expect(io.refresh).not.toHaveBeenCalled();
    expect(await submitRemoteFileOperation(op, '/changed.tar.gz', preferences, io, vi.fn())).toBe(
      true,
    );
    expect(io.run).toHaveBeenLastCalledWith('archive_run', {
      id: 'conn',
      request: {
        operation: 'compress',
        paths: ['/work/a'],
        target: '/changed.tar.gz',
        format: 'tar.gz',
        encoding: 'cp949',
        limitMb: 300,
      },
    });
    expect(io.refresh).toHaveBeenCalledWith('/work');
  });

  it('rejects malformed editor options before IPC and submits valid arguments', async () => {
    const io = actions();
    const fail = vi.fn();
    const op = { kind: 'edit', path: '/work/a' } as const;
    for (const editorArgs of ['[', '[1]']) {
      expect(
        await submitRemoteFileOperation(op, '', { ...preferences, editorArgs }, io, fail),
      ).toBe(false);
    }
    expect(fail).toHaveBeenCalledTimes(2);
    expect(io.run).not.toHaveBeenCalled();
    expect(await submitRemoteFileOperation(op, '', preferences, io, fail)).toBe(true);
    expect(io.run).toHaveBeenCalledWith('edit_start', {
      id: 'conn',
      profileId: 'profile',
      path: '/work/a',
      program: 'code',
      args: ['--new-window'],
      encoding: 'utf-8',
      uploadMode: 'manual',
    });
  });
});
