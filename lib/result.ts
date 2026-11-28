/**
 * 서버 액션의 반환 모양. 서버와 클라이언트가 함께 읽는다(DB 코드를 섞지 않는다).
 *
 * **예상된 실패는 던지지 않고 돌려준다.** 운영 빌드의 Next는 서버에서 던진 오류의 문구를
 * 지우고 `digest`만 클라이언트에 보낸다. 그래서 '종료월이 시작월보다 앞섭니다' 같은 문구를
 * throw로 보내면 사용자에게는 일반 오류만 뜬다. dev는 문구를 그대로 넘기므로 **로컬에서는
 * 절대 재현되지 않는다.** 입력 검증·사용 중인 수단·네이버 연결 실패처럼 사용자가 고칠 수
 * 있는 실패는 `{ ok: false, error }`로 온다. 로그인 만료나 DB 장애 같은 예상 밖의 오류는
 * 그대로 던진다.
 */
export type ActionResult<T = undefined> = { ok: true; data: T } | { ok: false; error: string };

/**
 * 클라이언트에서 결과를 풀어 쓴다. 실패면 그 문구로 던지므로 화면 코드는
 * `try { const { id } = unwrap(await addEntry(x)) } catch (e) { toast(e.message) }`를 그대로 쓴다.
 */
export function unwrap<T>(r: ActionResult<T>): T {
  if (!r.ok) throw new Error(r.error);
  return r.data;
}
