import { richText, tr } from '../lib/i18n';
import { Dialog } from '../components/Dialog';
import { groupPath } from '../features/sessions/model';
import type { Group, Snapshot } from '../lib/ipc';

/** New group and group edit. `action` runs a command and refreshes, true when it succeeded. */
export function GroupDialog({
  group,
  setGroup,
  snapshot,
  action,
}: {
  group: Group;
  setGroup: (group: Group | null) => void;
  snapshot: Snapshot;
  action: (command: string, args: Record<string, unknown>) => Promise<boolean>;
}) {
  return (
    <Dialog
      title={group.id ? tr('app.groupDialog.editGroup') : tr('app.groupDialog.newGroup')}
      size="small"
      close={() => setGroup(null)}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void action('group_update', {
            group: {
              ...group,
              id: group.id || crypto.randomUUID(),
              parentId: group.parentId ?? null,
              sortOrder: group.sortOrder ?? 0,
            },
          }).then((ok) => {
            if (ok) setGroup(null);
          });
        }}
      >
        <label>
          {tr('app.groupDialog.groupName')}
          <input
            autoFocus
            required
            maxLength={100}
            value={group.name}
            onChange={(e) => setGroup({ ...group, name: e.target.value })}
          />
        </label>
        <label>
          {tr('app.groupDialog.parentGroup')}
          <select
            value={group.parentId ?? ''}
            onChange={(e) => setGroup({ ...group, parentId: e.target.value || null })}
          >
            <option value="">{tr('app.groupDialog.topLevel')}</option>
            {snapshot.groups
              .filter((g) => g.id !== group.id)
              .map((g) => (
                <option key={g.id} value={g.id}>
                  {groupPath(g.id, snapshot.groups)}
                </option>
              ))}
          </select>
        </label>
        <label>
          {tr('app.groupDialog.sortOrder')}
          <input
            type="number"
            value={group.sortOrder ?? 0}
            onChange={(e) => setGroup({ ...group, sortOrder: Number(e.target.value) })}
          />
        </label>
        {group.id && (
          <p className="field-help">
            {richText('app.groupDialog.deletingWillMoveTheDirect', {
              value1: snapshot.profiles.filter((p) => p.groupId === group.id).length,
              value2: snapshot.groups.filter((g) => g.parentId === group.id).length,
            })}
          </p>
        )}
        <div className="form-actions">
          {group.id && (
            <button
              type="button"
              className="start danger-quiet"
              onClick={() =>
                void action('save_group', { id: group.id, name: null }).then((ok) => {
                  if (ok) setGroup(null);
                })
              }
            >
              {tr('app.groupDialog.deleteGroup')}
            </button>
          )}
          <button type="button" onClick={() => setGroup(null)}>
            {tr('common.cancel')}
          </button>
          <button className="primary">{tr('common.save')}</button>
        </div>
      </form>
    </Dialog>
  );
}
