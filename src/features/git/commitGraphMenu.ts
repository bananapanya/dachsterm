import { tr } from '../../lib/i18n';
import type { MenuItem } from '../../components/ContextMenu';
import type { GraphCommit } from './commitGraphModel';
import { commitActionItems, type CommitActions } from './gitIntegrate';

/**
 * A commit row's menu: copying, then what can be done with the commit (GV.6) where the view gave
 * its actions.
 */
export function commitMenuItems(
  commit: GraphCommit,
  copy: (text: string) => void,
  actions?: CommitActions,
): MenuItem[] {
  return [
    { label: tr('git.commitGraphList.copyHash'), run: () => copy(commit.hash) },
    { label: tr('git.commitGraphList.copyCommitTitle'), run: () => copy(commit.subject) },
    ...(actions ? commitActionItems(commit, actions) : []),
  ];
}
