import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { currentUser } from '@/auth';
import { transaction } from '@/lib/db';
import {
  cookieOf,
  GOOGLE_STATE_COOKIE,
  GOOGLE_STATE_PATH,
  googleRedirectUri,
  sameGoogleState,
  siteUrl,
} from '@/lib/google';
import { upsertSource } from '@/lib/calendar';

/**
 * 구글이 돌려보내는 자리. 코드를 refresh token으로 바꿔 저장한다.
 *
 * 소스의 신원은 **`(provider, account)`** 다 - 어느 서비스의 어느 계정인가.
 * `owner`는 화면에 뜨는 이름일 뿐이고 설정에서 바꿀 수 있다. 이름으로 찾으면
 * 이름을 고친 뒤 재연결할 때 옛 줄을 못 찾고 두 줄이 생긴다.
 *
 * 처음 연결할 때의 이름은 카카오 닉네임에서 가져온다. 사용자 테이블을 만들지
 * 않기로 했으므로 그것이 유일한 단서다.
 */
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  if (!(await currentUser())) return NextResponse.redirect(siteUrl('/login'));

  const back = new URL(siteUrl('/schedule/settings'));
  // 쿼리를 읽을 뿐 리디렉션 주소를 만들지 않는다. 그건 siteUrl만 한다
  const params = new URL(request.url).searchParams;
  const code = params.get('code');
  const denied = params.get('error');
  const stateOk = sameGoogleState(cookieOf(request, GOOGLE_STATE_COOKIE), params.get('state'));

  // state 쿠키는 한 번 쓰고 버린다. 어느 길로 나가든 지운다
  const leave = (cal: string) => {
    back.searchParams.set('cal', cal);
    const res = NextResponse.redirect(back);
    res.cookies.set(GOOGLE_STATE_COOKIE, '', { path: GOOGLE_STATE_PATH, maxAge: 0 });
    return res;
  };

  if (denied || !code) return leave('denied');
  // 우리가 보낸 동의 화면에서 돌아온 것이 아니다. 코드를 바꾸지도 저장하지도 않는다
  if (!stateOk) {
    console.warn('[calendar] 구글 콜백 state 불일치 - 무시함');
    return leave('fail');
  }

  const session = await auth();
  const owner = (session?.user?.name ?? '나').slice(0, 12);

  try {
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: process.env.GOOGLE_CLIENT_ID ?? '',
        client_secret: process.env.GOOGLE_CLIENT_SECRET ?? '',
        code,
        grant_type: 'authorization_code',
        redirect_uri: googleRedirectUri(),
      }),
    });
    const json = (await res.json()) as {
      refresh_token?: string;
      access_token?: string;
      error_description?: string;
    };
    if (!res.ok || !json.refresh_token) {
      // access token만 오고 refresh token이 없으면 하루 뒤에 끊긴다.
      // prompt=consent 를 빼면 재연결에서 이 상태가 된다
      throw new Error(json.error_description ?? 'refresh token을 받지 못했습니다');
    }
    const credential = json.refresh_token;

    // 어느 계정에 붙었는지 보여주려고 한 번만 묻는다
    let account: string | null = null;
    if (json.access_token) {
      const me = await fetch('https://www.googleapis.com/calendar/v3/calendars/primary', {
        headers: { authorization: `Bearer ${json.access_token}` },
      });
      if (me.ok) account = ((await me.json()) as { id?: string }).id?.slice(0, 190) ?? null;
    }

    // 계정으로 찾고, 계정을 못 읽었으면 이름으로 떨어진다(lib/calendar.ts의 upsertSource).
    // 받아온 뒤에 트랜잭션을 연다 - fetch 동안 커넥션을 붙잡지 않는다
    await transaction((tx) =>
      upsertSource(tx, { provider: 'google', account, owner, credential, by: session?.user?.kakaoId ?? null }),
    );
  } catch (err) {
    console.warn('[calendar] 구글 연결 실패', err);
    return leave('fail');
  }
  return leave('ok');
}
