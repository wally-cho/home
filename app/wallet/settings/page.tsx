import { redirect } from 'next/navigation';
import { currentUser } from '@/auth';
import { getCategories, getMethods } from '@/lib/categories';
import { getGroupMethods } from '@/lib/plan';
import { SettingsScreen } from '@/components/SettingsScreen';

export const dynamic = 'force-dynamic';

export default async function SettingsPage() {
  // 허용 목록에 있는지 요청마다 확인한다. 목록에서 빠지면 다음 요청부터 막힌다
  if (!(await currentUser())) redirect('/login');

  // 설정은 특정 달에 매이지 않는다. 이번 달 카테고리별 금액은 기록 화면의 칩이 맡는다
  const [categories, methods, groups] = await Promise.all([
    getCategories(),
    getMethods(),
    getGroupMethods(),
  ]);

  return (
    <SettingsScreen
      categories={categories}
      methods={methods.map((mm) => ({
        id: mm.id,
        name: mm.name,
        groups: groups.filter((g) => g.method_id === mm.id).map((g) => g.name),
      }))}
    />
  );
}
