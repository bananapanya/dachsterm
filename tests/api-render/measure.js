// This classic script also runs from a file URL. The native driver passes the same function
// to the app's WebView2 or WKWebView. All input is generated locally before timing starts.
globalThis.measureApiRendering = async function measureApiRendering() {
  const clock = () => performance.now();
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const summary = (samples) => {
    const sorted = [...samples].sort((a, b) => a - b);
    const nearest = (fraction) =>
      Number(sorted[Math.ceil(sorted.length * fraction) - 1].toFixed(2));
    return { count: sorted.length, p50: nearest(0.5), p95: nearest(0.95), max: nearest(1) };
  };

  // Two rAF callbacks allow a rendering opportunity. They do not measure screen presentation.
  function frames() {
    return new Promise((resolve, reject) => {
      if (document.hidden) {
        reject(new Error('The measurement page is hidden.'));
        return;
      }
      const timeout = setTimeout(
        () => reject(new Error('No animation frame for 3 seconds.')),
        3000,
      );
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          clearTimeout(timeout);
          if (document.hidden) reject(new Error('The page became hidden during measurement.'));
          else resolve();
        }),
      );
    });
  }

  function makeJson() {
    const target = 10_000_000;
    const prefix = '{"entries":[';
    const suffix = '],"pad":""}';
    const record = (id) =>
      JSON.stringify({
        id: String(id).padStart(6, '0'),
        path: '/orders/items',
        status: 200,
        data: { label: 'sample', description: 'x'.repeat(96) },
      });
    const count = Math.floor((target - prefix.length - suffix.length + 1) / (record(0).length + 1));
    const records = Array.from({ length: count }, (_, index) => record(index)).join(',');
    const padding = target - (prefix.length + records.length + suffix.length);
    const json = prefix + records + '],"pad":"' + ' '.repeat(padding) + '"}';
    if (new TextEncoder().encode(json).length !== target) throw new Error('JSON size mismatch.');
    return { json, count, bytes: target };
  }

  const fixture = makeJson();
  const host = document.createElement('div');
  host.style.cssText =
    'position:fixed;inset:0;z-index:2147483647;background:white;color:black;overflow:auto';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
    <style>
      :host { font: 14px/20px monospace; }
      #tree { position:relative; overflow:auto; height:240px; }
      #rows { position:absolute; inset:0 0 auto; }
      #rows div { height:20px; white-space:pre; }
      #charts { display:flex; flex-wrap:wrap; }
      svg { width:150px; height:60px; }
      polyline { fill:none; stroke:currentColor; stroke-width:1; }
      table { border-collapse:collapse; }
      td { padding:0 6px; }
    </style>
    <section id="tree" aria-label="JSON entries"><div id="spacer"></div><div id="rows"></div></section>
    <section aria-label="Dashboard"><div id="charts"></div><table><tbody></tbody></table></section>
  `;
  document.body.append(host);
  try {
    const tree = root.querySelector('#tree');
    const rows = root.querySelector('#rows');
    const spacer = root.querySelector('#spacer');
    const rowHeight = 20;
    const visibleRows = Math.ceil(tree.clientHeight / rowHeight) + 1;
    if (!tree.clientHeight) throw new Error('Tree has no viewport.');
    const parse = [],
      firstView = [],
      jump = [],
      expand = [];
    let entries;
    function showRows(expandedIndex = -1) {
      const fields = expandedIndex < 0 ? [] : Object.entries(entries[expandedIndex]);
      spacer.style.height = (entries.length + fields.length) * rowHeight + 'px';
      const first = Math.floor(tree.scrollTop / rowHeight);
      rows.style.top = first * rowHeight + 'px';
      const fragment = document.createDocumentFragment();
      const end = Math.min(first + visibleRows, entries.length + fields.length);
      for (let row = first; row < end; row++) {
        const line = document.createElement('div');
        if (expandedIndex >= 0 && row > expandedIndex && row <= expandedIndex + fields.length) {
          const [key, value] = fields[row - expandedIndex - 1];
          line.textContent = '    ' + key + ': ' + (typeof value === 'object' ? '{…}' : value);
        } else {
          const index = expandedIndex >= 0 && row > expandedIndex ? row - fields.length : row;
          line.textContent =
            (index === expandedIndex ? '▾ ' : '▸ ') + index + ': ' + entries[index].id;
        }
        fragment.append(line);
      }
      rows.replaceChildren(fragment);
    }
    for (let sample = 0; sample < 5; sample++) {
      tree.scrollTop = 0;
      rows.replaceChildren();
      await frames();
      const start = clock();
      entries = JSON.parse(fixture.json).entries;
      parse.push(clock() - start);
      if (entries.length !== fixture.count) throw new Error('Record count mismatch.');
      showRows();
      await frames();
      firstView.push(clock() - start);
      const middle = Math.floor(entries.length / 2);
      const jumpStart = clock();
      tree.scrollTop = middle * rowHeight;
      showRows();
      await frames();
      jump.push(clock() - jumpStart);
      const expandStart = clock();
      showRows(middle);
      await frames();
      expand.push(clock() - expandStart);
      if (
        !rows.children[1]?.textContent.includes(entries[middle].id) ||
        Math.abs(rows.getBoundingClientRect().top - tree.getBoundingClientRect().top) > 1
      ) {
        throw new Error('Expanded record was not laid out at the scroll position.');
      }
    }

    const svgNamespace = 'http://www.w3.org/2000/svg';
    const lines = [];
    for (let chart = 0; chart < 5; chart++) {
      const svg = document.createElementNS(svgNamespace, 'svg');
      svg.setAttribute('viewBox', '0 0 120 60');
      for (let series = 0; series < 2; series++) {
        const line = document.createElementNS(svgNamespace, 'polyline');
        svg.append(line);
        lines.push(line);
      }
      root.querySelector('#charts').append(svg);
    }
    const tbody = root.querySelector('tbody');
    const cells = Array.from({ length: 12 }, () => {
      const row = tbody.insertRow();
      return Array.from({ length: 7 }, () => row.insertCell());
    });
    // Deterministic summaries stand in for IPC. Only formatting and drawing are timed.
    function updateDashboard(tick) {
      lines.forEach((line, index) => {
        const points = Array.from({ length: 120 }, (_, x) => {
          const y = Math.round(30 + 25 * Math.sin((x + tick) * 0.1 + index));
          return x + ',' + y;
        });
        line.setAttribute('points', points.join(' '));
      });
      cells.forEach((row, index) => {
        row.forEach((cell, column) => {
          cell.textContent = column ? String((tick + index + column) * 7) : 'request-' + index;
        });
      });
    }
    updateDashboard(0);
    await frames();
    if (!lines[0].getBoundingClientRect().width || !tbody.getBoundingClientRect().height) {
      throw new Error('Dashboard has no layout.');
    }
    const update = [],
      updateFrames = [],
      tickLateness = [];
    let missedDeadlines = 0;
    const epoch = clock();
    for (let tick = 1; tick <= 12; tick++) {
      const due = epoch + tick * 1000;
      await sleep(Math.max(0, due - clock()));
      const start = clock();
      tickLateness.push(start - due);
      updateDashboard(tick);
      update.push(clock() - start);
      await frames();
      const finished = clock();
      updateFrames.push(finished - start);
      if (finished >= due + 1000) missedDeadlines++;
    }
    return {
      userAgent: navigator.userAgent,
      viewport: [innerWidth, innerHeight],
      pixelRatio: devicePixelRatio,
      tree: {
        bytes: fixture.bytes,
        records: entries.length,
        mountedRows: rows.childElementCount,
        parseMs: summary(parse),
        parseToTwoFramesMs: summary(firstView),
        scrollToTwoFramesMs: summary(jump),
        expandToTwoFramesMs: summary(expand),
      },
      dashboard: {
        charts: 5,
        series: lines.length,
        pointsPerSeries: 120,
        tableRows: cells.length,
        tableColumns: cells[0].length,
        updateJsMs: summary(update),
        updateToTwoFramesMs: summary(updateFrames),
        tickLatenessMs: summary(tickLateness),
        missedDeadlines,
      },
    };
  } finally {
    host.remove();
  }
};
