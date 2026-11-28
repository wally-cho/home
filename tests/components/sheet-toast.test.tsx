import { describe, expect, it, vi, afterEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { Sheet, SHEET_OUT_MS } from '@/components/ui/Sheet';
import { ToastProvider, useToast, TOAST_MS } from '@/components/ui/Toast';

afterEach(() => {
  vi.useRealTimers();
  document.body.className = '';
});

describe('Sheet', () => {
  it('names the dialog by its title and renders a fixed footer', () => {
    render(
      <Sheet
        open
        onClose={() => {}}
        title="항목"
        headAside={<button>삭제</button>}
        footer={<button>저장</button>}
      >
        <p>본문</p>
      </Sheet>,
    );
    const dlg = screen.getByRole('dialog', { name: '항목' });
    expect(dlg).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByRole('button', { name: '삭제' })).toBeInTheDocument();
    expect(document.querySelector('.ui-sheet-foot')).toHaveTextContent('저장');
    expect(document.body).toHaveClass('sheet-open');
  });

  it('uses labelledBy when it draws no title, and the tall variant', () => {
    render(
      <Sheet open onClose={() => {}} labelledBy="d1" tall className="entry-sheet">
        <b id="d1">11월 28일</b>
      </Sheet>,
    );
    expect(screen.getByRole('dialog', { name: '11월 28일' })).toHaveClass(
      'ui-sheet',
      'is-tall',
      'entry-sheet',
    );
  });

  it('renders nothing until opened', () => {
    render(<Sheet open={false} onClose={() => {}} title="x" />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps the last content while closing, then unmounts', () => {
    vi.useFakeTimers();
    const { rerender } = render(
      <Sheet open onClose={() => {}} title="t">
        <p>내용</p>
      </Sheet>,
    );
    // 부모가 닫으면서 내용을 비운다
    rerender(<Sheet open={false} onClose={() => {}} />);
    expect(screen.getByText('내용')).toBeInTheDocument();
    expect(document.querySelector('.ui-sheet-root')).toHaveAttribute('data-state', 'closing');
    expect(document.body).not.toHaveClass('sheet-open');
    act(() => {
      vi.advanceTimersByTime(SHEET_OUT_MS);
    });
    expect(screen.queryByText('내용')).toBeNull();
  });

  it('counts open sheets so closing one keeps the nav down', () => {
    const { rerender } = render(
      <>
        <Sheet open onClose={() => {}} title="a" />
        <Sheet open onClose={() => {}} title="b" />
      </>,
    );
    rerender(
      <>
        <Sheet open={false} onClose={() => {}} title="a" />
        <Sheet open onClose={() => {}} title="b" />
      </>,
    );
    expect(document.body).toHaveClass('sheet-open');
    rerender(
      <>
        <Sheet open={false} onClose={() => {}} title="a" />
        <Sheet open={false} onClose={() => {}} title="b" />
      </>,
    );
    expect(document.body).not.toHaveClass('sheet-open');
  });

  it('closes on scrim tap and Escape', () => {
    const onClose = vi.fn();
    render(<Sheet open onClose={onClose} title="t" />);
    fireEvent.click(document.querySelector('.ui-scrim') as Element);
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.keyDown(document, { key: 'a' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('moves focus in and restores it to the opener', () => {
    function Host() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)}>열기</button>
          <Sheet open={open} onClose={() => setOpen(false)} title="t">
            <input data-autofocus aria-label="금액" />
            <button onClick={() => setOpen(false)}>닫기</button>
          </Sheet>
        </>
      );
    }
    render(<Host />);
    const opener = screen.getByRole('button', { name: '열기' });
    opener.focus();
    fireEvent.click(opener);
    expect(screen.getByLabelText('금액')).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: '닫기' }));
    expect(opener).toHaveFocus();
  });

  it('focuses the dialog itself when nothing asks for focus', () => {
    render(<Sheet open onClose={() => {}} title="t" />);
    expect(screen.getByRole('dialog')).toHaveFocus();
  });

  it('closes when dragged down past 80px, snaps back otherwise', () => {
    const onClose = vi.fn();
    render(
      <Sheet open onClose={onClose} title="t">
        <p>body</p>
      </Sheet>,
    );
    const dlg = screen.getByRole('dialog');
    const grab = document.querySelector('.ui-sheet-grab') as Element;
    // 천천히 끈다 - 누를 때 0ms, 뗄 때 1000ms
    let t = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => t);
    const slow = () => {
      t += 1000;
    };

    // 짧게 끌면 되돌아간다
    fireEvent.pointerDown(grab, { clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(dlg, { clientY: 140, pointerId: 1 });
    expect(dlg.style.transform).toBe('translateY(40px)');
    slow();
    fireEvent.pointerUp(dlg, { clientY: 140, pointerId: 1 });
    expect(dlg.style.transform).toBe('');
    expect(onClose).not.toHaveBeenCalled();

    // 80px 넘게 끌면 닫힌다
    fireEvent.pointerDown(grab, { clientY: 100, pointerId: 2 });
    fireEvent.pointerMove(dlg, { clientY: 200, pointerId: 2 });
    slow();
    fireEvent.pointerUp(dlg, { clientY: 200, pointerId: 2 });
    expect(onClose).toHaveBeenCalledTimes(1);

    // 본문에서 시작한 포인터는 끌기가 아니다
    fireEvent.pointerDown(screen.getByText('body'), { clientY: 100, pointerId: 3 });
    fireEvent.pointerMove(dlg, { clientY: 300, pointerId: 3 });
    fireEvent.pointerUp(dlg, { clientY: 300, pointerId: 3 });
    // 탭(6px 미만)은 끌기가 아니다
    fireEvent.pointerDown(grab, { clientY: 100, pointerId: 4 });
    fireEvent.pointerMove(dlg, { clientY: 103, pointerId: 4 });
    fireEvent.pointerMove(dlg, { clientY: 103, pointerId: 9 });
    fireEvent.pointerCancel(dlg, { clientY: 103, pointerId: 4 });
    expect(onClose).toHaveBeenCalledTimes(1);

    // 빠르게 튕기면 짧아도 닫힌다
    fireEvent.pointerDown(grab, { clientY: 100, pointerId: 5 });
    fireEvent.pointerMove(dlg, { clientY: 130, pointerId: 5 });
    t += 10;
    fireEvent.pointerUp(dlg, { clientY: 130, pointerId: 5 });
    expect(onClose).toHaveBeenCalledTimes(2);
    vi.restoreAllMocks();
  });

  it('lifts itself above the keyboard using visualViewport', () => {
    const listeners: Record<string, () => void> = {};
    const vv = {
      height: 844,
      offsetTop: 0,
      addEventListener: (t: string, f: () => void) => {
        listeners[t] = f;
      },
      removeEventListener: vi.fn(),
    };
    Object.defineProperty(window, 'visualViewport', { value: vv, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 844, configurable: true });
    const { unmount } = render(<Sheet open onClose={() => {}} title="t" />);
    const dlg = screen.getByRole('dialog');
    expect(dlg.style.getPropertyValue('--kb')).toBe('0px');
    vv.height = 500;
    act(() => listeners.resize());
    expect(dlg.style.getPropertyValue('--kb')).toBe('344px');
    unmount();
    expect(vv.removeEventListener).toHaveBeenCalledWith('resize', expect.any(Function));
    Object.defineProperty(window, 'visualViewport', { value: undefined, configurable: true });
  });
});

