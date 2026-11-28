import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * instrumentation.ts의 register(): 1분 틱은 세 조건이 다 맞을 때만 시작한다 -
 * nodejs 런타임, 빌드 단계가 아님, NOTIFY_TICK=on(배포 스크립트에만 있다).
 */

const m = vi.hoisted(() => ({ startTick: vi.fn() }));
vi.mock('@/lib/notify/tick', () => ({ startTick: m.startTick }));

const { register } = await import('@/instrumentation');

beforeEach(() => {
  m.startTick.mockReset();
  vi.stubEnv('NEXT_RUNTIME', 'nodejs');
  vi.stubEnv('NEXT_PHASE', 'phase-production-server');
  vi.stubEnv('NOTIFY_TICK', 'on');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('register', () => {
  it('starts the tick on the nodejs runtime at run time with NOTIFY_TICK=on', async () => {
    await register();
    expect(m.startTick).toHaveBeenCalledTimes(1);
  });

  it('does not start on the edge runtime', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'edge');
    await register();
    expect(m.startTick).not.toHaveBeenCalled();
  });

  it('does not start during next build', async () => {
    vi.stubEnv('NEXT_PHASE', 'phase-production-build');
    await register();
    expect(m.startTick).not.toHaveBeenCalled();
  });

  it.each([undefined, '', 'true', '1', 'ON'])('does not start when NOTIFY_TICK is %s', async (value) => {
    vi.stubEnv('NOTIFY_TICK', value as string);
    await register();
    expect(m.startTick).not.toHaveBeenCalled();
  });
});
