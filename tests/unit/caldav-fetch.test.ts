import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchEvents, findCalendars } from '@/lib/caldav';

/**
 * 네이버 CalDAV를 흉내 낸다. 요청은 다섯 종류다.
 *   PROPFIND /           current-user-principal
 *   PROPFIND principal   calendar-home-set
 *   PROPFIND home        캘린더 목록 (depth 1)
 *   REPORT   calendar    calendar-query (주소만 준다)
 *   REPORT   calendar    calendar-multiget (내용)
 *
 * 응답은 일부러 접두어를 섞는다(D:, d:, 접두어 없음). 고정된 접두어로 파싱하면 빈 결과가 된다.
 */

const AUTH = { id: 'wife', password: 'app-pass' };

interface Call {
  url: string;
  method: string;
  depth: string;
  auth: string;
  body: string;
}

let calls: Call[];

function xml(body: string, status = 207) {
  return new Response(body, { status, headers: { 'content-type': 'application/xml' } });
}

const PRINCIPAL = `<?xml version="1.0"?>
<D:multistatus xmlns:D="DAV:"><D:response><D:href>/</D:href><D:propstat><D:prop>
<D:current-user-principal><D:href>/principals/users/wife/</D:href></D:current-user-principal>
</D:prop></D:propstat></D:response></D:multistatus>`;

const HOME = `<multistatus xmlns="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav"><response>
<href>/principals/users/wife/</href><propstat><prop>
<C:calendar-home-set><href>/calendars/wife/</href></C:calendar-home-set>
</prop></propstat></response></multistatus>`;

const LIST = `<d:multistatus xmlns:d="DAV:" xmlns:cal="urn:ietf:params:xml:ns:caldav">
<d:response><d:href>/calendars/wife/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>
<d:response><d:href>/calendars/wife/main/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/><cal:calendar/></d:resourcetype><d:displayname>내 캘린더</d:displayname></d:prop></d:propstat></d:response>
<d:response><d:href>https://caldav.calendar.naver.com/calendars/wife/family/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/><cal:calendar /></d:resourcetype></d:prop></d:propstat></d:response>
<d:response><d:href>/calendars/wife/trash/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>
</d:multistatus>`;

function hrefList(hrefs: string[]) {
  return `<D:multistatus xmlns:D="DAV:">${hrefs
    .map((h) => `<D:response><D:href>${h}</D:href><D:propstat><D:prop /></D:propstat></D:response>`)
    .join('')}</D:multistatus>`;
}

function dataList(items: string[]) {
  return `<D:multistatus xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">${items
    .map(
      (ics, i) =>
        `<D:response><D:href>/e/${i}.ics</D:href><D:propstat><D:prop><C:calendar-data>${ics}</C:calendar-data></D:prop></D:propstat></D:response>`,
    )
    .join('')}</D:multistatus>`;
}

function vcal(...events: string[][]) {
  return [
    'BEGIN:VCALENDAR',
    ...events.flatMap((e) => ['BEGIN:VEVENT', ...e, 'END:VEVENT']),
    'END:VCALENDAR',
  ].join('\r\n');
}

type Handler = (c: Call) => Response | Promise<Response>;

function server(handler: Handler) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string | URL, init: RequestInit = {}) => {
      const headers = init.headers as Record<string, string>;
      const c: Call = {
        url: String(url),
        method: String(init.method),
        depth: headers.depth,
        auth: headers.authorization,
        body: String(init.body ?? ''),
      };
      calls.push(c);
      return handler(c);
    }),
  );
}

/** 탐색 세 단계는 늘 같은 응답을 준다 */
function discovery(c: Call): Response | null {
  if (c.method !== 'PROPFIND') return null;
  if (c.body.includes('current-user-principal')) return xml(PRINCIPAL);
  if (c.body.includes('calendar-home-set')) return xml(HOME);
  return xml(LIST);
}

