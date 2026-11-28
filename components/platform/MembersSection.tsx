'use client';

import { useState } from 'react';
import { saveMemberColor, saveMemberName } from '@/lib/actions';
import { unwrap } from '@/lib/result';
import { useToast } from '../ui/Toast';
import { Section } from '../ui/Section';
import { Card } from '../ui/Card';
import { PERSON_COLORS, type Member } from '../todo/format';

/** 이름 최대 길이. 할 일 줄·칩에 들어가야 한다 */
export const NAME_MAX = 8;

/**
 * 서비스 설정의 `구성원`. 이름과 사람색을 고친다 - 할 일의 담당·끝낸 사람이 이 이름으로 보인다.
 * 구성원을 더하거나 지우는 칸은 없다 - 누가 들어오는지는 허용 목록(환경변수)이 정한다.
 *
 * 이름은 칸을 떠날 때 저장한다(일정 설정의 이름 칸과 같다). 색은 점을 누르면 그 줄 아래에 견본이
 * 펼쳐지고, 고르면 저장하고 접힌다. 상대가 쓰는 색에는 그 사람의 첫 글자를 얹는다(고를 수는 있다).
 */
export function MembersSection({ members: initial, me }: { members: Member[]; me: string | null }) {
  const toast = useToast();
  const [members, setMembers] = useState(initial);
  const [picking, setPicking] = useState<string | null>(null);
  // 고치고 있는 이름 칸. 새로고침으로 새 값이 와도 그 칸만은 치던 글자를 둔다
  const [editing, setEditing] = useState<string | null>(null);

  // 상대가 이름·색을 바꾼 것이 새로고침 뒤에 보이도록 서버 값을 받아들인다
  const [seen, setSeen] = useState(initial);
  if (initial !== seen) {
    setSeen(initial);
    setMembers(
      initial.map((m) => {
        const typing = m.kakao_id === editing && members.find((x) => x.kakao_id === m.kakao_id);
        return typing ? { ...m, name: typing.name } : m;
      }),
    );
  }

  const nameOf = (id: string) => initial.find((x) => x.kakao_id === id)?.name ?? '';
  const restoreName = (id: string) =>
    setMembers((list) => list.map((x) => (x.kakao_id === id ? { ...x, name: nameOf(id) } : x)));

  const saveName = async (m: Member, raw: string) => {
    // 서버처럼 글자(코드 포인트)로 자른다. UTF-16으로 자르면 이모지가 반쪽 난다
    const name = [...raw.trim()].slice(0, NAME_MAX).join('');
    // 비우고 떠나면 원래 이름으로 - 빈 칸이 저장된 것처럼 남으면 안 된다
    if (!name) return restoreName(m.kakao_id);
    if (name === nameOf(m.kakao_id)) return;
    try {
      unwrap(await saveMemberName(m.kakao_id, name));
      toast('이름을 바꿨습니다');
    } catch (e) {
      restoreName(m.kakao_id);
      toast((e as Error).message || '저장하지 못했습니다');
    }
  };

  const pick = async (m: Member, hue: number) => {
    const prev = m.hue;
    setPicking(null);
    setMembers((list) => list.map((x) => (x.kakao_id === m.kakao_id ? { ...x, hue } : x)));
    try {
      unwrap(await saveMemberColor(m.kakao_id, hue));
    } catch (e) {
      setMembers((list) => list.map((x) => (x.kakao_id === m.kakao_id ? { ...x, hue: prev } : x)));
      toast((e as Error).message || '저장하지 못했습니다');
    }
  };

  if (members.length === 0) return null;

  return (
    <Section title="구성원">
      <Card flush>
        {members.map((m) => {
          const color = PERSON_COLORS[m.hue % PERSON_COLORS.length];
          // 다른 사람이 쓰는 색 → 그 사람. 견본은 제 색 그대로 두고 그 사람의 첫 글자를 얹는다 -
          // 흐리게 칠하면 다른 색(살구색)으로 읽힌다
          const takenBy = new Map(
            members
              .filter((x) => x.kakao_id !== m.kakao_id)
              .map((x) => [x.hue % PERSON_COLORS.length, x.name] as const),
          );
          return (
            <div key={m.kakao_id} className="svc-member">
              <div className="svc-row">
                <button
                  type="button"
                  className="svc-dot"
                  aria-label={`${m.name} 색 바꾸기`}
                  aria-expanded={picking === m.kakao_id}
                  onClick={() => setPicking(picking === m.kakao_id ? null : m.kakao_id)}
                >
                  <i style={{ background: color }} aria-hidden="true" />
                </button>
                <input
                  className="svc-name"
                  value={m.name}
                  maxLength={NAME_MAX}
                  aria-label={`${m.kakao_id === me ? '내' : m.name} 이름`}
                  onChange={(e) =>
                    setMembers((list) =>
                      list.map((x) =>
                        x.kakao_id === m.kakao_id ? { ...x, name: e.target.value } : x,
                      ),
                    )
                  }
                  onFocus={() => setEditing(m.kakao_id)}
                  onBlur={(e) => {
                    setEditing(null);
                    void saveName(m, e.target.value);
                  }}
                />
                {m.kakao_id === me && <span className="svc-me">나</span>}
              </div>
              {picking === m.kakao_id && (
                <div className="svc-swatches" role="radiogroup" aria-label={`${m.name} 색`}>
                  {PERSON_COLORS.map((c, i) => {
                    const owner = takenBy.get(i);
                    return (
                      <button
                        key={c}
                        type="button"
                        role="radio"
                        aria-checked={m.hue % PERSON_COLORS.length === i}
                        aria-label={`색 ${i + 1}${owner ? `, ${owner} 색` : ''}`}
                        className={'svc-swatch' + (owner ? ' is-taken' : '')}
                        onClick={() => void pick(m, i)}
                      >
                        <i style={{ background: c }} aria-hidden="true">
                          {owner ? [...owner][0] : null}
                        </i>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </Card>
    </Section>
  );
}
