import { createHash } from 'node:crypto';

/**
 * 읽을거리의 순수 함수 - 텍스트 정리, 주소 거르기, 날짜 읽기, 바이트 풀기, 중복 키.
 * 서버(가져오기·링크 저장)만 쓰지만 DB가 없어 단위 테스트가 바로 부른다.
 *
 * 화면은 이 결과를 **React 텍스트로만** 그린다(`dangerouslySetInnerHTML` 없음). 그래서 태그 걷기가
 * 불완전해도 XSS가 아니라 정확도의 문제다. 링크는 다르다 - `javascript:`가 `<a href>`로 가면
 * 안 되므로 `httpUrl`이 http/https만 남긴다.
 */

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  middot: '·',
  hellip: '…',
  ndash: '-',
  mdash: '-',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  laquo: '«',
  raquo: '»',
  copy: '©',
  reg: '®',
  trade: '™',
};

/** HTML 엔티티를 푼다. 모르는 이름은 그대로 둔다 */
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : Number(body.slice(1));
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return whole;
      try {
        return String.fromCodePoint(code);
      } catch {
        return whole;
      }
    }
    return NAMED[body.toLowerCase()] ?? whole;
  });
}

/** 글자(코드포인트) 단위로 자른다. 넘으면 말줄임표. DB의 VARCHAR가 글자 수로 세므로 같은 단위다 */
export function clip(s: string, max: number): string {
  const chars = [...s];
  return chars.length > max ? `${chars.slice(0, max - 1).join('').trimEnd()}…` : s;
}

const BLOCK_END = /^<\/?(br|p|div|li|h\d)\b/i;

/**
 * 태그를 걷는다. **선형이다** - 정규식의 `<[^>]*>`·`[\s\S]*?`는 닫히지 않은 `<`가 많은 입력에서 길이의
 * 제곱으로 느려지고, 동기 정규식은 컨테이너 전체를 붙잡는다(80KB에 9초를 잰 적이 있다). 그래서
 * indexOf로 훑는다. 스크립트·스타일 묶음은 통째로, 닫히지 않은 태그와 묶음은 거기서 끝까지 버린다.
 */
function stripTags(html: string): string {
  let out = '';
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt < 0) {
      out += html.slice(i);
      break;
    }
    out += html.slice(i, lt);
    const gt = html.indexOf('>', lt);
    if (gt < 0) break;
    const tag = html.slice(lt, gt + 1);
    const block = /^<(script|style|noscript|iframe)\b/i.exec(tag);
    if (block) {
      const close = new RegExp(`</${block[1]}\\s*>`, 'gi');
      close.lastIndex = gt + 1;
      const end = close.exec(html);
      if (!end) break;
      out += ' ';
      i = end.index + end[0].length;
      continue;
    }
    if (BLOCK_END.test(tag)) out += ' ';
    i = gt + 1;
  }
  return out;
}

/**
 * HTML 조각을 한 줄 텍스트로. 스크립트·스타일을 통째로 걷고, 태그를 걷고, 엔티티를 풀고, 두 번
 * 인코딩된 태그(`&amp;lt;b&amp;gt;`)를 한 번 더 걷고, 공백을 하나로 접는다. 제어문자도 지운다.
 * 입력은 앞부분만 본다(`max`의 8배, 최소 4,096자) - 자를 글을 끝까지 훑을 이유가 없다.
 */
export function plainText(html: string, max: number): string {
  let s = stripTags(html.slice(0, Math.max(max * 8, 4096)));
  s = stripTags(decodeEntities(s));
  s = s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return clip(s, max);
}

export const URL_MAX = 700;

/**
 * 링크를 절대 주소로 풀고 http/https만 남긴다. 상대 주소는 `base` 기준(Atom의 `/p/1`).
 * 아이디·비밀번호가 든 주소와 700자를 넘는 주소는 버린다. 못 쓰면 null
 */
export function httpUrl(raw: unknown, base?: string): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s) return null;
  let u: URL;
  try {
    u = base ? new URL(s, base) : new URL(s);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (!u.hostname || u.username || u.password) return null;
  const out = u.href;
  return out.length > URL_MAX ? null : out;
}

/** 같은 글인지 가를 때 쓰는 주소. 조각(#)과 utm_* 꼬리를 뗀다 */
export function canonicalUrl(url: string): string {
  try {
    const u = new URL(url);
    u.hash = '';
    for (const k of [...u.searchParams.keys()]) {
      if (/^utm_/i.test(k)) u.searchParams.delete(k);
    }
    return u.href;
  } catch {
    return url;
  }
}

export function sha256(s: string): string {
  return createHash('sha256').update(s).digest('hex');
}

/**
 * 피드 날짜를 읽는다. RFC 822(`Fri, 27 Nov 2026 09:00:00 +0900`)와 ISO 8601 둘 다 받고,
 * 시간대가 없는 `2026-11-27 09:00:00`은 KST로 본다. Dribbble의 `2026-11-20 22:31:03 -0500`도 받는다.
 * 못 읽으면 null(→ 처음 본 시각을 쓴다)
 */