beforeEach(() => {
  calls = [];
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('findCalendars', () => {
  it('walks principal -> home -> list and returns only calendar collections as absolute URLs', async () => {
    server((c) => discovery(c) ?? xml('', 500));
    await expect(findCalendars(AUTH)).resolves.toEqual([
      'https://caldav.calendar.naver.com/calendars/wife/main/',
      'https://caldav.calendar.naver.com/calendars/wife/family/',
    ]);
    expect(calls.map((c) => [c.method, c.url, c.depth])).toEqual([
      ['PROPFIND', 'https://caldav.calendar.naver.com/', '0'],
      ['PROPFIND', 'https://caldav.calendar.naver.com/principals/users/wife/', '0'],
      ['PROPFIND', 'https://caldav.calendar.naver.com/calendars/wife/', '1'],
    ]);
  });

  it('sends HTTP Basic credentials', async () => {
    server((c) => discovery(c) ?? xml('', 500));
    await findCalendars(AUTH);
    expect(calls[0].auth).toBe('Basic ' + Buffer.from('wife:app-pass').toString('base64'));
  });

  it('explains a 401 as a wrong id or app password', async () => {
    server(() => xml('', 401));
    await expect(findCalendars(AUTH)).rejects.toThrow('아이디나 앱 비밀번호가 맞지 않습니다');
  });

  it('reports other server refusals with the status code', async () => {
    server(() => xml('', 503));
    await expect(findCalendars(AUTH)).rejects.toThrow('(503)');
  });

  it('accepts a plain 200 as well as 207', async () => {
    server((c) => {
      const r = discovery(c);
      return r ? new Response(r.body, { status: 200 }) : xml('', 500);
    });
    await expect(findCalendars(AUTH)).resolves.toHaveLength(2);
  });

  it('fails clearly when the principal is missing', async () => {
    server(() => xml('<D:multistatus xmlns:D="DAV:"></D:multistatus>'));
    await expect(findCalendars(AUTH)).rejects.toThrow('계정을 찾지 못했습니다');
  });

  it('fails clearly when the calendar home is missing', async () => {
    server((c) =>
      c.body.includes('current-user-principal') ? xml(PRINCIPAL) : xml('<multistatus/>'),
    );
    await expect(findCalendars(AUTH)).rejects.toThrow('캘린더 목록을 찾지 못했습니다');
  });
});

describe('fetchEvents', () => {
  it('asks for the window as UTC stamps of KST midnight and end of day', async () => {
    server((c) => discovery(c) ?? xml(hrefList([])));
    await fetchEvents(AUTH, '2026-01-01', '2027-12-31');
    const q = calls.find((c) => c.body.includes('calendar-query'));
    expect(q?.body).toContain('start="20251231T150000Z"');
    expect(q?.body).toContain('end="20271231T145959Z"');
  });

  it('lists hrefs with calendar-query, then fetches their content with one multiget', async () => {
    const birthday = vcal([
      'UID:bd',
      'SUMMARY:생일',
      'DTSTART;VALUE=DATE:20160315',
      'RRULE:FREQ=YEARLY',
    ]);
    server((c) => {
      const d = discovery(c);
      if (d) return d;
      if (!c.url.endsWith('/main/')) return xml(hrefList([]));
      if (c.body.includes('calendar-query')) return xml(hrefList(['/calendars/wife/main/a&b.ics']));
      return xml(dataList([birthday]));
    });

    const r = await fetchEvents(AUTH, '2026-01-01', '2027-12-31');

    const reports = calls.filter((c) => c.method === 'REPORT');
    // 캘린더 둘 x calendar-query + 내용이 있는 캘린더 하나의 multiget
    expect(reports.map((c) => (c.body.includes('calendar-query') ? 'query' : 'multiget'))).toEqual([
      'query',
      'multiget',
      'query',
    ]);
    expect(reports[1].body).toContain('<d:href>/calendars/wife/main/a&amp;b.ics</d:href>');
    expect(r.events.map((e) => [e.uid, e.starts_on, e.title])).toEqual([
      ['bd:2026-03-15', '2026-03-15', '생일'],
      ['bd:2027-03-15', '2027-03-15', '생일'],
    ]);
    expect(r.unexpanded).toBe(0);
  });

  it('strips the CDATA wrapper Naver puts around calendar data', async () => {
    const body = `<![CDATA[${vcal(['UID:cd', 'SUMMARY:감싼 일정', 'DTSTART;VALUE=DATE:20260906'])}]]>`;
    server((c) => {
      const d = discovery(c);
      if (d) return d;
      if (c.body.includes('calendar-query'))
        return xml(hrefList(c.url.endsWith('/main/') ? ['/x.ics'] : []));
      return xml(dataList([body]));
    });
    const r = await fetchEvents(AUTH, '2026-01-01', '2027-12-31');
    expect(r.events.map((e) => e.title)).toEqual(['감싼 일정']);
  });

  it('decodes XML entities inside calendar data', async () => {
    const body = vcal([
      'UID:ent',
      'SUMMARY:A &amp; B &lt;C&gt; &quot;D&quot; &#39;E&#39;',
      'DTSTART;VALUE=DATE:20260906',
    ]);
    server((c) => {
      const d = discovery(c);
      if (d) return d;
      if (c.body.includes('calendar-query'))
        return xml(hrefList(c.url.endsWith('/main/') ? ['/x.ics'] : []));
      return xml(dataList([body]));
    });
    const r = await fetchEvents(AUTH, '2026-01-01', '2027-12-31');
    expect(r.events[0].title).toBe(`A & B <C> "D" 'E'`);
  });

  it('filters out events outside the window that Naver sends along in the same file', async () => {
    const packed = vcal(
      ['UID:in', 'DTSTART;VALUE=DATE:20260906'],
      ['UID:old', 'DTSTART;VALUE=DATE:19640101'],
      ['UID:far', 'DTSTART;VALUE=DATE:20430101'],
    );
    server((c) => {
      const d = discovery(c);
      if (d) return d;
      if (c.body.includes('calendar-query'))
        return xml(hrefList(c.url.endsWith('/main/') ? ['/x.ics'] : []));
      return xml(dataList([packed]));
    });
    const r = await fetchEvents(AUTH, '2026-01-01', '2027-12-31');
    expect(r.events.map((e) => e.uid)).toEqual(['in:2026-09-06']);
  });

  it('splits more than fifty hrefs into several multiget requests', async () => {
    const hrefs = Array.from({ length: 51 }, (_, i) => `/e/${i}.ics`);
    server((c) => {
      const d = discovery(c);
      if (d) return d;
      if (c.body.includes('calendar-query'))
        return xml(hrefList(c.url.endsWith('/main/') ? hrefs : []));
      return xml(dataList([]));
    });
    await fetchEvents(AUTH, '2026-01-01', '2027-12-31');
    const multigets = calls.filter((c) => c.body.includes('calendar-multiget'));
    expect(multigets).toHaveLength(2);
    expect(multigets[0].body.match(/<d:href>/g)).toHaveLength(50);
    expect(multigets[1].body.match(/<d:href>/g)).toHaveLength(1);
  });

  it('makes uids unique when the same uid and day appear twice', async () => {
    const dup = vcal(
      ['UID:same', 'DTSTART;VALUE=DATE:20260906'],
      ['UID:same', 'DTSTART;VALUE=DATE:20260906'],
    );
    server((c) => {
      const d = discovery(c);
      if (d) return d;
      if (c.body.includes('calendar-query'))
        return xml(hrefList(c.url.endsWith('/main/') ? ['/x.ics'] : []));
      return xml(dataList([dup]));
    });
    const r = await fetchEvents(AUTH, '2026-01-01', '2027-12-31');
    expect(r.events.map((e) => e.uid)).toEqual(['same:2026-09-06', 'same:2026-09-06+']);
  });

  it('reports how many recurring events it could not expand', async () => {
    const odd = vcal([
      'UID:odd',
      'DTSTART;VALUE=DATE:20260105',
      'RRULE:FREQ=MONTHLY;BYDAY=MO;BYSETPOS=1',
    ]);
    server((c) => {
      const d = discovery(c);
      if (d) return d;
      if (c.body.includes('calendar-query'))
        return xml(hrefList(c.url.endsWith('/main/') ? ['/x.ics'] : []));
      return xml(dataList([odd]));
    });
    const r = await fetchEvents(AUTH, '2026-01-01', '2027-12-31');
    expect(r.unexpanded).toBe(1);
  });
});
