import { getEntryContext } from '@/lib/entries';
import { today } from '@/lib/month';
import { EntryProvider, type EntryContextData } from '../EntryHost';

/** 기록 시트의 재료. 실패하면 null - 시트만 못 열고 화면은 멀쩡하다 */
export async function loadEntryData(ym: string): Promise<EntryContextData | null> {
  try {
    const ctx = await getEntryContext(ym);
    return {
      categories: ctx.categories,
      methods: ctx.methods.map((m) => ({ id: m.id, name: m.name })),
      order: ctx.order,
      defaultMethodId: ctx.defaultMethodId,
      memos: ctx.memos,
      budget: { ym, left: ctx.budgetLeft },
    };
  } catch (err) {
    console.warn('[entry] 기록 시트 재료를 읽지 못했습니다', err);
    return null;
  }
}

/**
 * 가계부 기록 시트의 호스트. 가계부 레이아웃과 허브가 같이 쓴다 - 허브의 `+ 생활비 기록`이
 * 영역으로 가지 않고 허브 위에서 같은 시트를 연다.
 *
 * 재료를 기다리지 않는다. 약속을 그대로 넘기고 자식(화면·허브 카드)을 바로 그린다 -
 * 재료 읽기(쿼리 여섯 개)가 화면을 막거나, 실패해서 화면을 무너뜨리지 않게.
 *
 * 예산 잔여는 `ym`의 달로 미리 구해 둔다. 화면이 더 정확한 값(`?m=`의 달)을 알면
 * `useReportBudget`으로 그쪽을 쓴다.
 */
export function WalletEntryHost({ ym, children }: { ym?: string; children: React.ReactNode }) {
  return <EntryProvider data={loadEntryData(ym ?? today().ym)}>{children}</EntryProvider>;
}
