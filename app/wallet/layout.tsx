import type { Metadata } from 'next';
import { WALLET } from '@/lib/areas';
import { AreaLayout } from '@/components/shell/AreaLayout';

export const metadata: Metadata = { title: WALLET.name };

/** 가계부 영역의 뼈대. 상단 바·네비·토스트·기록 시트를 여기서 한 번 그린다 */
export default function WalletLayout({ children }: { children: React.ReactNode }) {
  return <AreaLayout slug={WALLET.slug}>{children}</AreaLayout>;
}
