import 'server-only';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import zlib from 'node:zlib';
import { pipeline, type Readable } from 'node:stream';
import { decodeBytes, extractTitle } from './text';

/**
 * 링크 저장의 제목 가져오기. **주소를 사용자가 정한다** - 카탈로그처럼 호스트 허용 목록을 쓸 수 없어
 * 연결하는 IP를 본다. EC2 위라 169.254.169.254(인스턴스 메타데이터)에 닿으면 역할 자격이 새고,
 * 같은 호스트의 다른 컨테이너·RDS도 닿을 수 있는 자리다.
 *
 *   - http/https만, 기본 포트만, 아이디·비밀번호가 든 주소는 안 연다
 *   - 호스트가 IP 문자열이면 바로 막힌 대역인지 본다
 *   - 이름이면 **연결 직전의 DNS 풀이**(`lookup`)에서 막는다 - 검사한 IP가 곧 연결하는 IP라 DNS를
 *     바꿔치는 틈이 없다
 *   - 리디렉션은 직접 받아 매번 위를 다시 본다(최대 3번). 전체 5초, 본문 256KB, `<title>`/`og:title`만
 *
 * 사용자 동작 한 번에 이 경로가 한 번 돈다. 따라 들어가며 긁지 않는다.
 * 의존성을 늘리지 않으려고 Node의 http/https(`lookup` 옵션)와 내장 BlockList를 쓴다.
 */

const blocked = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blocked.addSubnet(net, bits, 'ipv4');
}
// IPv6는 거꾸로 **허용 목록**이다 - 전역 유니캐스트(2000::/3)만 열고 그 안의 터널·문서 대역을 막는다.
// 막을 대역을 하나씩 적으면 IPv4를 담는 변환 대역(::/96 호환, ::ffff:0:0/96 SIIT, 64:ff9b:1::/48)을 빠뜨린다.
// IPv4를 담은 ::ffff:a.b.c.d는 아래에서 안의 IPv4로 따로 본다
const global6 = new BlockList();
global6.addSubnet('2000::', 3, 'ipv6');
const tunnel6 = new BlockList();
for (const [net, bits] of [
  ['2001::', 32], // Teredo - 안에 IPv4가 들어 있다
  ['2001:db8::', 32], // 문서용
  ['2002::', 16], // 6to4 - 안에 IPv4가 들어 있다
] as const) {
  tunnel6.addSubnet(net, bits, 'ipv6');
}

