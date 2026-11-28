import 'server-only';
import type { Db } from '../db';
import { buildDigest, prepareDigest } from '../reading/digest';

/**
 * 시각형 종류마다 문구를 만드는 함수. `build`가 null이면 보낼 것이 없다(→ skipped, 보내지 않는다).
 * `prepare`는 보내기 직전에 한 번 - 읽을거리는 그 사람의 낡은 피드를 이때 가져온다(배치가 아니다).
 * 빌더는 영역의 것이라 그 영역 파일에 두고 여기서 키로 묶기만 한다.
 */
export type Builder = {
  prepare?: (kakaoId: string, d: Db) => Promise<void>;
  build: (
    kakaoId: string,
    now: Date,
    d: Db,
  ) => Promise<{ title: string; body: string; url: string } | null>;
};

export const BUILDERS: Record<string, Builder> = {
  'reading.digest': { prepare: prepareDigest, build: buildDigest },
};
