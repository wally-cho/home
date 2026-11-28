import 'server-only';
import { cache } from 'react';
import { db, BOOK_ID, type Db } from './db';
import type { CategoryRow, MethodRow } from './types';

export const getCategories = cache(async function getCategories(
  d: Db = db,
): Promise<CategoryRow[]> {
  return d.query<CategoryRow>(
    `SELECT id, name, sort_order, hue, is_fallback, hidden_at
       FROM category WHERE book_id = ?
      ORDER BY sort_order, id`,
    [BOOK_ID],
  );
});

/** 입력 화면에 보일 카테고리. 숨긴 것은 뺀다 */
export const getVisibleCategories = cache(async function getVisibleCategories(
  d: Db = db,
): Promise<CategoryRow[]> {
  return (await getCategories(d)).filter((c) => !c.hidden_at);
});

export const getMethods = cache(async function getMethods(d: Db = db): Promise<MethodRow[]> {
  return d.query<MethodRow>(
    `SELECT id, name, sort_order FROM method WHERE book_id = ? ORDER BY sort_order, id`,
    [BOOK_ID],
  );
});
