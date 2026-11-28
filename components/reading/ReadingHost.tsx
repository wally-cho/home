'use client';

import { useCallback, useState } from 'react';
import { READING } from '@/lib/areas';
import { saveLink, unsaveReading } from '@/lib/actions';
import { unwrap } from '@/lib/result';
import { useRegisterQuick } from '../shell/quick';
import { useToast } from '../ui/Toast';
import { LinkSheet } from './LinkSheet';
import { normalizeLink } from './format';

/** 영역 표의 `READING.quick.sheet`. 허브와 읽을거리의 `[+]`가 이 키로 연다 */
export const READING_SHEET = READING.quick!.sheet;

/**
 * 링크 저장 시트의 호스트. 읽을거리 영역 레이아웃과 허브에 하나씩 있다. 재료가 필요 없어 바로 연다.
 * 저장하지 않고 닫은 주소는 다음 `[+]`에 그대로 연다(다른 시트와 같은 규칙, 메모리에만).
 */
export function ReadingHost({ children }: { ym?: string; children: React.ReactNode }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const openSheet = useCallback(() => {
    setError(null);
    setOpen(true);
  }, []);
  useRegisterQuick(READING_SHEET, openSheet);

  const save = async () => {
    const link = normalizeLink(url);
    if (!link || busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await saveLink(link);
      if (!r.ok) {
        // 막힌 주소 같은 예상된 실패 - 시트를 둔 채 칸 아래에 말한다
        setError(r.error);
        return;
      }
      const { id, already } = r.data;
      setOpen(false);
      setUrl('');
      if (already) toast('이미 보관한 링크입니다');
      else
        toast('링크를 보관했습니다', async () => {
          try {
            unwrap(await unsaveReading(id));
          } catch (e) {
            toast((e as Error).message || '되돌리지 못했습니다');
          }
        });
    } catch {
      setError('저장하지 못했습니다. 다시 눌러 주세요');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {children}
      <LinkSheet
        open={open}
        url={url}
        onUrl={(v) => {
          setUrl(v);
          setError(null);
        }}
        valid={normalizeLink(url) !== null}
        busy={busy}
        error={error}
        onSave={() => void save()}
        onClose={() => {
          if (!busy) setOpen(false);
        }}
      />
    </>
  );
}
