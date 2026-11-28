import type { EntryRow as Entry } from '@/lib/types';
import { AmountText } from './AmountText';
import { CategoryBadge } from './CategoryBadge';
import { ListRow } from './ListRow';

/**
 * 생활비 기록 한 줄. 제목은 메모(없으면 카테고리), 둘째 줄은 `카테고리 · 수단`.
 * 기록은 전부 지출이라 금액 앞에 언제나 − 가 붙는다.
 */
export function EntryRow({
  entry,
  onClick,
  flash,
}: {
  entry: Entry;
  onClick?: () => void;
  flash?: boolean;
}) {
  const sub = entry.method_name
    ? `${entry.category_name} · ${entry.method_name}`
    : entry.category_name;
  return (
    <ListRow
      leading={<CategoryBadge hue={entry.category_hue} name={entry.category_name} />}
      title={entry.memo || entry.category_name}
      sub={sub}
      trailing={<AmountText value={Number(entry.amount)} sign="minus" suffix={false} size="body" />}
      onClick={onClick}
      flash={flash}
    />
  );
}
