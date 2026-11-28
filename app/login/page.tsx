import { signIn, auth } from '@/auth';
import { redirect } from 'next/navigation';
import { Wordmark } from '@/components/shell/Wordmark';

export const dynamic = 'force-dynamic';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const session = await auth();
  if (session?.user?.kakaoId) redirect('/');
  const { error } = await searchParams;

  return (
    <main className="login">
      <div className="login-mark">
        <Wordmark size={36} as="h1" />
        <p>둘이 쓰는 집 살림</p>
      </div>

      <div className="login-foot">
        {error && (
          <p className="login-error" role="alert">
            허용된 계정이 아닙니다
          </p>
        )}
        <form
          action={async () => {
            'use server';
            await signIn('kakao', { redirectTo: '/' });
          }}
        >
          <button className="login-kakao" type="submit">
            카카오로 시작하기
          </button>
        </form>
      </div>
    </main>
  );
}