export function parseFeedDate(raw: unknown): Date | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s) return null;
  // 'YYYY-MM-DD[ T]HH:MM[:SS]' + 선택 시간대
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)(?:\.\d+)?\s*(Z|[+-]\d{2}:?\d{2})?$/i.exec(s);
  if (m) {
    const time = m[2].length === 5 ? `${m[2]}:00` : m[2];
    let tz = m[3] ?? '+09:00';
    if (/^[+-]\d{4}$/.test(tz)) tz = `${tz.slice(0, 3)}:${tz.slice(3)}`;
    const d = new Date(`${m[1]}T${time}${tz.toUpperCase()}`);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const d = new Date(`${s}T00:00:00+09:00`);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** DB에 넣는 UTC 문자열 'YYYY-MM-DD HH:MM:SS'(세션이 +00:00이라 그대로 UTC로 저장된다) */
export function utcString(d: Date): string {
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

/** 주소의 호스트를 화면 이름으로. `www.`를 뗀다 */
export function hostLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

// WHATWG 라벨이 아니라 TextDecoder가 RangeError를 던지는 한국어 별칭
const CHARSET_ALIAS: Record<string, string> = {
  cp949: 'euc-kr',
  ms949: 'euc-kr',
  'x-windows-949': 'euc-kr',
  uhc: 'euc-kr',
};

function charsetFrom(s: string | null | undefined): string | null {
  const m = s ? /charset\s*=\s*["']?([\w.:-]+)/i.exec(s) : null;
  if (!m) return null;
  const c = m[1].toLowerCase();
  return CHARSET_ALIAS[c] ?? c;
}

function tryDecode(bytes: Uint8Array, label: string, fatal: boolean): string | null {
  try {
    return new TextDecoder(label, { fatal }).decode(bytes);
  } catch {
    return null;
  }
}

/**
 * 받은 바이트를 문자열로. `res.text()`는 언제나 UTF-8로 풀어 EUC-KR 피드가 깨지므로 직접 푼다.
 *
 *   BOM > Content-Type의 charset > 문서 안의 선언(XML `encoding=`, HTML `<meta charset>`) > utf-8
 *
 * utf-8로 정했는데 깨진 바이트가 있으면 euc-kr로 한 번 더 푼다(헤더를 빼먹은 옛 한국 서버).
 */
export function decodeBytes(bytes: Uint8Array, contentType: string | null): string {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));

  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 2048));
  const declared =
    charsetFrom(contentType) ??
    (/<\?xml[^>]*encoding\s*=\s*["']([\w.:-]+)/i.exec(head)?.[1]?.toLowerCase() ?? null) ??
    charsetFrom(/<meta[^>]+charset[^>]*>/i.exec(head)?.[0]);
  const label = declared ? (CHARSET_ALIAS[declared] ?? declared) : 'utf-8';

  if (label === 'utf-8' || label === 'utf8') {
    return tryDecode(bytes, 'utf-8', true) ?? tryDecode(bytes, 'euc-kr', false) ?? '';
  }
  return tryDecode(bytes, label, false) ?? new TextDecoder('utf-8').decode(bytes);
}

/** 제목을 찾을 때 보는 HTML 앞부분. 제목과 메타는 <head>에 있다 */
export const TITLE_SCAN = 64 * 1024;

/**
 * HTML에서 글 제목. og:title이 있으면 그것, 없으면 <title>. 없으면 null.
 * 앞 64KB만, indexOf로 훑는다(선형) - 이유는 stripTags.
 */
export function extractTitle(html: string, max = 200): string | null {
  const head = html.slice(0, TITLE_SCAN);
  const meta = /<meta\b/gi;
  for (let m = meta.exec(head); m; m = meta.exec(head)) {
    const gt = head.indexOf('>', m.index);
    if (gt < 0) break;
    if (gt - m.index > 2048) {
      meta.lastIndex = gt;
      continue;
    }
    const tag = head.slice(m.index, gt + 1);
    meta.lastIndex = gt;
    if (!/(?:property|name)\s*=\s*["']?og:title["'\s>/]/i.test(tag)) continue;
    const c = /content\s*=\s*"([^"]*)"|content\s*=\s*'([^']*)'/i.exec(tag);
    const v = c ? plainText(c[1] ?? c[2] ?? '', max) : '';
    if (v) return v;
  }
  const open = /<title\b/i.exec(head);
  if (!open) return null;
  const gt = head.indexOf('>', open.index);
  if (gt < 0) return null;
  const close = /<\/title\s*>/gi;
  close.lastIndex = gt + 1;
  const end = close.exec(head);
  const v = plainText(head.slice(gt + 1, end ? end.index : gt + 1 + 4096), max);
  return v || null;
}
