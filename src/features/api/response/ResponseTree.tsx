import { useMemo, useRef, useState, useLayoutEffect } from 'react';
import {
  anchorBelow,
  ContextMenu,
  isMenuKey,
  type MenuRequest,
} from '../../../components/ContextMenu';
import { useTranslation } from '../../../lib/i18n';
import type { AddCheck, AddExtraction } from './types';
import type { Json } from './responseModel';
import { jsonMatches, jsonKey, parseXml, xmlPath } from './responseModel';

type TreeValue = Json | Node;
type Branch = { count: number; child: (index: number) => Row };
type Row = {
  virtual?: boolean;
  label: string;
  path: string;
  summary: string;
  value: () => string;
  assertion?: () => string;
  children?: Branch;
};
function sliceBranch(row: Row, branch: Branch, start: number, end: number): Branch {
  if (end - start <= 100) return { count: end - start, child: (i) => branch.child(start + i) };
  const page = 100 ** (Math.ceil(Math.log10(end - start) / 2) - 1);
  return {
    count: Math.ceil((end - start) / page),
    child: (index) => {
      const from = start + index * page,
        to = Math.min(end, from + page);
      return {
        virtual: true,
        label: `[${from}…${to - 1}]`,
        path: row.path + '#' + from + '-' + to,
        summary: '',
        value: () => '',
        children: sliceBranch(row, branch, from, to),
      };
    },
  };
}
function treeRow(label: string, path: string, value: TreeValue): Row {
  const row: Row = {
    label,
    path,
    summary: '',
    assertion: () =>
      value instanceof Node
        ? (value.textContent ?? value.nodeValue ?? '')
        : typeof value === 'string'
          ? value
          : JSON.stringify(value),
    value: () =>
      value instanceof Node ? new XMLSerializer().serializeToString(value) : JSON.stringify(value),
  };
  let branch: Branch;
  if (value instanceof Element) {
    // Ignore formatting-only text between elements.
    const children: Node[] = Array.from(value.attributes);
    const paths = children.map((attr) => path + '/@' + attr.nodeName);
    row.summary = '<' + value.tagName + '>';
    const occurrences = new Map<string, number>();
    for (const child of value.childNodes) {
      const text = child.nodeType === Node.TEXT_NODE || child.nodeType === Node.CDATA_SECTION_NODE;
      if (!text && child.nodeType !== Node.ELEMENT_NODE) continue;
      const name = text ? 'text()' : child.nodeName;
      const index = (occurrences.get(name) ?? 0) + 1;
      occurrences.set(name, index);
      if (text && !child.textContent?.trim()) continue;
      children.push(child);
      paths.push(path + '/' + name + '[' + index + ']');
    }
    branch = { count: children.length, child: (i) => treeRow('', paths[i], children[i]) };
  } else if (value instanceof Node) {
    row.summary =
      value.nodeType === 2
        ? value.nodeName + '="' + value.nodeValue + '"'
        : (value.nodeValue ?? '');
    return row;
  } else if (value !== null && typeof value === 'object') {
    const array = Array.isArray(value);
    const keys = array ? null : Object.keys(value);
    const count = keys?.length ?? (value as Json[]).length;
    row.summary = array ? `[${count}]` : `{${count}}`;
    branch = {
      count,
      child: (i) => {
        const key = keys?.[i] ?? String(i);
        return treeRow(
          key,
          array ? path + '[' + i + ']' : jsonKey(path, key),
          (value as Record<string, Json>)[key],
        );
      },
    };
  } else {
    row.summary = JSON.stringify(value);
    return row;
  }
  if (branch.count) row.children = sliceBranch(row, branch, 0, branch.count);
  return row;
}
function absolutePath(node: Node): string {
  if (node instanceof Attr) return absolutePath(node.ownerElement!) + '/@' + node.name;
  const parent = node.parentElement;
  if (!parent) return node instanceof Document ? '/' : '/' + node.nodeName;
  const isText = node.nodeType === Node.TEXT_NODE || node.nodeType === Node.CDATA_SECTION_NODE;
  const siblings = Array.from(parent.childNodes).filter((n) =>
    isText
      ? n.nodeType === Node.TEXT_NODE || n.nodeType === Node.CDATA_SECTION_NODE
      : n.nodeName === node.nodeName,
  );
  return (
    absolutePath(parent) +
    '/' +
    (isText ? 'text()' : node.nodeName) +
    '[' +
    (siblings.indexOf(node as ChildNode) + 1) +
    ']'
  );
}
function roots(source: string, xml: boolean, filter: string) {
  if (xml) {
    const doc = parseXml(source);
    return (filter ? xmlPath(doc, filter) : [doc.documentElement]).map((node) =>
      node instanceof Node
        ? treeRow('', absolutePath(node), node)
        : { ...treeRow('', filter, node), virtual: true },
    );
  }
  const root: Json = JSON.parse(source);
  if (filter) {
    const matches = jsonMatches(root, filter);
    if (matches.length <= 100)
      return matches.map((match) => treeRow(match.path, match.path, match.value));
    const group: Row = {
      virtual: true,
      label: filter,
      path: '',
      summary: '[' + matches.length + ']',
      value: () => JSON.stringify(matches.map((m) => m.value)),
    };
    group.children = sliceBranch(
      group,
      {
        count: matches.length,
        child: (i) => treeRow(matches[i].path, matches[i].path, matches[i].value),
      },
      0,
      matches.length,
    );
    return [group];
  }
  return [treeRow('', '$', root)];
}
function automaticExpansion(roots: Row[]) {
  const expanded = new Set<string>();
  const pending = roots.map((row) => ({ row, level: 0 }));
  // Count visible rows before opening each level so a wide branch cannot expand the whole document.
  for (let i = 0; i < pending.length; i++) {
    const { row, level } = pending[i];
    if (!row.children || level >= 6 || pending.length + row.children.count > 100) continue;
    expanded.add(row.path);
    for (let j = 0; j < row.children.count; j++)
      pending.push({ row: row.children.child(j), level: level + 1 });
  }
  return expanded;
}
export function ResponseTree({
  depth,
  source,
  xml,
  filter,
  onCheck,
  onExtract,
}: {
  depth: string;
  source: string;
  xml: boolean;
  filter: string;
  onCheck?: AddCheck;
  onExtract?: AddExtraction;
}) {
  const t = useTranslation();
  const [overrides, setOverrides] = useState(new Map<string, boolean>());
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const [error, setError] = useState(false);
  const [scroll, setScroll] = useState(0);
  const [height, setHeight] = useState(300);
  const host = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<string | null>(null);
  const pendingFocus = useRef<number | null>(null);
  const parsed = useMemo(() => {
    try {
      return roots(source, xml, filter.trim());
    } catch {
      return null;
    }
  }, [source, xml, filter]);
  const automatic = useMemo(() => automaticExpansion(parsed ?? []), [parsed]);
  const rows = useMemo(() => {
    const list: { row: Row; level: number; open: boolean }[] = [];
    const visit = (row: Row, level: number) => {
      const open =
        !!row.children &&
        (overrides.get(row.path) ??
          (depth === 'auto' ? automatic.has(row.path) : level < Number(depth)));
      list.push({ row, level, open });
      if (open && row.children)
        for (let i = 0; i < row.children.count; i++) visit(row.children.child(i), level + 1);
    };
    parsed?.forEach((r) => visit(r, 0));
    return list;
  }, [parsed, overrides, depth, automatic]);
  useLayoutEffect(() => {
    const element = host.current;
    if (!element) return;
    const measure = () => setHeight(element.clientHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [parsed]);
  const first = Math.min(Math.max(0, Math.floor(scroll / 24) - 4), Math.max(0, rows.length - 1));
  const visible = rows.slice(first, first + Math.ceil(height / 24) + 8);
  const tabStop = visible.some(({ row }) => row.path === active) ? active : visible[0]?.row.path;
  function focusRow(index: number) {
    const element = host.current;
    if (!element || !rows[index]) return;
    const top = index * 24;
    if (top < element.scrollTop) element.scrollTop = top;
    else if (top + 24 > element.scrollTop + element.clientHeight)
      element.scrollTop = top + 24 - element.clientHeight;
    pendingFocus.current = index;
    setScroll(element.scrollTop);
    setActive(rows[index].row.path);
  }
  useLayoutEffect(() => {
    if (pendingFocus.current === null) return;
    const target = host.current?.querySelector<HTMLButtonElement>(
      `[data-index="${pendingFocus.current}"]`,
    );
    if (target) {
      target.focus({ preventScroll: true });
      pendingFocus.current = null;
    }
  }, [active, first, rows]);
  const toggle = (path: string, open: boolean) =>
    setOverrides((old) => new Map(old).set(path, !open));
  function copyMenu(row: Row, at: { x: number; y: number }) {
    const copy = (value: string) =>
      void navigator.clipboard.writeText(value).catch(() => setError(true));
    setMenu({
      at,
      items: [
        { label: t('api.copyValue'), run: () => copy(row.value()) },
        { label: t('api.copyPath'), run: () => copy(row.path) },
        ...(onCheck && !row.virtual
          ? [
              {
                label: t('api.check.addFromValue'),
                run: () => onCheck(xml ? 'xPath' : 'jsonPath', row.path, row.assertion?.() ?? null),
              },
            ]
          : []),
        ...(onExtract && !row.virtual
          ? [
              {
                label: t('api.vars.saveAsVariable'),
                run: () => onExtract(xml ? 'xPath' : 'jsonPath', row.path, row.label || ''),
              },
            ]
          : []),
      ],
    });
  }
  if (parsed?.length === 0) return <p role="status">{t('api.noMatches')}</p>;
  if (!parsed) return <p role="alert">{t('api.invalidFilterBody')}</p>;
  return (
    <>
      {error && <span role="alert">{t('api.copyFailed')}</span>}
      <div
        ref={host}
        className="api-result-tree"
        onScroll={(e) => setScroll(e.currentTarget.scrollTop)}
        role="tree"
        aria-label={t('api.pretty')}
      >
        <div style={{ height: rows.length * 24, position: 'relative' }}>
          {visible.map(({ row, level, open }, i) => (
            <button
              type="button"
              role="treeitem"
              aria-level={level + 1}
              aria-expanded={row.children ? open : undefined}
              data-index={first + i}
              tabIndex={row.path === tabStop ? 0 : -1}
              key={row.path}
              style={{
                top: (first + i) * 24,
                paddingInlineStart: `calc(var(--space-sm) + ${level} * var(--space-md))`,
              }}
              title={row.path}
              onFocus={() => setActive(row.path)}
              onClick={() => row.children && toggle(row.path, open)}
              onContextMenu={(e) => {
                e.preventDefault();
                copyMenu(row, { x: e.clientX, y: e.clientY });
              }}
              onKeyDown={(e) => {
                if (isMenuKey(e)) {
                  e.preventDefault();
                  copyMenu(row, anchorBelow(e.currentTarget));
                  return;
                }
                const index = first + i;
                switch (e.key) {
                  case 'ArrowDown':
                    focusRow(index + 1);
                    break;
                  case 'ArrowUp':
                    focusRow(index - 1);
                    break;
                  case 'Home':
                    focusRow(0);
                    break;
                  case 'End':
                    focusRow(rows.length - 1);
                    break;
                  case 'ArrowRight':
                    if (open) focusRow(index + 1);
                    else if (row.children) toggle(row.path, open);
                    break;
                  case 'ArrowLeft':
                    if (open) toggle(row.path, open);
                    else {
                      let parent = index - 1;
                      while (parent >= 0 && rows[parent].level >= level) parent--;
                      focusRow(parent);
                    }
                    break;
                  default:
                    return;
                }
                e.preventDefault();
              }}
            >
              <span className="api-tree-disclosure" aria-hidden="true">
                {row.children ? (open ? '▾' : '▸') : ''}
              </span>
              {row.label && <b className="api-tree-key">{row.label} </b>}
              <span className="api-tree-value">{row.summary}</span>
            </button>
          ))}
        </div>
      </div>
      {menu && <ContextMenu {...menu} close={() => setMenu(null)} label={t('api.pretty')} />}
    </>
  );
}
