import type { BodyKind } from './model';

// Keep number tokens and duplicate object keys intact when adding whitespace to JSON.
function formatJson(text: string) {
  JSON.parse(text);
  const tokens = text.match(/"(?:\\[\s\S]|[^"\\])*"|[^\s,{}[\]:]+|[{},[\]:]/g) ?? [];
  let depth = 0;
  const output: string[] = [];
  for (const [i, token] of tokens.entries()) {
    const indent = () => '\n' + '  '.repeat(depth);
    if (token === '{' || token === '[') {
      output.push(token);
      depth++;
      if (depth > 128) throw new RangeError();
      if (tokens[i + 1] !== (token === '{' ? '}' : ']')) output.push(indent());
    } else if (token === '}' || token === ']') {
      depth--;
      if (tokens[i - 1] !== (token === '}' ? '{' : '[')) output.push(indent());
      output.push(token);
    } else if (token === ',') output.push(',', indent());
    else output.push(token === ':' ? ': ' : token);
  }
  return output.join('');
}
function formatXml(text: string) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length || doc.doctype) throw new Error();
  function indent(node: Element, depth: number) {
    if (depth > 64 || node.getAttribute('xml:space') === 'preserve') return;
    const children = Array.from(node.childNodes);
    if (
      !node.children.length ||
      children.some(
        (n) =>
          n.nodeType === Node.CDATA_SECTION_NODE ||
          (n.nodeType === Node.TEXT_NODE && n.textContent?.trim()),
      )
    )
      return;
    for (const child of children) {
      if (child.nodeType === Node.TEXT_NODE) node.removeChild(child);
      else {
        node.insertBefore(doc.createTextNode('\n' + '  '.repeat(depth + 1)), child);
        if (child.nodeType === Node.ELEMENT_NODE) indent(child as Element, depth + 1);
      }
    }
    node.append(doc.createTextNode('\n' + '  '.repeat(depth)));
  }
  indent(doc.documentElement, 0);
  const declaration = text.match(/^\s*(<\?xml\s[\s\S]*?\?>)/)?.[1];
  return (declaration ? declaration + '\n' : '') + new XMLSerializer().serializeToString(doc);
}
export function formatBody(type: BodyKind, text: string) {
  return type === 'json' ? formatJson(text) : formatXml(text);
}
