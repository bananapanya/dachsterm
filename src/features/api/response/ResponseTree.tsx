import { useMemo, useRef, useState, useLayoutEffect } from 'react';
import {
  anchorBelow,
  ContextMenu,
  isMenuKey,
  type MenuRequest,
} from '../../../components/ContextMenu';
import { useTranslation } from '../../../lib/i18n';
import type { Json } from './responseModel';
import { jsonMatches, jsonKey, parseXml, xmlPath } from './responseModel';

type TreeValue = Json | Node;
type Branch = { count: number; child: (index: number) => Row };
type Row = { label: string; path: string; summary: string; value: () => string; children?: Branch };
function sliceBranch(row: Row, branch: Branch, start: number, end: number): Branch {
  if (end - start <= 100) return { count: end - start, child: (i) => branch.child(start + i) };
  const page = 100 ** (Math.ceil(Math.log10(end - start) / 2) - 1);
  return {
    count: Math.ceil((end - start) / page),
    child: (index) => {
      const from = start + index * page,
        to = Math.min(end, from + page);
      return {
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
    value: () =>
      value instanceof Node ? new XMLSerializer().serializeToString(value) : JSON.stringify(value),
  };
  let branch: Branch;
  if (value instanceof Element) {
    // Ignore formatting-only text between elements.
    const children = [
      ...Array.from(value.attributes),
      ...Array.from(value.childNodes).filter((n) => n.nodeType === 1 || n.textContent?.trim()),
    ];
    row.summary = '<' + value.tagName + '>';
    const occurrences = new Map<string, number>();
    const paths = children.map((child) => {
      if (child.nodeType === 2) return path + '/@' + child.nodeName;
      const name = child.nodeType === 1 ? child.nodeName : 'text()';
      const index = (occurrences.get(name) ?? 0) + 1;
      occurrences.set(name, index);
      return path + '/' + name + '[' + index + ']';
    });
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
function roots(source: string, xml: boolean, filter: string) {
  if (xml) {
    const doc = parseXml(source);
    return (filter ? xmlPath(doc, filter) : [doc.documentElement]).map((node, i) =>
      treeRow(
        '',
        filter ? '(' + filter + ')[' + (i + 1) + ']' : '/' + doc.documentElement.nodeName,
        node,
      ),
    );
  }
  const root: Json = JSON.parse(source);
  if (filter) {
    const matches = jsonMatches(root, filter);
    if (matches.length <= 100)
      return matches.map((match) => treeRow(match.path, match.path, match.value));
    const group: Row = {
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
export function ResponseTree({
  source,
  xml,
  filter,
}: {
  source: string;
  xml: boolean;
  filter: string;
}) {
  const t = useTranslation();
  const [depth, setDepth] = useState(1);
  const [overrides, setOverrides] = useState(new Map<string, boolean>());
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const [error, setError] = useState(false);
  const [scroll, setScroll] = useState(0);
  const [height, setHeight] = useState(300);
  const host = useRef<HTMLDivElement>(null);
  const parsed = useMemo(() => {
    try {
      return roots(source, xml, filter.trim());
    } catch {
      return null;
    }
  }, [source, xml, filter]);
  const rows = useMemo(() => {
    const list: { row: Row; level: number; open: boolean }[] = [];
    const visit = (row: Row, level: number) => {
      const open = !!row.children && (overrides.get(row.path) ?? level < depth);
      list.push({ row, level, open });
      if (open && row.children)
        for (let i = 0; i < row.children.count; i++) visit(row.children.child(i), level + 1);
    };
    parsed?.forEach((r) => visit(r, 0));
    return list;
  }, [parsed, overrides, depth]);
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
      ],
    });
  }
  if (parsed?.length === 0) return <p role="status">{t('api.noMatches')}</p>;
  if (!parsed) return <p role="alert">{t('api.invalidFilterBody')}</p>;
  return (
    <>
      <label className="api-depth">
        {t('api.depth')}{' '}
        <select
          value={depth}
          onChange={(e) => {
            setDepth(Number(e.target.value));
            setOverrides(new Map());
          }}
        >
          {[0, 1, 2, 3].map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
      </label>
      {error && <span role="alert">{t('api.copyFailed')}</span>}
      <div
        ref={host}
        className="api-result-tree"
        onScroll={(e) => setScroll(e.currentTarget.scrollTop)}
        role="tree"
        aria-label={t('api.pretty')}
      >
        <div style={{ height: rows.length * 24, position: 'relative' }}>
          {rows.slice(first, first + Math.ceil(height / 24) + 8).map(({ row, level, open }, i) => (
            <button
              type="button"
              role="treeitem"
              aria-level={level + 1}
              aria-expanded={row.children ? open : undefined}
              key={row.path}
              style={{
                top: (first + i) * 24,
                paddingInlineStart: `calc(var(--space-sm) + ${level} * var(--space-md))`,
              }}
              title={row.path}
              onClick={() => row.children && toggle(row.path, open)}
              onContextMenu={(e) => {
                e.preventDefault();
                copyMenu(row, { x: e.clientX, y: e.clientY });
              }}
              onKeyDown={(e) => {
                if (isMenuKey(e)) {
                  e.preventDefault();
                  copyMenu(row, anchorBelow(e.currentTarget));
                }
              }}
            >
              <span>{row.children ? (open ? '▾' : '▸') : ''}</span>{' '}
              {row.label && <b>{row.label} </b>}
              {row.summary}
            </button>
          ))}
        </div>
      </div>
      {menu && <ContextMenu {...menu} close={() => setMenu(null)} label={t('api.pretty')} />}
    </>
  );
}
