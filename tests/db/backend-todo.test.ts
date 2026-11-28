import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ensureMember, getMembers, getMembersCached, memberRows } from '@/lib/members';
import { doneStats, getDoneTodos, getOpenTodos, todoCounts } from '@/lib/todo';
import { todoSummary, SUMMARIES } from '@/lib/hub';
import { unwrap } from '@/lib/result';
import { describeDb, one, q } from './helpers';

/**
 * 할 일 영역과 구성원. 결과는 DB를 직접 읽어서 본다.
 */

const m = vi.hoisted(() => ({
  currentUser: vi.fn(async (): Promise<string | null> => '111'),
  session: null as null | { user: { kakaoId: string; name: string } },
  revalidatePath: vi.fn(),
}));

vi.mock('@/auth', () => ({
  currentUser: m.currentUser,
  signOut: vi.fn(),
  auth: async () => m.session,
  isAllowed: (id: string) => ['111', '222'].includes(id),
}));
vi.mock('next/cache', () => ({ revalidatePath: m.revalidatePath }));

const A = await import('@/lib/actions');

beforeEach(() => {
  m.session = null;
  vi.stubEnv('ALLOWED_KAKAO_IDS', '111,222');
  m.currentUser.mockImplementation(async () => '111');
  m.revalidatePath.mockClear();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

function setToday(ymd: string) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${ymd}T03:00:00Z`));
}

const todo = (id: number) =>
  one<Record<string, unknown>>(
    `SELECT title, assignee, due_on, repeat_rule, done_by, done_at IS NOT NULL AS done,
            deleted_at IS NOT NULL AS deleted, next_id, updated_at IS NOT NULL AS edited
       FROM todo WHERE id = ?`,
    [id],
  );

// ── 구성원 ──────────────────────────────────────────────────

describeDb('members', () => {
  it('creates a row for each allowed id on first read, in allow-list order, and nothing on the next read', async () => {
    expect(await q(`SELECT * FROM member`)).toEqual([]);
    const first = await getMembers();
    expect(first.map((r) => [r.kakao_id, r.name, r.hue])).toEqual([
      ['111', '구성원 1', 0],
      ['222', '구성원 2', 1],
    ]);
    await getMembers();
    expect(await one(`SELECT COUNT(*) AS n FROM member`)).toEqual({ n: 2 });
  });

  it('adds only the newly allowed person and stops showing removed ones, keeping their names readable', async () => {
    await getMembers();
    vi.stubEnv('ALLOWED_KAKAO_IDS', '222,333');
    expect((await getMembers()).map((r) => r.kakao_id)).toEqual(['222', '333']);
    expect((await getMembers()).find((r) => r.kakao_id === '333')?.name).toBe('구성원 2');
    expect(Object.fromEntries((await memberRows()).map((r) => [r.kakao_id, r.name]))).toMatchObject(
      {
        '111': '구성원 1',
        '222': '구성원 2',
      },
    );
  });

  it('returns nothing for an empty or open-to-everyone allow list', async () => {
    vi.stubEnv('ALLOWED_KAKAO_IDS', '*');
    expect(await getMembers()).toEqual([]);
    expect(await q(`SELECT * FROM member`)).toEqual([]);
  });

  it('renames (cut to 8) and recolors an allowed member, creating the row first if needed, and refuses others', async () => {
    unwrap(await A.saveMemberName('222', '  나래나래나래나래나래  '));
    expect((await getMembers()).find((r) => r.kakao_id === '222')?.name).toBe('나래나래나래나래');
    unwrap(await A.saveMemberColor('222', 4));
    unwrap(await A.saveMember('111', { name: '가람', hue: 5 }));
    expect((await getMembers()).map((r) => [r.kakao_id, r.name, r.hue])).toEqual([
      ['111', '가람', 5],
      ['222', '나래나래나래나래', 4],
    ]);
    expect(await A.saveMemberName('999', '남')).toEqual({
      ok: false,
      error: '구성원을 찾을 수 없습니다',
    });
    expect(await A.saveMemberName('111', '  ')).toMatchObject({ ok: false });
    expect(await A.saveMemberColor('111', 6)).toEqual({ ok: false, error: '잘못된 색입니다' });
    expect(await A.saveMemberColor('111', 1.5)).toMatchObject({ ok: false });
    expect(m.revalidatePath).toHaveBeenCalledWith('/', 'layout');
  });

  it('ensureMember (sign-in) inserts with the Kakao nickname and the first unused color, and follows a changed nickname', async () => {
    await ensureMember('222', '나래아주긴닉네임입니다');
    await ensureMember('111', '');
    await ensureMember('222', '다른닉네임');
    expect((await getMembers()).map((r) => [r.kakao_id, r.name, r.hue])).toEqual([
      ['111', '구성원 1', 1],
      ['222', '다른닉네임', 0],
    ]);
  });
});

// ── 할 일 쓰기 ──────────────────────────────────────────────

describeDb('todo actions', () => {
  it('adds with just a title as together, no due date, and revalidates the todo area and the hub', async () => {
    const { id } = unwrap(await A.addTodo({ title: '세탁소' }));
    expect(await todo(id)).toMatchObject({
      title: '세탁소',
      assignee: null,
      due_on: null,
      repeat_rule: null,
      done: 0,
    });
    expect(await one(`SELECT created_by FROM todo WHERE id = ?`, [id])).toEqual({
      created_by: '111',
    });
    const paths = m.revalidatePath.mock.calls.map((c) => c[0]);
    expect(paths).toEqual(expect.arrayContaining(['/todo', '/']));
  });

  it('refuses bad input as a result, not a throw, and writes nothing', async () => {
    expect(await A.addTodo({ title: ' ' })).toMatchObject({ ok: false });
    expect(await A.addTodo({ title: 'a', assignee: '999' })).toEqual({
      ok: false,
      error: '담당을 다시 골라주세요',
    });
    expect(await A.addTodo({ title: 'a', repeatRule: 'yearly' })).toMatchObject({ ok: false });
    expect(await one(`SELECT COUNT(*) AS n FROM todo`)).toEqual({ n: 0 });
    m.currentUser.mockImplementation(async () => null);
    await expect(A.addTodo({ title: 'a' })).rejects.toThrow('로그인이 필요합니다');
  });

  it('updates and marks the row as edited', async () => {
    const { id } = unwrap(await A.addTodo({ title: '관리비' }));
    unwrap(
      await A.updateTodo({
        id,
        title: '관리비 내기',
        assignee: '222',
        dueOn: '2026-12-25',
        repeatRule: 'monthly:25',
      }),
    );
    expect(await todo(id)).toMatchObject({
      title: '관리비 내기',
      assignee: '222',
      due_on: '2026-12-25',
      repeat_rule: 'monthly:25',
      edited: 1,
    });
  });

  it('completes a one-off todo without creating another, and twice is a no-op', async () => {
    const { id } = unwrap(await A.addTodo({ title: '우체국', dueOn: '2026-11-28' }));
    expect(unwrap(await A.completeTodo(id))).toEqual({ nextId: null, nextDue: null, alreadyDone: false });
    expect(unwrap(await A.completeTodo(id))).toEqual({ nextId: null, nextDue: null, alreadyDone: true });
    expect(await todo(id)).toMatchObject({ done: 1, done_by: '111' });
    expect(await one(`SELECT COUNT(*) AS n FROM todo`)).toEqual({ n: 1 });
  });

  it('completes a repeating todo and creates the next occurrence in the same go', async () => {
    setToday('2026-12-29');
    const { id } = unwrap(
      await A.addTodo({
        title: '분리수거',
        assignee: '222',
        dueOn: '2026-12-29',
        repeatRule: 'weekly:2',
        memo: '화요일',
      }),
    );
    const { nextId, nextDue } = unwrap(await A.completeTodo(id));
    expect(nextDue).toBe('2027-01-05');
    expect(await todo(nextId!)).toMatchObject({
      title: '분리수거',
      assignee: '222',
      due_on: '2027-01-05',
      repeat_rule: 'weekly:2',
      done: 0,
      edited: 0,
    });
    expect((await todo(id))?.next_id).toBe(nextId);
  });

  it('monthly 31 finished on Jan 31 comes back on Feb 28', async () => {
    setToday('2027-01-31');
    const { id } = unwrap(
      await A.addTodo({ title: '월말 정산', dueOn: '2027-01-31', repeatRule: 'monthly:31' }),
    );
    const { nextId } = unwrap(await A.completeTodo(id));
    expect((await todo(nextId!))?.due_on).toBe('2027-02-28');
  });

  it('a repeat finished late comes back after today, not overdue again', async () => {
    setToday('2026-11-28'); // 토요일
    const { id } = unwrap(
      await A.addTodo({ title: '분리수거', dueOn: '2026-11-19', repeatRule: 'weekly:4' }),
    );
    expect(unwrap(await A.completeTodo(id)).nextDue).toBe('2026-12-03'); // 다음 목요일
  });

  it('reopening removes the untouched next occurrence and keeps the repeat on the original', async () => {
    setToday('2026-11-28');
    const { id } = unwrap(
      await A.addTodo({ title: '물 주기', dueOn: '2026-11-28', repeatRule: 'daily' }),
    );
    const { nextId } = unwrap(await A.completeTodo(id));
    expect(unwrap(await A.reopenTodo(id))).toMatchObject({ repeatMoved: false });
    expect(await todo(id)).toMatchObject({
      done: 0,
      done_by: null,
      repeat_rule: 'daily',
      next_id: null,
    });
    expect(await todo(nextId!)).toBeUndefined();
  });

  it('reopening after the next occurrence was edited or finished opens the original without its repeat', async () => {
    setToday('2026-11-28');
    for (const touch of ['edit', 'done'] as const) {
      const { id } = unwrap(
        await A.addTodo({ title: touch, dueOn: '2026-11-28', repeatRule: 'daily' }),
      );
      const { nextId } = unwrap(await A.completeTodo(id));
      if (touch === 'edit')
        unwrap(
          await A.updateTodo({
            id: nextId!,
            title: '고친 회차',
            repeatRule: 'daily',
            dueOn: '2026-11-30',
          }),
        );
      if (touch === 'done')
        await q(`UPDATE todo SET done_at = NOW(), done_by = '222' WHERE id = ?`, [nextId]);
      expect(unwrap(await A.reopenTodo(id)), touch).toMatchObject({ repeatMoved: true });
      expect(await todo(id), touch).toMatchObject({ done: 0, repeat_rule: null });
      expect((await todo(nextId!))?.repeat_rule, touch).toBe('daily');
    }
  });

  it('reopening after the next occurrence was deleted removes it and gives the repeat back', async () => {
    setToday('2026-11-28');
    const { id } = unwrap(
      await A.addTodo({ title: '지운 회차', dueOn: '2026-11-28', repeatRule: 'daily' }),
    );
    const { nextId } = unwrap(await A.completeTodo(id));
    unwrap(await A.deleteTodo(nextId!));
    expect(unwrap(await A.reopenTodo(id))).toMatchObject({ repeatMoved: false });
    expect(await todo(nextId!)).toBeUndefined();
    expect((await todo(id))?.repeat_rule).toBe('daily');
  });

  it('reopening an open todo does nothing', async () => {
    const { id } = unwrap(await A.addTodo({ title: '안 끝낸 일' }));
    expect(unwrap(await A.reopenTodo(id))).toMatchObject({ repeatMoved: false });
  });

  it('a repeat added without a due date is due today', async () => {
    setToday('2026-11-28');
    const { id } = unwrap(await A.addTodo({ title: '물 주기', repeatRule: 'daily' }));
    expect((await todo(id))?.due_on).toBe('2026-11-28');
  });

  it('deletes softly and restores', async () => {
    const { id } = unwrap(await A.addTodo({ title: '버릴 것' }));
    unwrap(await A.deleteTodo(id));
    expect(await getOpenTodos()).toEqual([]);
    unwrap(await A.restoreTodo(id));
    expect((await getOpenTodos()).map((t) => t.id)).toEqual([id]);
  });

  it('leaves a todo of another book alone', async () => {
    const r = (await q(
      `INSERT INTO todo (book_id, title, repeat_rule, due_on) VALUES (2, '남의 일', 'daily', '2026-11-28')`,
    )) as unknown as { insertId: number };
    const id = Number(r.insertId);
    expect(unwrap(await A.completeTodo(id))).toEqual({ nextId: null, nextDue: null, alreadyDone: false });
    unwrap(await A.deleteTodo(id));
    unwrap(await A.updateTodo({ id, title: '바꿈' }));
    expect(await todo(id)).toMatchObject({ title: '남의 일', done: 0, deleted: 0 });
  });
});

// ── 읽기 · 허브 ─────────────────────────────────────────────

describeDb('todo reads and the hub card', () => {
  async function seed() {
    const ids: number[] = [];
    for (const [title, due] of [
      ['밀린 일', '2026-11-20'],
      ['오늘 일', '2026-11-28'],
      ['오늘 또', '2026-11-28'],
      ['다음 주', '2026-12-02'],
      ['언젠가', null],
    ] as const) {
      ids.push(unwrap(await A.addTodo({ title, dueOn: due })).id);
    }
    return ids;
  }

  it('lists only open todos (no done rows) by due date, and done ones most recent first', async () => {
    const ids = await seed();
    await q(`UPDATE todo SET done_at = '2026-11-27 10:00:00', done_by = '111' WHERE id = ?`, [
      ids[3],
    ]);
    await q(`UPDATE todo SET done_at = '2026-11-28 10:00:00', done_by = '222' WHERE id = ?`, [
      ids[4],
    ]);
    const open = await getOpenTodos();
    expect(open.map((t) => t.title)).toEqual(['밀린 일', '오늘 일', '오늘 또']);
    expect(open[0].due_on).toBe('2026-11-20');
    const { rows } = await getDoneTodos('2026-11-28');
    expect(rows.map((t) => [t.title, t.done_at, t.done_by])).toEqual([
      ['언젠가', '2026-11-28 10:00:00', '222'],
      ['다음 주', '2026-11-27 10:00:00', '111'],
    ]);
  });

  it('counts today, overdue and open', async () => {
    await seed();
    expect(await todoCounts('2026-11-28')).toEqual({ today: 2, overdue: 1, open: 5 });
  });

  it('with something overdue says 밀린 일 N건 in red, then 오늘 N건 and the first titles', async () => {
    await seed();
    const s = await todoSummary({ now: new Date('2026-11-28T03:00:00Z') });
    expect(s).toEqual({
      headline: '밀린 일 1건',
      tone: 'neg',
      lines: ['오늘 2건', '밀린 일 · 오늘 일'],
      href: '/todo',
    });
    expect(SUMMARIES.todo).toBe(todoSummary);
  });

  it('with today items says 오늘 할 일 N건 with titles and the split by person, calling the viewer 나', async () => {
    await getMembers();
    unwrap(await A.saveMemberName('222', '나래'));
    unwrap(await A.addTodo({ title: '분리수거', dueOn: '2026-11-28' }));
    unwrap(await A.addTodo({ title: '관리비 이체', dueOn: '2026-11-28', assignee: '222' }));
    unwrap(await A.addTodo({ title: '세탁소', dueOn: '2026-11-28', assignee: '111' }));
    const now = new Date('2026-11-28T03:00:00Z');
    expect(await todoSummary({ now, viewer: '111' })).toEqual({
      headline: '오늘 할 일 3건',
      tone: 'ok',
      lines: ['분리수거 · 관리비 이체', '나 1 · 나래 1 · 같이 1'],
      href: '/todo',
    });
    // 보는 사람을 모르면 이름으로 부른다
    expect((await todoSummary({ now })).lines[1]).toBe('구성원 1 1 · 나래 1 · 같이 1');
  });

  it('with nothing today names the next one, and says 할 일 없음 when empty', async () => {
    const now = new Date('2026-11-28T03:00:00Z'); // 토
    expect(await todoSummary({ now })).toEqual({
      headline: '할 일 없음',
      tone: 'muted',
      lines: [],
      href: '/todo',
    });
    unwrap(await A.addTodo({ title: '언젠가' }));
    expect(await todoSummary({ now })).toMatchObject({ headline: '오늘 할 일 없음', lines: [] });
    unwrap(await A.addTodo({ title: '자동차 검사', dueOn: '2026-12-20' }));
    expect((await todoSummary({ now })).lines).toEqual(['다음: 12/20 (일) 자동차 검사']);
    unwrap(await A.addTodo({ title: '장보기', dueOn: '2026-12-04' }));
    expect((await todoSummary({ now })).lines).toEqual(['다음: 금요일 장보기']);
    unwrap(await A.addTodo({ title: '우체국', dueOn: '2026-11-29' }));
    expect(await todoSummary({ now })).toMatchObject({
      headline: '오늘 할 일 없음',
      tone: 'muted',
      lines: ['다음: 내일 우체국'],
    });
  });

  it('cuts long title lines at 30 characters', async () => {
    unwrap(
      await A.addTodo({ title: '아주 긴 제목이 들어간 오늘 할 일 하나', dueOn: '2026-11-28' }),
    );
    unwrap(await A.addTodo({ title: '또 하나의 긴 제목을 가진 오늘 할 일', dueOn: '2026-11-28' }));
    const s = await todoSummary({ now: new Date('2026-11-28T03:00:00Z') });
    expect([...s.lines[0]].length).toBeLessThanOrEqual(30);
    expect(s.lines[0].endsWith('…')).toBe(true);
  });

  it('uses the KST date: 23:30 UTC on the 27th is already the 28th in Seoul', async () => {
    unwrap(await A.addTodo({ title: '오늘 일', dueOn: '2026-11-28' }));
    expect((await todoSummary({ now: new Date('2026-11-27T15:30:00Z') })).headline).toBe(
      '오늘 할 일 1건',
    );
  });
});

describeDb('done todos and weekly stats', () => {
  async function done(title: string, at: string, by = '111') {
    const { id } = unwrap(await A.addTodo({ title }));
    await q(`UPDATE todo SET done_at = ?, done_by = ? WHERE id = ?`, [at, by, id]);
    return id;
  }

  it('returns the last 60 days in full and older ones 50 at a time behind 더 보기', async () => {
    // 오늘 2026-11-28(KST). 60일 창은 9/30 00:00 KST = 9/29 15:00 UTC부터
    await done('창 안 마지막', '2026-09-29 15:00:00');
    await done('창 밖 처음', '2026-09-29 14:59:59');
    await done('어제', '2026-11-27 01:00:00', '222');
    for (let i = 0; i < 51; i++)
      await done(`옛일 ${i}`, `2026-0${i < 30 ? 7 : 6}-01 0${i % 10}:00:00`);
    const first = await getDoneTodos('2026-11-28');
    expect(first.rows.map((t) => t.title)).toEqual(['어제', '창 안 마지막']);
    expect(first.hasMore).toBe(true);
    const second = await getDoneTodos('2026-11-28', 1);
    expect(second.rows).toHaveLength(52);
    expect(second.rows[2].title).toBe('창 밖 처음');
    expect(second.hasMore).toBe(true);
    const third = await getDoneTodos('2026-11-28', 2);
    expect(third.rows).toHaveLength(2 + 52);
    expect(third.hasMore).toBe(false);
  });

  it('counts this week (Mon-Sun, KST) by who finished', async () => {
    // 2026-11-28은 토요일. 이번 주 = 11/23(월) 00:00 KST = 11/22 15:00 UTC 부터
    await done('월요일 새벽', '2026-11-22 15:00:00', '111');
    await done('지난 일요일 밤', '2026-11-22 14:59:59', '111');
    await done('토요일', '2026-11-28 02:00:00', '222');
    await done('토요일 또', '2026-11-28 03:00:00', '222');
    expect(await doneStats('2026-11-28')).toEqual({ total: 3, byMember: { '111': 1, '222': 2 } });
    expect(await doneStats('2026-11-30')).toEqual({ total: 0, byMember: {} });
  });
});

// ── 리뷰에서 나온 것 ────────────────────────────────────────

describeDb('member names follow the Kakao nickname until someone sets one (M2)', () => {
  const nameOf = async (id: string) => (await memberRows()).find((r) => r.kakao_id === id)?.name;

  it('replaces the 구성원 N placeholder with the nickname at the next sign-in', async () => {
    await getMembers(); // 화면이 먼저 읽어 자리표시를 만든다
    expect(await nameOf('222')).toBe('구성원 2');
    await ensureMember('222', '나래');
    expect(await nameOf('222')).toBe('나래');
    await ensureMember('222', '나래바꾼닉');
    expect(await nameOf('222')).toBe('나래바꾼닉');
  });

  it('takes the viewer nickname from the session on an ordinary request, without signing in again', async () => {
    await getMembers();
    m.session = { user: { kakaoId: '111', name: '가람' } };
    expect((await getMembersCached()).map((r) => r.name)).toEqual(['가람', '구성원 2']);
  });

  it('never overwrites a name set in settings, and ignores the no-nickname marker', async () => {
    unwrap(await A.saveMemberName('111', '여보'));
    await ensureMember('111', '가람');
    m.session = { user: { kakaoId: '111', name: '가람' } };
    await getMembersCached();
    expect(await nameOf('111')).toBe('여보');
    await ensureMember('222', '이름없음');
    expect(await nameOf('222')).toBe('구성원 2');
  });

  it('a failing session read does not break the member list', async () => {
    m.session = null;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect((await getMembersCached()).map((r) => r.kakao_id)).toEqual(['111', '222']);
    warn.mockRestore();
  });
});

describeDb('finished by someone else, and undoing 다시 열기 (L1, L2)', () => {
  it('completing a todo the other person already finished changes nothing and says alreadyDone', async () => {
    const { id } = unwrap(await A.addTodo({ title: '관리비' }));
    m.currentUser.mockImplementation(async () => '222');
    unwrap(await A.completeTodo(id));
    m.currentUser.mockImplementation(async () => '111');
    expect(unwrap(await A.completeTodo(id))).toEqual({
      nextId: null,
      nextDue: null,
      alreadyDone: true,
    });
    expect(await todo(id)).toMatchObject({ done_by: '222' });
    expect(unwrap(await A.addTodo({ title: '새 일' })).id).toBeGreaterThan(id);
    const fresh = unwrap(await A.addTodo({ title: '처음 끝냄' })).id;
    expect(unwrap(await A.completeTodo(fresh)).alreadyDone).toBe(false);
  });

  it('undoing a reopen restores the original finisher and time, without a second next occurrence', async () => {
    setToday('2026-11-28');
    const { id } = unwrap(
      await A.addTodo({ title: '분리수거', dueOn: '2026-11-28', repeatRule: 'daily' }),
    );
    m.currentUser.mockImplementation(async () => '222');
    unwrap(await A.completeTodo(id));
    await q(`UPDATE todo SET done_at = '2026-11-28 01:02:03' WHERE id = ?`, [id]);
    m.currentUser.mockImplementation(async () => '111');
    const r = unwrap(await A.reopenTodo(id));
    expect(r).toEqual({ repeatMoved: false, prevDoneAt: '2026-11-28 01:02:03', prevDoneBy: '222' });
    const back = unwrap(
      await A.recompleteTodo(id, { doneAt: r.prevDoneAt!, doneBy: r.prevDoneBy! }),
    );
    expect(back.nextDue).toBe('2026-11-29');
    expect(
      await one(
        `SELECT DATE_FORMAT(done_at, '%Y-%m-%d %H:%i:%s') AS at, done_by, next_id FROM todo WHERE id = ?`,
        [id],
      ),
    ).toEqual({ at: '2026-11-28 01:02:03', done_by: '222', next_id: back.nextId });
    // 열린 다음 회차는 하나뿐이다
    expect(
      await one(`SELECT COUNT(*) AS n FROM todo WHERE done_at IS NULL AND deleted_at IS NULL`),
    ).toEqual({ n: 1 });
  });

  it('undoing a reopen whose repeat moved to the next occurrence does not spawn another', async () => {
    setToday('2026-11-28');
    const { id } = unwrap(
      await A.addTodo({ title: '물 주기', dueOn: '2026-11-28', repeatRule: 'daily' }),
    );
    const { nextId } = unwrap(await A.completeTodo(id));
    unwrap(
      await A.updateTodo({
        id: nextId!,
        title: '고친 회차',
        repeatRule: 'daily',
        dueOn: '2026-11-29',
      }),
    );
    const r = unwrap(await A.reopenTodo(id));
    expect(r.repeatMoved).toBe(true);
    expect(
      unwrap(await A.recompleteTodo(id, { doneAt: r.prevDoneAt!, doneBy: r.prevDoneBy! })),
    ).toEqual({
      nextId: null,
      nextDue: null,
    });
    expect(await one(`SELECT COUNT(*) AS n FROM todo`)).toEqual({ n: 2 });
  });

  it('refuses a malformed restore, and does nothing on a todo that is already done', async () => {
    const { id } = unwrap(await A.addTodo({ title: 'a' }));
    expect(await A.recompleteTodo(id, { doneAt: 'yesterday', doneBy: '111' })).toEqual({
      ok: false,
      error: '되돌릴 수 없습니다',
    });
    expect(
      await A.recompleteTodo(id, { doneAt: '2026-11-28 01:00:00', doneBy: "1' OR 1" }),
    ).toMatchObject({
      ok: false,
    });
    unwrap(await A.completeTodo(id));
    expect(
      unwrap(await A.recompleteTodo(id, { doneAt: '2020-01-01 00:00:00', doneBy: '222' })),
    ).toEqual({
      nextId: null,
      nextDue: null,
    });
    expect(await todo(id)).toMatchObject({ done_by: '111' });
  });
});

describeDb('hub person split follows member order, not numeric key order (L3)', () => {
  it('lists members by sort_order even when a later member has the smaller numeric id', async () => {
    vi.stubEnv('ALLOWED_KAKAO_IDS', '900,15');
    unwrap(await A.saveMemberName('900', '가람'));
    unwrap(await A.saveMemberName('15', '나래'));
    unwrap(await A.addTodo({ title: 'a', dueOn: '2026-11-28', assignee: '15' }));
    unwrap(await A.addTodo({ title: 'b', dueOn: '2026-11-28', assignee: '900' }));
    const s = await todoSummary({ now: new Date('2026-11-28T03:00:00Z') });
    expect(s.lines[1]).toBe('가람 1 · 나래 1');
  });
});
