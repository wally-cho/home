import { afterEach, expect, it, vi } from 'vitest';
import { CALDAV_TIMEOUT_MS, findCalendars } from '@/lib/caldav';

/**
 * 1분 틱이 매시 네이버에서 가져오므로 응답 없는 서버가 틱을 붙잡으면 안 된다. 요청마다 시간 제한을 건다.
 * 10초를 기다리지 않으려고 제한만 짧게 바꿔 끼우고, 응답하지 않는 서버를 흉내 낸다.
 */

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('gives up on a CalDAV server that never answers instead of hanging', async () => {
  const realTimeout = AbortSignal.timeout.bind(AbortSignal);
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => realTimeout(20));
  const signals: AbortSignal[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_, reject) => {
          const signal = init.signal as AbortSignal;
          signals.push(signal);
          signal.addEventListener('abort', () => reject(signal.reason));
        }),
    ),
  );

  await expect(findCalendars({ id: 'wife', password: 'app-pass' })).rejects.toThrow();
  expect(timeout).toHaveBeenCalledWith(CALDAV_TIMEOUT_MS);
  expect(CALDAV_TIMEOUT_MS).toBe(10_000);
  expect(signals).toHaveLength(1);
  expect(signals[0].aborted).toBe(true);
});
