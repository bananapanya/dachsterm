import { tr } from '../../lib/i18n';
import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import { ContextMenu, type MenuPoint, type MenuRequest } from '../../components/ContextMenu';
import { ResizeHandle } from '../../components/ResizeHandle';
import { useHandoff } from '../../lib/handoff';
import { useLocalCluster } from './localCluster';
import { call, errorText, type KubeSettings } from '../../lib/ipc';
import { planDelete, blockedReason, type ActionPlan } from './actionModel';
import { problemDraft } from './agentDraft';
import { KubeActionDialog } from './KubeActionDialog';
import { KubeObjectPanel } from './KubeObjectPanel';
import { KubePodPanel } from './KubePodPanel';
import { KubeTree, type PodAction } from './KubeTree';
import type { PodRef } from './detailTypes';
import type { BoardScope } from './logBoardModel';
import type { SearchScope } from './logSearchModel';
import {
  objectOfRow,
  podRowHealth,
  type ObjectPanelTab,
  type ObjectPanelTarget,
} from './objectPanel';
import type { ObjectRef } from './objectTypes';
import { detailTab, type PodPanelTab, type PodPanelTarget } from './podPanel';
import type { PodTerminalRequest } from './podShell';
import { PortForwardDialog } from './PortForwardDialog';
import type { ForwardTarget } from './portForwardModel';
import type { SnapshotStore } from './polling';
import type { TreeRow, TreeView } from './tree';
import { actionItem, treeRowMenu, type RowRequest } from './treeRowMenu';
import { treeText, type ShownTree } from './treeText';
import type { PodView } from './treePods';
import {
  PANEL_DEFAULT_WIDTH,
  PANEL_MAX_WIDTH,
  PANEL_MIN_WIDTH,
  panelWidthStyle,
  usePanelWidth,
} from './usePanelWidth';
import type { OperateControl } from './useOperateMode';
import { draftEvents, useAgentAsk } from './useAgentAsk';
import { usePodShell } from './usePodShell';
import type { PortForwards } from './usePortForwards';
import { useWorkers } from './workerContext';

/** The panel beside the tree: a pod's, or a workload's or node's (KV.4). */
export type PanelState =
  | { kind: 'pod'; pod: PodPanelTarget & { problem: boolean } }
  | { kind: 'object'; object: ObjectPanelTarget }
  | null;

export const podPanelState = (pod: PodRef, tab: PodPanelTab, problem = false): PanelState => ({
  kind: 'pod',
  pod: { namespace: pod.namespace, name: pod.name, tab, problem },
});

