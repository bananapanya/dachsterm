import { invalid, words } from './curlWords';
export { isCurl } from './curlWords';
import {
  effectiveAuth,
  inheritedRows,
  privateField,
  publicXml,
  queryRows,
  urlWithPathParams,
  encodePathTemplate,
  type Auth,
  type RequestBody,
  type RequestData,
  type Row,
  type Snapshot,
} from '../request/model';

const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";
const template = (value: string) => /^(?:(?:Basic|Bearer)\s+)?\{\{[^{}]+\}\}$/i.test(value);

export function scrub(name: string, value: string, issues: string[], customKey?: string) {
  if (
    !value ||
    (!privateField(name) && name.toLowerCase() !== customKey?.toLowerCase()) ||
    template(value)
  )
    return value;
  issues.push(name);
  const prefix = value.match(/^(Bearer |Basic )/i)?.[0] ?? '';
  return prefix + '{{' + name.replace(/[^\w-]+/g, '_') + '}}';
}
export function safeUrl(url: string, issues: string[], customKey?: string) {
  if (/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*@/i.test(url)) invalid();
  return url.replace(
    /([?&])([^=&#]+)=([^&#]*)/g,
    (whole, join: string, key: string, value: string) => {
      const decoded = new URLSearchParams(key + '=' + value).entries().next().value;
      if (!decoded) return whole;
      const safe = scrub(decoded[0], decoded[1], issues, customKey);
      return safe === decoded[1] ? whole : join + key + '=' + safe;
    },
  );
}
export function safeBody(body: RequestBody, issues: string[]): RequestBody {
  if (body.type === 'xml' && body.text) {
    const text = publicXml(body.text);
    if (text !== body.text) {
      issues.push('secret');
      return { ...body, text };
    }
  }
  if (body.rows)
    return {
      ...body,
      rows: body.rows.map((r) => ({ ...r, value: scrub(r.name, r.value, issues) })),
    };
  if (body.type === 'json' && body.text) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(body.text);
    } catch {
      return body;
    }
    const before = issues.length;
    const text = JSON.stringify(
      parsed,
      (k, v: unknown) => (typeof v === 'string' ? scrub(k, v, issues) : v),
      2,
    );
    if (issues.length !== before) return { ...body, text };
  }
  return body;
}

