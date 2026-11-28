import { beforeEach, expect, it, vi } from 'vitest';
import { getCategories, getVisibleCategories } from '@/lib/categories';
import { describeDb, idOf, q } from './helpers';

/**
 * 카테고리 색(hue). 0~7 중 6은 '기타' 몫이다.
 *
 * 기대값은 016의 규칙을 손으로 따라간 것이다 - 정상 카테고리를 순서대로
 * 0, 1, 2, 3, 4, 5, 7 에 배정하고 기타는 6.
 * 시드 순서: 식비, 카페·간식, 장보기, 교통, 문화·여가, 생활·미용 -> 0..5
 */

const m = vi.hoisted(() => ({ currentUser: vi.fn(async (): Promise<string | null> => '111') }));
vi.mock('@/auth', () => ({ currentUser: m.currentUser }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const A = await import('@/lib/actions');

beforeEach(() => {
  m.currentUser.mockImplementation(async () => '111');
});

async function hueOf(name: string) {
  return (await getCategories()).find((c) => c.name === name)?.hue;
}

describeDb('category hue', () => {
  it('returns a hue between 0 and 7 on every category', async () => {
    const rows = await getCategories();
    expect(rows.length).toBe(7);
    for (const c of rows) {
      expect(Number.isInteger(c.hue)).toBe(true);
      expect(c.hue).toBeGreaterThanOrEqual(0);
      expect(c.hue).toBeLessThanOrEqual(7);
    }
  });

  it('gives the seed categories hues in their input order and 6 to 기타', async () => {
    expect((await getCategories()).map((c) => [c.name, c.hue])).toEqual([
      ['식비', 0],
      ['카페·간식', 1],
      ['장보기', 2],
      ['교통', 3],
      ['문화·여가', 4],
      ['생활·미용', 5],
      ['기타', 6],
    ]);
  });

  it('never repeats a hue among visible categories', async () => {
    const hues = (await getVisibleCategories()).map((c) => c.hue);
    expect(new Set(hues).size).toBe(hues.length);
  });

  it('gives a new category the one hue no visible category uses (7)', async () => {
    await A.saveCategory({ id: null, name: '병원', hidden: false });
    expect(await hueOf('병원')).toBe(7);
    const hues = (await getVisibleCategories()).map((c) => c.hue);
    expect(new Set(hues).size).toBe(hues.length);
  });

  it('reuses the hue of a hidden category for a new one', async () => {
    await A.saveCategory({ id: await idOf('category', '교통'), name: '교통', hidden: true });
    await A.saveCategory({ id: null, name: '병원', hidden: false });
    await A.saveCategory({ id: null, name: '반려동물', hidden: false });
    // 첫 새 카테고리는 쓰는 곳 없는 것 중 가장 작은 3, 둘째는 남은 7
    expect(await hueOf('병원')).toBe(3);
    expect(await hueOf('반려동물')).toBe(7);
  });

  it('never gives a new category the fallback hue 6, even when every other hue is taken', async () => {
    await A.saveCategory({ id: null, name: '병원', hidden: false });
    await A.saveCategory({ id: null, name: '반려동물', hidden: false });
    expect(await hueOf('반려동물')).not.toBe(6);
  });

  it('keeps 기타 on hue 6 after renaming it', async () => {
    await A.saveCategory({ id: await idOf('category', '기타'), name: '그외', hidden: true });
    expect(await hueOf('그외')).toBe(6);
  });

  it('keeps the hue of a category through rename, hide and unhide', async () => {
    const id = await idOf('category', '장보기');
    await A.saveCategory({ id, name: '마트', hidden: true });
    await A.saveCategory({ id, name: '마트', hidden: false });
    expect(await hueOf('마트')).toBe(2);
  });

  it('keeps hues when categories are reordered', async () => {
    await A.moveCategory(await idOf('category', '식비'), 1);
    expect(await hueOf('식비')).toBe(0);
    expect(await hueOf('카페·간식')).toBe(1);
  });

  it('stores the hue on the row, not only in the read model', async () => {
    await A.saveCategory({ id: null, name: '병원', hidden: false });
    expect(await q(`SELECT hue FROM category WHERE name = '병원'`)).toEqual([{ hue: 7 }]);
  });
});