/** The tree and everything that happens to one of its pods. */
export function KubeTreeScreen({
  store,
  session,
  focused,
  view,
  setView,
  connectionId,
  kube,
  operate,
  panel,
  setPanel,
  focusPod,
  openTerminal,
  searchLogs,
  watchLogs,
  forwards,
}: {
  store: SnapshotStore;
  session: string;
  focused: boolean;
  view: TreeView;
  setView: Dispatch<SetStateAction<TreeView>>;
  connectionId: string;
  kube: KubeSettings;
  operate: OperateControl;
  panel: PanelState;
  setPanel: Dispatch<SetStateAction<PanelState>>;
  focusPod: PodRef | null;
  openTerminal: (request: PodTerminalRequest) => void;
  searchLogs: (scope: SearchScope) => void;
  watchLogs: (scope: BoardScope) => void;
  forwards: PortForwards;
}) {
  const [notice, setNotice] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [menu, setMenu] = useState<(MenuRequest & { label?: string }) | null>(null);
  const [plan, setPlan] = useState<ActionPlan | null>(null);
  const [forwardTarget, setForwardTarget] = useState<ForwardTarget | null>(null);
  const [focusSignal, setFocusSignal] = useState(0);
  const { width, change } = usePanelWidth();
  const shown = useRef<ShownTree | null>(null);
  const workers = useWorkers();
  const openShell = usePodShell({
    connectionId,
    kube,
    session,
    openTerminal,
    notify: setNotice,
    openMenu: setMenu,
  });

  const blocked = blockedReason(operate.mode);
  const ask = useAgentAsk(session);
  const handoff = useHandoff();
  const local = useLocalCluster();
  const askAbout = (item: PodView) => {
    const { pod } = item;
    const events = draftEvents({ session, connectionId, kube }, pod);
    void events.then((read) =>
      ask?.(
        problemDraft({
          context: kube.context,
          kind: tr('kube.kubeTreeScreen.problemPod'),
          object: `${pod.namespace}/${pod.name}`,
          detail: `${item.status} · ${tr('kube.agentDraft.restarts', { count: item.restarts })}`,
          pod,
          events: read,
        }),
      ),
    );
  };

  const showPanel = (item: PodView, tab: PodPanelTarget['tab']) => {
    setNotice('');
    setPanel(podPanelState(item.pod, tab, item.problem));
  };
  const showObject = (object: ObjectRef, tab: ObjectPanelTab) => {
    setNotice('');
    setPanel({ kind: 'object', object: { ...object, tab } });
  };

  const copyTree = () => {
    if (!shown.current) return;
    const scope = { ...view, context: kube.context, namespace: kube.namespace };
    const text = treeText(shown.current, scope, workers.cells);
    call('clipboard_write_text', { text }).then(
      () => setNotice(tr('kube.kubeTreeScreen.treeCopiedSuccessfully')),
      (e: unknown) => setNotice(errorText(e)),
    );
  };

  const handle = (action: PodAction, item: PodView, at?: MenuPoint): void => {
    switch (action) {
      case 'logs':
        return showPanel(item, 'logs');
      case 'events':
        return showPanel(item, 'events');
      case 'detail':
        return showPanel(item, detailTab(item.problem));
      case 'shell':
        return void openShell({ namespace: item.pod.namespace, name: item.pod.name }, at);
      case 'menu':
        return setMenu({
          at: at ?? { x: 0, y: 0 },
          items: [
            {
              label: tr('kube.kubeTreeScreen.logs'),
              shortcut: 'Enter',
              run: () => handle('logs', item),
            },
            {
              label: tr('kube.kubeTreeScreen.shell'),
              shortcut: 's',
              run: () => handle('shell', item, at),
            },
            {
              label: tr('kube.kubeTreeScreen.event'),
              shortcut: 'e',
              run: () => handle('events', item),
            },
            { label: tr('kube.kubeTreeScreen.details'), run: () => handle('detail', item) },
            { label: tr('kube.kubeTreeScreen.runtime'), run: () => showPanel(item, 'runtime') },
            {
              label: tr('kube.kubeTreeScreen.addToRealTimeLogs'),
              separated: true,
              run: () =>
                watchLogs({ kind: 'pod', value: `${item.pod.namespace}/${item.pod.name}` }),
            },
            {
              label: tr('kube.kubeTreeScreen.logSearch'),
              run: () =>
                searchLogs({ kind: 'pod', value: `${item.pod.namespace}/${item.pod.name}` }),
            },
            {
              label: tr('kube.treeRowMenu.portForwarding'),
              run: () =>
                setForwardTarget({
                  namespace: item.pod.namespace,
                  kind: 'pod',
                  name: item.pod.name,
                }),
            },
            ...(ask && item.problem
              ? [{ label: tr('kube.useAgentAsk.askTheAgent'), run: () => askAbout(item) }]
              : []),
            { label: tr('kube.kubeTreeScreen.copyVisibleTree'), separated: true, run: copyTree },
            actionItem(planDelete(item.pod), blocked, setPlan),
          ],
        });
    }
  };
  const rowMenu = (row: TreeRow, request: RowRequest): void => {
    if (request.kind === 'detail') {
      const object = objectOfRow(row);
      if (object) showObject(object, request.tab);
      return;
    }
    const found = treeRowMenu(row, {
      nodes: store.nodes.data,
      services: store.services.data,
      handoff,
      profileId: local ? null : session,
      blocked,
      ask: setPlan,
      watchLogs,
      searchLogs,
      copyTree,
      openPort: setForwardTarget,
      openDetail: showObject,
    });
    if (found) setMenu({ ...found, at: request.at ?? { x: 0, y: 0 } });
  };
  // The tree is memoized and redraws only for new data, so it gets one function for its lifetime.
  const latest = useRef({ handle, rowMenu });
  useLayoutEffect(() => {
    latest.current = { handle, rowMenu };
  });
  const onPod = useCallback(
    (action: PodAction, item: PodView, at?: MenuPoint) => latest.current.handle(action, item, at),
    [],
  );
  const onRow = useCallback(
    (row: TreeRow, request: RowRequest) => latest.current.rowMenu(row, request),
    [],
  );
  const closePanel = useCallback(() => {
    setPanel(null);
    setExpanded(false);
    setFocusSignal((n) => n + 1);
  }, [setPanel]);

  const panelStyle = expanded ? undefined : { width: panelWidthStyle(width) };
  const toggleExpanded = () => setExpanded((now) => !now);
  return (
    <div className="kube-tree-screen">
      {notice && (
        <div className="kube-notice" role="alert">
          <span>{notice}</span>
          <button aria-label={tr('kube.kubeTreeScreen.closeGuide')} onClick={() => setNotice('')}>
            ×
          </button>
        </div>
      )}
      <div className={`kube-split ${expanded && panel ? 'expanded' : ''}`}>
        <KubeTree
          store={store}
          session={session}
          focused={focused}
          view={view}
          setView={setView}
          onPod={onPod}
          onRow={onRow}
          panelOpen={panel !== null}
          closePanel={closePanel}
          focusPod={focusPod}
          focusSignal={focusSignal}
          shown={shown}
        />
        {panel && (
          <>
            <ResizeHandle
              value={width}
              min={PANEL_MIN_WIDTH}
              max={PANEL_MAX_WIDTH}
              reverse
              onChange={change}
              onReset={() => change(PANEL_DEFAULT_WIDTH)}
              label={tr('kube.kubeTreeScreen.logPanelSize')}
            />
            {panel.kind === 'pod' && (
              <KubePodPanel
                key={`${panel.pod.namespace}/${panel.pod.name}`}
                connectionId={connectionId}
                kube={kube}
                session={session}
                target={panel.pod}
                store={store}
                style={panelStyle}
                setTab={(tab) =>
                  setPanel((now) =>
                    now?.kind === 'pod' ? { ...now, pod: { ...now.pod, tab } } : now,
                  )
                }
                close={closePanel}
                openTerminal={openTerminal}
                expanded={expanded}
                toggleExpanded={toggleExpanded}
                watchPod={(pod) =>
                  watchLogs({ kind: 'pod', value: `${pod.namespace}/${pod.name}` })
                }
              />
            )}
            {panel.kind === 'object' && (
              <KubeObjectPanel
                key={`${panel.object.kind}/${panel.object.namespace}/${panel.object.name}`}
                connectionId={connectionId}
                kube={kube}
                target={panel.object}
                store={store}
                style={panelStyle}
                setTab={(tab) =>
                  setPanel((now) =>
                    now?.kind === 'object' ? { ...now, object: { ...now.object, tab } } : now,
                  )
                }
                close={closePanel}
                openPod={(row) => {
                  const problem = podRowHealth(row) !== 'ok';
                  setPanel(podPanelState(row, detailTab(problem), problem));
                  // The link that had focus is gone with its panel: the tree takes it, so Esc works.
                  setFocusSignal((n) => n + 1);
                }}
                expanded={expanded}
                toggleExpanded={toggleExpanded}
              />
            )}
          </>
        )}
      </div>
      {menu && (
        <ContextMenu
          label={menu.label ?? tr('kube.kubeTreeScreen.podMenu')}
          at={menu.at}
          items={menu.items}
          close={() => setMenu(null)}
        />
      )}
      {forwardTarget && (
        <PortForwardDialog
          target={forwardTarget}
          connectionId={connectionId}
          kube={kube}
          forwards={forwards}
          close={() => {
            setForwardTarget(null);
            setFocusSignal((n) => n + 1);
          }}
        />
      )}
      {plan && (
        <KubeActionDialog
          plan={plan}
          connectionId={connectionId}
          context={kube.context}
          close={() => {
            setPlan(null);
            operate.reload();
          }}
          done={(finished) => {
            setPlan(null);
            setNotice(finished.done);
            operate.reload();
          }}
        />
      )}
    </div>
  );
}
