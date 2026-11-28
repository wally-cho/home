import type { Metadata } from 'next';
import { TODO } from '@/lib/areas';
import { AreaLayout } from '@/components/shell/AreaLayout';

export const metadata: Metadata = { title: TODO.name };

/** 할 일 영역의 뼈대. 상단 바·네비·토스트·할 일 시트를 여기서 한 번 그린다 */
export default function TodoLayout({ children }: { children: React.ReactNode }) {
  return <AreaLayout slug={TODO.slug}>{children}</AreaLayout>;
}