/** 사설·루프백·링크로컬·메타데이터·예약 대역인가. IPv6는 전역 유니캐스트만 통과한다 */
export function isBlockedIp(raw: string): boolean {
  const ip = raw.split('%')[0];
  const family = isIP(ip);
  if (family === 4) return blocked.check(ip, 'ipv4');
  if (family !== 6) return true;
  const lower = ip.toLowerCase();
  const mapped = /^(?:0{0,4}:){1,6}ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
  if (mapped) return blocked.check(mapped[1], 'ipv4');
  const hexMapped = /^(?:0{0,4}:){1,6}ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
  if (hexMapped) {
    const hi = parseInt(hexMapped[1], 16);
    const lo = parseInt(hexMapped[2], 16);
    return blocked.check(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`, 'ipv4');
  }
  return !global6.check(lower, 'ipv6') || tunnel6.check(lower, 'ipv6');
}

export class BlockedAddressError extends Error {}

/** 연결 직전에 이름을 풀고 막힌 IP가 하나라도 있으면 연결하지 않는다 */
const safeLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (err, addrs) => {
    const list = (addrs ?? []) as LookupAddress[];
    if (err) return callback(err, options.all ? [] : '', 0);
    if (list.length === 0) return callback(new Error('주소를 찾지 못했습니다'), options.all ? [] : '', 0);
    const bad = list.find((a) => isBlockedIp(a.address));
    if (bad) return callback(new BlockedAddressError('막힌 주소입니다'), options.all ? [] : '', 0);
    if (options.all) return callback(null, list);
    return callback(null, list[0].address, list[0].family);
  });
};

/** 열어도 되는 주소의 모양인가(IP 판정은 lookup이 한다). 아니면 이유 */
export function checkLinkUrl(url: URL): string | null {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'http/https만 엽니다';
  if (url.port !== '') return '기본 포트만 엽니다';
  if (url.username || url.password) return '아이디가 든 주소는 열지 않습니다';
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!host) return '주소가 비었습니다';
  if (isIP(host) && isBlockedIp(host)) return '막힌 주소입니다';
  if (/^localhost$|\.localhost$|\.local$|\.internal$/i.test(host)) return '막힌 주소입니다';
  return null;
}

export const LINK_TIMEOUT_MS = 5_000;
export const LINK_MAX_BYTES = 256 * 1024;
const MAX_REDIRECTS = 3;

type Response1 = {
  status: number;
  location: string | null;
  contentType: string | null;
  /** 압축을 푼 본문 */
  body: Readable;
  /** 응답과 압축 풀기를 둘 다 닫는다. 어느 길로 끝나든 부른다 */
  close: () => void;
};

function request(url: URL, signal: AbortSignal): Promise<Response1> {
  return new Promise((resolve, reject) => {
    const mod = url.protocol === 'https:' ? https : http;
    const req = mod.request(
      url,
      {
        method: 'GET',
        lookup: safeLookup,
        signal,
        headers: {
          'user-agent': 'Mozilla/5.0 (compatible; home-reader/1.0)',
          accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
          'accept-encoding': 'gzip, deflate, br',
        },
      },
      (res) => {
        const enc = String(res.headers['content-encoding'] ?? '').toLowerCase();
        const inflate =
          enc === 'gzip' || enc === 'x-gzip'
            ? zlib.createGunzip()
            : enc === 'deflate'
              ? zlib.createInflate()
              : enc === 'br'
                ? zlib.createBrotliDecompress()
                : null;
        // pipeline이 응답의 오류(시간 초과로 끊김 포함)를 압축 풀기로 넘기고 둘 다 닫는다. pipe()는 오류를
        // 넘기지 않아 느린 gzip 응답에서 읽기가 영영 안 끝나고, 듣는 이 없는 오류가 프로세스를 죽인다
        const body: Readable = inflate ? pipeline(res, inflate, () => {}) : res;
        res.on('error', () => {});
        resolve({
          status: res.statusCode ?? 0,
          location: typeof res.headers.location === 'string' ? res.headers.location : null,
          contentType: typeof res.headers['content-type'] === 'string' ? res.headers['content-type'] : null,
          body,
          close: () => {
            body.destroy();
            if (body !== res) res.destroy();
          },
        });
      },
    );
    req.on('error', reject);
    req.end();
  });
}

/** 압축을 푼 뒤 상한까지만 읽는다. 제목은 앞부분에 있으니 넘으면 거기서 끊고 읽은 만큼 쓴다 */
async function readHead(res: Response1, max: number): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for await (const chunk of res.body) {
      const b = chunk as Buffer;
      chunks.push(b);
      total += b.byteLength;
      if (total >= max) break;
    }
  } finally {
    res.close();
  }
  return new Uint8Array(Buffer.concat(chunks).subarray(0, max));
}

export type TitleResult = { blocked: true } | { blocked: false; title: string | null };

/**
 * 주소의 글 제목. 막힌 주소(사설·루프백·메타데이터 IP, http/https 밖, 기본 포트 밖, localhost류 - 처음
 * 주소든 리디렉션이 보낸 곳이든)면 `{ blocked: true }` - 저장하지 않는다. 시간 초과·연결 실패·HTML 아님·
 * 제목 없음은 `{ blocked: false, title: null }` - 저장은 하고 제목은 주소다. 던지지 않는다.
 */
export async function fetchTitle(raw: string, timeoutMs = LINK_TIMEOUT_MS): Promise<TitleResult> {
  const signal = AbortSignal.timeout(timeoutMs);
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { blocked: true };
  }
  const none = { blocked: false as const, title: null };
  try {
    for (let hop = 0; ; hop++) {
      if (checkLinkUrl(url)) return { blocked: true };
      const res = await request(url, signal);
      if (res.status >= 300 && res.status < 400) {
        res.close();
        if (!res.location || hop >= MAX_REDIRECTS) return none;
        url = new URL(res.location, url);
        continue;
      }
      if (res.status < 200 || res.status >= 300) {
        res.close();
        return none;
      }
      if (res.contentType && !/html|xml/i.test(res.contentType)) {
        res.close();
        return none;
      }
      const bytes = await readHead(res, LINK_MAX_BYTES);
      return { blocked: false, title: extractTitle(decodeBytes(bytes, res.contentType)) };
    }
  } catch (err) {
    if (err instanceof BlockedAddressError) return { blocked: true };
    const name = (err as { name?: string })?.name;
    if (name !== 'AbortError' && name !== 'TimeoutError') {
      console.warn('[reading] 링크 제목을 가져오지 못했습니다', (err as Error)?.message);
    }
    return none;
  }
}
