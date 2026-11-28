/** 그 전날(YYYY-MM-DD). 서버 페이지와 화면이 같이 쓴다 - 'use client' 파일에 두면 서버에서 못 부른다 */
export function yesterdayOf(ymd: string): string {
  const t = new Date(
    Number(ymd.slice(0, 4)),
    Number(ymd.slice(5, 7)) - 1,
    Number(ymd.slice(8, 10)) - 1,
  );
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
}
