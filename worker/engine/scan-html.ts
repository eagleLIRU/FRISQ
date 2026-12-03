/**
 * A small, fast, forgiving HTML tokenizer built for Workers Free's 10 ms CPU budget.
 *
 * It produces the open / text / close events the audit needs and nothing else: no tree, no entity tables (a short
 * named-entity list plus numeric references), no implied-end-tag logic. Every loop advances through the input
 * (indexOf / charCode scans, no backtracking regexes), so cost is linear in the document size and hostile markup
 * cannot make it super-linear. The output is plain strings; nothing here executes or interprets scripts.
 */

export interface HtmlHandlers {
  open(name: string, attrs: Record<string, string>): void;
  text(data: string): void;
  close(name: string): void;
}

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
/** Elements whose content is raw text up to the matching end tag. */
const RAW_TEXT = new Set(['script', 'style', 'textarea', 'title']);
const DECODE_RAW = new Set(['title', 'textarea']);

const MAX_ATTRS = 48;
const MAX_ATTR_VALUE = 4000;
const MAX_TAG_NAME = 40;

const NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', reg: '®', trade: '™', mdash: '—', ndash: '–', hellip: '…',
  laquo: '«', raquo: '»', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', bull: '•', middot: '·', euro: '€', pound: '£', yen: '¥', cent: '¢',
  deg: '°', times: '×', larr: '←', rarr: '→', hearts: '♥', check: '✓',
};
const ENTITY = /&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-zA-Z][a-zA-Z0-9]{1,8}));/g;

export function decodeEntities(s: string): string {
  if (s.indexOf('&') === -1) return s;
  return s.replace(ENTITY, (m: string, dec?: string, hex?: string, name?: string) => {
    if (name) return NAMED[name] ?? m;
    const cp = dec ? Number(dec) : parseInt(hex ?? '', 16);
    if (!Number.isFinite(cp) || cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return '�';
    return String.fromCodePoint(cp);
  });
}

const NAME_CACHE = new Map<string, string>();
function lowerName(raw: string): string {
  let v = NAME_CACHE.get(raw);
  if (v === undefined) {
    v = raw.toLowerCase();
    if (NAME_CACHE.size < 512) NAME_CACHE.set(raw, v);
  }
  return v;
}

const isAlpha = (c: number): boolean => (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
const isSpace = (c: number): boolean => c === 32 || c === 10 || c === 9 || c === 13 || c === 12;
const isTagEnd = (c: number): boolean => isSpace(c) || c === 47 || c === 62 || Number.isNaN(c);

export function scanHtml(src: string, h: HtmlHandlers): void {
  const n = src.length;
  let i = 0;
  const emitText = (data: string): void => {
    if (data !== '') h.text(decodeEntities(data));
  };

  while (i < n) {
    const lt = src.indexOf('<', i);
    if (lt === -1) {
      emitText(src.slice(i));
      return;
    }
    if (lt > i) emitText(src.slice(i, lt));
    i = lt;
    const c1 = src.charCodeAt(i + 1);

    if (c1 === 33) {
      // <!-- comment --> | <!doctype> | <![CDATA[ ... ]]>
      if (src.startsWith('<!--', i)) {
        const end = src.indexOf('-->', i + 4);
        i = end === -1 ? n : end + 3;
      } else {
        const end = src.indexOf('>', i + 2);
        i = end === -1 ? n : end + 1;
      }
      continue;
    }
    if (c1 === 63) {
      const end = src.indexOf('>', i + 2);
      i = end === -1 ? n : end + 1;
      continue;
    }
    if (c1 === 47) {
      // closing tag
      if (isAlpha(src.charCodeAt(i + 2))) {
        let j = i + 2;
        while (j < n && !isTagEnd(src.charCodeAt(j))) j++;
        h.close(lowerName(src.slice(i + 2, Math.min(j, i + 2 + MAX_TAG_NAME))));
      }
      const end = src.indexOf('>', i + 2);
      i = end === -1 ? n : end + 1;
      continue;
    }
    if (!isAlpha(c1)) {
      // a literal "<" in text
      emitText('<');
      i += 1;
      continue;
    }

    // opening tag
    let j = i + 1;
    while (j < n && !isTagEnd(src.charCodeAt(j))) j++;
    const name = lowerName(src.slice(i + 1, Math.min(j, i + 1 + MAX_TAG_NAME)));
    const attrs: Record<string, string> = {};
    let count = 0;
    let selfClose = false;
    while (j < n) {
      const before = j;
      let c = src.charCodeAt(j);
      if (isSpace(c)) {
        j++;
        continue;
      }
      if (c === 62) {
        j++;
        break;
      }
      if (c === 47) {
        if (src.charCodeAt(j + 1) === 62) {
          selfClose = true;
          j += 2;
          break;
        }
        j++;
        continue;
      }
      const nameStart = j;
      while (j < n) {
        c = src.charCodeAt(j);
        if (isSpace(c) || c === 61 || c === 62 || (c === 47 && src.charCodeAt(j + 1) === 62)) break;
        j++;
      }
      const attrName = src.slice(nameStart, j).toLowerCase();
      while (j < n && isSpace(src.charCodeAt(j))) j++;
      let value = '';
      if (src.charCodeAt(j) === 61) {
        j++;
        while (j < n && isSpace(src.charCodeAt(j))) j++;
        const q = src.charCodeAt(j);
        if (q === 34 || q === 39) {
          const close = src.indexOf(q === 34 ? '"' : "'", j + 1);
          if (close === -1) {
            value = src.slice(j + 1);
            j = n;
          } else {
            value = src.slice(j + 1, close);
            j = close + 1;
          }
        } else {
          const vs = j;
          while (j < n && !isSpace(src.charCodeAt(j)) && src.charCodeAt(j) !== 62) j++;
          value = src.slice(vs, j);
        }
      }
      if (attrName !== '' && count < MAX_ATTRS && !(attrName in attrs)) {
        attrs[attrName] = decodeEntities(value.length > MAX_ATTR_VALUE ? value.slice(0, MAX_ATTR_VALUE) : value);
        count++;
      }
      if (j === before) j++; // safety: always make progress
    }
    i = j;
    h.open(name, attrs);

    if (VOID.has(name) || selfClose) {
      h.close(name);
      continue;
    }
    if (RAW_TEXT.has(name)) {
      // Content runs to the matching end tag (case-insensitive). Scan "</" candidates only.
      let k = i;
      let contentEnd = -1;
      let after = n;
      for (;;) {
        k = src.indexOf('</', k);
        if (k === -1) break;
        if (src.substr(k + 2, name.length).toLowerCase() === name && isTagEnd(src.charCodeAt(k + 2 + name.length))) {
          contentEnd = k;
          const gt = src.indexOf('>', k);
          after = gt === -1 ? n : gt + 1;
          break;
        }
        k += 2;
      }
      const content = contentEnd === -1 ? src.slice(i) : src.slice(i, contentEnd);
      if (content !== '' && name !== 'style') h.text(DECODE_RAW.has(name) ? decodeEntities(content) : content);
      h.close(name);
      i = contentEnd === -1 ? n : after;
    }
  }
}