export function parseCurl(text: string) {
  const args = words(text);
  let url = '',
    method = '',
    get = false,
    end = false,
    formEncoded = false;
  const data: string[] = [],
    headers: Row[] = [],
    parts: Row[] = [],
    issues: string[] = [],
    omitted: string[] = [];
  const settings: RequestData['settings'] = { followRedirects: false };
  let auth: Auth = { type: 'none' },
    body: RequestBody = { type: 'none' };
  let digest = false;
  function addUrl(value: string) {
    if (url || !value) invalid();
    url = value;
  }
  function header(name: string, value: string) {
    headers.push({ name, value: scrub(name, value, issues) });
  }
  const seconds = (text: string) => {
    const ms = Math.round(Number(text) * 1000);
    return Number.isFinite(ms) && ms > 0 ? Math.min(ms, 600_000) : invalid();
  };
  for (let i = 0; i < args.length; i++) {
    let arg = args[i];
    if (end || !arg.startsWith('-')) {
      addUrl(arg);
      continue;
    }
    // `-sSL` is three switches written as one word.
    if (/^-[sSvLkGIifN#g]{2,}$/.test(arg)) {
      args.splice(i, 1, ...Array.from(arg.slice(1), (flag) => '-' + flag));
      arg = args[i];
    }
    const inline = /^(--[\w.-]+)=(.*)$/s.exec(arg) ?? /^(-[XHdFubAemowx])(.+)$/s.exec(arg);
    const option = inline?.[1] ?? arg;
    const value = () => inline?.[2] ?? args[++i] ?? invalid();
    switch (option) {
      case '--':
        end = true;
        break;
      // These change only what the command prints.
      case '-s':
      case '--silent':
      case '-S':
      case '--show-error':
      case '-v':
      case '--verbose':
      case '-i':
      case '--include':
      case '-f':
      case '--fail':
      case '--fail-with-body':
      case '-N':
      case '--no-buffer':
      case '-#':
      case '--progress-bar':
      case '--no-progress-meter':
      case '-g':
      case '--globoff':
      case '--http2':
        break;
      case '-o':
      case '--output':
      case '-w':
      case '--write-out':
        value();
        break;
      case '--compressed':
        omitted.push(option);
        break;
      // Reported and left out: the request is still the same request without them.
      case '-x':
      case '--proxy':
      case '-U':
      case '--proxy-user':
      case '--cacert':
      case '-E':
      case '--cert':
      case '--key':
      case '--resolve':
      case '--connect-to':
      case '-c':
      case '--cookie-jar':
      case '--retry':
      case '--retry-delay':
      case '--retry-max-time':
      case '--limit-rate':
        value();
        omitted.push(option);
        break;
      case '-m':
      case '--max-time':
        settings.timeoutMs = seconds(value());
        break;
      case '--connect-timeout':
        settings.connectTimeoutMs = seconds(value());
        break;
      case '--max-redirs': {
        const count = Number(value());
        if (!Number.isInteger(count) || count < 0) invalid();
        settings.maxRedirects = Math.min(count, 30);
        break;
      }
      case '--http1.1':
      case '--http1.0':
        settings.httpVersion = 'http1';
        break;
      case '-A':
      case '--user-agent':
        header('User-Agent', value());
        break;
      case '-e':
      case '--referer':
        header('Referer', value());
        break;
      case '-L':
      case '--location':
        settings.followRedirects = true;
        break;
      case '-k':
      case '--insecure':
        settings.verifyTls = false;
        break;
      case '-G':
      case '--get':
        get = true;
        break;
      case '-I':
      case '--head':
        method = 'HEAD';
        break;
      case '--url':
        addUrl(value());
        break;
      case '-X':
      case '--request':
        method = value();
        break;
      case '-H':
      case '--header': {
        const h = value(),
          split = h.indexOf(':');
        if (split <= 0) invalid();
        header(h.slice(0, split).trim(), h.slice(split + 1).trim());
        break;
      }
      case '--digest':
        digest = true;
        break;
      case '--basic':
        digest = false;
        break;
      case '-u':
      case '--user': {
        const user = value();
        const colon = user.indexOf(':');
        auth = {
          type: 'basic',
          username: user.split(':')[0],
          secret:
            scrub('password', colon < 0 ? '' : user.slice(colon + 1), issues) || '{{password}}',
        };
        break;
      }
      case '-b':
      case '--cookie':
        header('Cookie', value());
        break;
      case '--oauth2-bearer':
        auth = { type: 'bearer', secret: scrub('token', value(), issues) };
        break;
      case '--json':
        header('Content-Type', 'application/json');
        header('Accept', 'application/json');
        {
          const v = value();
          if (v.startsWith('@')) invalid();
          data.push(v);
        }
        break;
      case '--data-urlencode': {
        const field = value(),
          split = field.indexOf('=');
        if (split < 0) invalid();
        data.push(field.slice(0, split + 1) + encodeURIComponent(field.slice(split + 1)));
        formEncoded = true;
        break;
      }
      case '-d':
      case '--data':
      case '--data-ascii':
      case '--data-binary':
      case '--data-raw': {
        const v = value();
        if (option !== '--data-raw' && v.startsWith('@')) {
          if (data.length || body.type !== 'none') invalid();
          body = { type: 'binary', source: v.slice(1) };
        } else data.push(v);
        break;
      }
      case '--form-string':
      case '-F':
      case '--form': {
        const field = value(),
          split = field.indexOf('=');
        if (split <= 0) invalid();
        const name = field.slice(0, split),
          v = field.slice(split + 1);
        if (
          option !== '--form-string' &&
          (v.startsWith('<') || (v.startsWith('@') && v.includes(';')))
        )
          invalid();
        parts.push(
          option !== '--form-string' && v.startsWith('@')
            ? { name, value: '', file: v.slice(1) }
            : { name, value: v },
        );
        break;
      }
      default:
        invalid();
    }
  }
  if (
    !url ||
    (parts.length && data.length) ||
    (body.type === 'binary' && (parts.length || data.length || get))
  )
    invalid();
  if (!/^(https?:\/\/|\{\{)/i.test(url)) invalid();
  if (digest && auth.type === 'basic') auth = { ...auth, type: 'digest' };
  if (get && data.length) {
    const hash = url.indexOf('#'),
      base = hash < 0 ? url : url.slice(0, hash);
    url =
      base + (base.includes('?') ? '&' : '?') + data.join('&') + (hash < 0 ? '' : url.slice(hash));
  } else if (parts.length) body = { type: 'multipart', rows: parts };
  else if (data.length) {
    const mime =
      headers.find((h) => h.name.toLowerCase() === 'content-type')?.value ??
      'application/x-www-form-urlencoded';
    const raw = data.join('&');
    if (
      formEncoded ||
      (/x-www-form-urlencoded/i.test(mime) && new URLSearchParams(raw).toString() === raw)
    )
      body = {
        type: 'form',
        rows: Array.from(new URLSearchParams(raw), ([name, value]) => ({ name, value })),
      };
    else {
      body = { type: /json/i.test(mime) ? 'json' : /xml/i.test(mime) ? 'xml' : 'text', text: raw };
      if (!headers.some((h) => h.name.toLowerCase() === 'content-type'))
        header('Content-Type', mime);
    }
  }
  url = safeUrl(url, issues);
  const document: RequestData = {
    name: 'curl',
    url,
    method: method || (body.type === 'none' ? 'GET' : 'POST'),
    auth,
    headers,
    params: queryRows(url),
    body: safeBody(body, issues),
    settings,
  };
  return { document, issues, omitted };
}

export function exportCurl(
  doc: RequestData,
  base: Snapshot,
  temporarySecret: string,
  collectionVerifyTls = true,
) {
  const issues: string[] = [];
  // `-X HEAD` makes the command wait for a body that never comes.
  const args =
    doc.method.toUpperCase() === 'HEAD' ? ['curl', '-I'] : ['curl', '-X', quote(doc.method)];
  const auth = effectiveAuth(doc, base.inheritedAuth);
  const customKey = auth.type === 'apiKey' ? auth.name : undefined;
  const pathUrl = urlWithPathParams(doc.url, (name) => {
    const raw = doc.pathParams?.[name];
    if (!raw) return '{{' + name + '}}';
    const masked = scrub(name, raw, issues, customKey);
    return encodePathTemplate(
      temporarySecret ? masked.replaceAll(temporarySecret, '{{credential}}') : masked,
    );
  });
  let url = safeUrl(pathUrl, issues, customKey);
  const credential = auth.secret ?? auth.token ?? auth.password ?? auth.value ?? '';
  const reference = template(credential) ? credential : '{{credential}}';
  const addHeader = (name: string, value: string) =>
    args.push('-H', quote(name + ': ' + scrub(name, value, issues, customKey)));
  const headers = [...inheritedRows(doc.headers, base.inheritedHeaders), ...(doc.headers ?? [])];
  for (const h of headers) {
    if (h.name && h.enabled !== false) addHeader(h.name, h.value);
  }
  if (auth.type === 'digest') args.push('--digest');
  if (auth.type === 'basic' || auth.type === 'digest')
    args.push('-u', quote((auth.username ?? '') + ':' + reference));
  if (auth.type === 'oauth2') addHeader('Authorization', 'Bearer {{access_token}}');
  if (auth.type === 'bearer') addHeader('Authorization', 'Bearer ' + reference);
  if (auth.type === 'apiKey' && auth.name) {
    if (auth.location === 'query') {
      const index = url.indexOf('#'),
        baseUrl = index < 0 ? url : url.slice(0, index);
      url =
        baseUrl +
        (baseUrl.includes('?') ? '&' : '?') +
        encodeURIComponent(auth.name) +
        '=' +
        reference +
        (index < 0 ? '' : url.slice(index));
    } else addHeader(auth.name, reference);
  }
  if (doc.settings?.followRedirects !== false) args.push('-L');
  if (!(doc.settings?.verifyTls ?? collectionVerifyTls)) args.push('-k');
  const body = safeBody(doc.body ?? { type: 'none' }, issues);
  if (body.type === 'binary') args.push('--data-binary', quote('@' + (body.source ?? '')));
  if (body.type === 'form' || body.type === 'multipart') {
    for (const r of body.rows ?? []) {
      if (!r.name || r.enabled === false) continue;
      const file = body.type === 'multipart' && r.file;
      args.push(
        file ? '-F' : body.type === 'multipart' ? '--form-string' : '--data-urlencode',
        quote(r.name + '=' + (file ? '@' + file : r.value)),
      );
    }
  } else if (body.text !== undefined) {
    // Name the type this app sends; without one the command would send a form type.
    if (!headers.some((h) => h.enabled !== false && h.name.toLowerCase() === 'content-type'))
      addHeader(
        'Content-Type',
        body.type === 'json' || body.type === 'xml'
          ? 'application/' + body.type
          : 'text/plain; charset=utf-8',
      );
    args.push('--data-raw', quote(body.text));
  }
  const command = [...args, '--', quote(url)].join(' ');
  return temporarySecret
    ? command
        .replaceAll(temporarySecret, '••••')
        .replaceAll(quote(temporarySecret).slice(1, -1), '••••')
    : command;
}