function Shower({ msg, undo, label }: { msg: string; undo?: () => void; label?: string }) {
  const toast = useToast();
  return <button onClick={() => toast(msg, undo, label)}>{msg}</button>;
}

describe('Toast', () => {
  it('announces in a polite live region that always exists', () => {
    render(
      <ToastProvider>
        <Shower msg="저장했습니다" />
      </ToastProvider>,
    );
    const region = screen.getByRole('status');
    expect(region).toHaveAttribute('aria-live', 'polite');
    expect(region).toBeEmptyDOMElement();
    fireEvent.click(screen.getByRole('button', { name: '저장했습니다' }));
    expect(region).toHaveTextContent('저장했습니다');
  });

  it('replaces the previous toast and its timer', () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <Shower msg="첫째" />
        <Shower msg="둘째" />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: '첫째' }));
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    fireEvent.click(screen.getByRole('button', { name: '둘째' }));
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    // 앞 타이머가 지워졌으므로 둘째는 아직 떠 있다
    expect(screen.getByRole('status')).toHaveTextContent('둘째');
    expect(screen.getByRole('status')).not.toHaveTextContent('첫째');
    act(() => {
      vi.advanceTimersByTime(TOAST_MS);
    });
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('runs undo and hides', () => {
    const undo = vi.fn();
    render(
      <ToastProvider>
        <Shower msg="지웠습니다" undo={undo} />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: '지웠습니다' }));
    fireEvent.click(screen.getByRole('button', { name: '되돌리기' }));
    expect(undo).toHaveBeenCalled();
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('can name its action differently', () => {
    const fix = vi.fn();
    render(
      <ToastProvider>
        <Shower msg="저장했습니다" undo={fix} label="고치기" />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: '저장했습니다' }));
    fireEvent.click(screen.getByRole('button', { name: '고치기' }));
    expect(fix).toHaveBeenCalled();
  });

  it('is a no-op outside the provider', () => {
    render(<Shower msg="밖" />);
    fireEvent.click(screen.getByRole('button'));
    expect(screen.queryByRole('status')).toBeNull();
  });
});
