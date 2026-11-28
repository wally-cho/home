import type { Metadata } from 'next';
import { READING } from '@/lib/areas';
import { AreaLayout } from '@/components/shell/AreaLayout';

export const metadata: Metadata = { title: READING.name };

/** 읽을거리 영역의 뼈대. 상단 바·네비·토스트·링크 저장 시트를 여기서 한 번 그린다 */
export default function ReadingLayout({ children }: { children: React.ReactNode }) {
  return <AreaLayout slug={READING.slug}>{children}</AreaLayout>;
}
