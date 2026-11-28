import { describe, expect, it, vi, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { Sheet, afterSheetClose, useSheetLeave } from '@/components/ui/Sheet';

/**
 * 뒤로 가기가 시트를 닫는다(UX 리뷰 막힘 1). jsdom의 history는 실제처럼 back()이 비동기로
 * popstate를 보낸다.
 */
const top = () => (window.history.state as { __sheet?: string } | null)?.__sheet;

function Host({ nested }: { nested?: boolean }) {
  const [a, setA] = useState(false);
  const [b, setB] = useState(false);
  return (
    <>
      <button onClick={() => setA(true)}>A 열기</button>
      <Sheet open={a} onClose={() => setA(false)} title="A">
        {nested && <button onClick={() => setB(true)}>B 열기</button>}
        <button onClick={() => setA(false)}>A 닫기</button>
      </Sheet>
      <Sheet open={b} onClose={() => setB(false)} title="B">
        <button onClick={() => setB(false)}>B 닫기</button>
      </Sheet>
    </>
  );
}

afterEach(() => {
  document.body.className = '';
  window.history.replaceState(null, '');
});

describe('sheet history', () => {
  it('pushes an entry that keeps the existing state, and back closes the sheet', async () => {
    window.history.replaceState({ __NA: true, keep: 1 }, '');
    const len = window.history.length;
    render(<Host />);
    fireEvent.click(screen.getByRole('button', { name: 'A 열기' }));
    expect(window.history.length).toBe(len + 1);
    expect(window.history.state).toMatchObject({ __NA: true, keep: 1 });
    expect(top()).toMatch(/^sheet-/);
    act(() => window.history.back());
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'A' })).toBeNull());
    expect(top()).toBeUndefined();
  });

  it('removes its entry when closed from the UI', async () => {
    render(<Host />);
    fireEvent.click(screen.getByRole('button', { name: 'A 열기' }));
    expect(top()).toMatch(/^sheet-/);
    fireEvent.click(screen.getByRole('button', { name: 'A 닫기' }));
    await waitFor(() => expect(top()).toBeUndefined());
  });

  it('closes nested sheets one back at a time', async () => {
    render(<Host nested />);
    fireEvent.click(screen.getByRole('button', { name: 'A 열기' }));
    const a = top();
    fireEvent.click(screen.getByRole('button', { name: 'B 열기' }));
    expect(top()).not.toBe(a);
    act(() => window.history.back());
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'B' })).toBeNull());
    expect(screen.getByRole('dialog', { name: 'A' })).toBeInTheDocument();
    expect(top()).toBe(a);
    // 위 시트를 버튼으로 닫아도 아래 시트는 남는다
    fireEvent.click(screen.getByRole('button', { name: 'B 열기' }));
    fireEvent.click(screen.getByRole('button', { name: 'B 닫기' }));
    await waitFor(() => expect(top()).toBe(a));
    expect(screen.getByRole('dialog', { name: 'A' })).toBeInTheDocument();
  });

  it('leaves its entry for a link that navigates away (the link replaces it)', async () => {
    const replaced = vi.fn();
    function Leaver({ close }: { close: () => void }) {
      const leave = useSheetLeave();
      return (
        <button
          onClick={() => {
            leave();
            close();
            // 라우터의 replace 대신
            window.history.replaceState({ page: 'next' }, '');
            replaced();
          }}
        >
          가기
        </button>
      );
    }
    function LinkHost() {
      const [open, setOpen] = useState(true);
      return (
        <Sheet open={open} onClose={() => setOpen(false)} title="S">
          <Leaver close={() => setOpen(false)} />
        </Sheet>
      );
    }
    render(<LinkHost />);
    expect(top()).toMatch(/^sheet-/);
    fireEvent.click(screen.getByRole('button', { name: '가기' }));
    await new Promise((r) => setTimeout(r, 20));
    expect(replaced).toHaveBeenCalled();
    // 뒤로 가지 않았다 - 새 화면이 시트의 항목 자리에 있다
    expect(window.history.state).toEqual({ page: 'next' });
  });

  it('runs a follow-up after the sheet entry is gone, or soon if there is none', async () => {
    const fn = vi.fn();
    afterSheetClose(fn, 30);
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(fn).toHaveBeenCalledTimes(1);
    const late = vi.fn();
    afterSheetClose(late, 10);
    await new Promise((r) => setTimeout(r, 30));
    expect(late).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
