import { tr } from '../../lib/i18n';
import type { MenuItem } from '../../components/ContextMenu';
import { apiRequestItems } from '../../components/apiRequestMenu';
import type { HandoffPort } from '../../lib/handoff';
import { httpEndpoint } from '../../lib/httpEndpoint';
import {
  nodeNameOfGroup,
  planNode,
  planRollout,
  rolloutOfGroup,
  type ActionPlan,
} from './actionModel';
import { boardScopeOfGroup, type BoardScope } from './logBoardModel';
import { scopeOfGroup, type SearchScope } from './logSearchModel';
import { objectOfRow, type ObjectPanelTab } from './objectPanel';
import type { ObjectRef } from './objectTypes';
import { serviceOfGroup, type ForwardTarget } from './portForwardModel';
import type { KubeNode, KubeService } from './snapshotTypes';
import type { TreeRow } from './tree';

/** A write stays in the menu when it cannot run, and says why (design KV.6). */
export function actionItem(
  plan: ActionPlan,
  blocked: string,
  ask: (plan: ActionPlan) => void,
): MenuItem {
  return {
    label: plan.title,
    danger: true,
    separated: true,
    disabled: blocked !== '',
    hint: blocked || undefined,
    run: () => ask(plan),
  };
}

/** What a row other than a pod asks of the screen: its menu, or its panel (KV.4). */
export type RowRequest =
  | { kind: 'menu'; at?: { x: number; y: number } }
  | { kind: 'detail'; tab: Extract<ObjectPanelTab, 'overview' | 'events'> };

export type RowMenuContext = {
  nodes: KubeNode[] | null;
  services: KubeService[] | null;
  handoff: HandoffPort;
  profileId: string | null;
  blocked: string;
  ask: (plan: ActionPlan) => void;
  watchLogs: (scope: BoardScope) => void;
  searchLogs: (scope: SearchScope) => void;
  copyTree: () => void;
  openPort: (target: ForwardTarget) => void;
  openDetail: (object: ObjectRef, tab: ObjectPanelTab) => void;
};

/** `상세` and `이벤트` for a workload or node, as a pod's menu has them. */
function detailItems(row: TreeRow, openDetail: RowMenuContext['openDetail']): MenuItem[] {
  const object = objectOfRow(row);
  if (!object) return [];
  return [
    { label: tr('kube.treeRowMenu.details'), run: () => openDetail(object, 'overview') },
    {
      label: tr('kube.treeRowMenu.events'),
      shortcut: 'e',
      run: () => openDetail(object, 'events'),
    },
  ];
}

/** What a row other than a pod offers. Pods have the longer menu in `KubeTreeScreen`. */
export function treeRowMenu(
  row: TreeRow,
  context: RowMenuContext,
): { label: string; items: MenuItem[] } | null {
  const { nodes, blocked, ask, watchLogs, searchLogs, copyTree, openPort } = context;
  const details = detailItems(row, context.openDetail);
  const copy = {
    label: tr('kube.treeRowMenu.copyVisibleTree'),
    separated: details.length > 0,
    run: copyTree,
  };
  if (row.type === 'node')
    return {
      label: tr('kube.treeRowMenu.nodeMenu'),
      items: [...details, copy, actionItem(planNode(row.view.node), blocked, ask)],
    };
  if (row.type !== 'group') return null;

  const { group } = row;
  const watch = boardScopeOfGroup(group.id);
  const search = scopeOfGroup(group.id);
  const service = serviceOfGroup(group.id);
  const address =
    service &&
    context.services?.find((s) => s.namespace === service.namespace && s.name === service.name)
      ?.address;
  const tools: MenuItem[] = [
    ...(address?.ports.flatMap(({ port, tls }) =>
      apiRequestItems(
        context.handoff,
        httpEndpoint(address.host, port, tls ? 'https' : 'http'),
        context.profileId,
        address.ports.length > 1 ? { port } : undefined,
      ),
    ) ?? []),
    ...(watch
      ? [{ label: tr('kube.treeRowMenu.realTimeLogView'), run: () => watchLogs(watch) }]
      : []),
    ...(search ? [{ label: tr('kube.treeRowMenu.logSearch'), run: () => searchLogs(search) }] : []),
    ...(service
      ? [
          {
            label: tr('kube.treeRowMenu.portForwarding'),
            separated: true,
            run: () => openPort(service),
          },
        ]
      : []),
  ];
  if (details.length > 0 && tools[0]) tools[0] = { ...tools[0], separated: true };
  const items = [...details, ...tools];
  items.push({ ...copy, separated: items.length > 0 });
  const rollout = rolloutOfGroup(group.id);
  if (rollout) items.push(actionItem(planRollout(rollout, group.count), blocked, ask));
  const node = nodes?.find((item) => item.name === nodeNameOfGroup(group.id));
  if (node) items.push(actionItem(planNode(node), blocked, ask));
  return { label: tr('kube.treeRowMenu.groupMenu'), items };
}
