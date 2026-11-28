import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const m = vi.hoisted(() => ({
  saveMemberName: vi.fn(),
  saveMemberColor: vi.fn(),
}));
vi.mock('@/lib/actions', () => ({
  saveMemberName: m.saveMemberName,
  saveMemberColor: m.saveMemberColor,
}));

import { MembersSection, NAME_MAX } from '@/components/platform/MembersSection';
import { ToastProvider } from '@/components/ui/Toast';
import { PERSON_COLORS } from '@/components/todo/format';

const members = [
  { kakao_id: 'me', name: '가람', hue: 0 },
  { kakao_id: 'you', name: '나래', hue: 1 },
];
const view = (list = members) =>
  render(
    <ToastProvider>
      <MembersSection members={list} me="me" />
    </ToastProvider>,
  );

beforeEach(() => {
  m.saveMemberName.mockReset().mockResolvedValue({ ok: true, data: undefined });
  m.saveMemberColor.mockReset().mockResolvedValue({ ok: true, data: undefined });
});

describe('MembersSection', () => {
  it('lists members with editable names, marking my row', () => {
    view();
    expect(screen.getByRole('heading', { name: '구성원' })).toBeInTheDocument();
    expect(screen.getByLabelText('내 이름')).toHaveValue('가람');
    expect(screen.getByLabelText('나래 이름')).toHaveAttribute('maxLength', String(NAME_MAX));
    expect(screen.getByText('나')).toBeInTheDocument();
  });

  it('saves a changed name on blur, trimmed, and skips an unchanged or empty one', async () => {
    view();
    const input = screen.getByLabelText('나래 이름');
    fireEvent.blur(input);
    fireEvent.change(input, { target: { value: '   ' } });
    fireEvent.blur(input);
    expect(m.saveMemberName).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: ' 다온 ' } });
    fireEvent.blur(input);
    await waitFor(() => expect(m.saveMemberName).toHaveBeenCalledWith('you', '다온'));
  });

  it("picks up the other person's rename after a refresh, but not over the name being typed", () => {
    const r = view();
    const mine = screen.getByLabelText('내 이름');
    fireEvent.focus(mine);
    fireEvent.change(mine, { target: { value: '가람이' } });
    const refreshed = [
      { kakao_id: 'me', name: '가람', hue: 0 },
      { kakao_id: 'you', name: '다온', hue: 2 },
    ];
    r.rerender(
      <ToastProvider>
        <MembersSection members={refreshed} me="me" />
      </ToastProvider>,
    );
    expect(screen.getByLabelText('다온 이름')).toHaveValue('다온');
    expect(mine).toHaveValue('가람이');
  });

  it('cuts a long name by characters like the server, not UTF-16 units', async () => {
    view();
    const input = screen.getByLabelText('나래 이름');
    fireEvent.change(input, { target: { value: '😀😀😀😀😀😀😀😀😀' } });
    fireEvent.blur(input);
    await waitFor(() => expect(m.saveMemberName).toHaveBeenCalledWith('you', '😀😀😀😀😀😀😀😀'));
  });

  it('puts the old name back when the field is left empty, and confirms a saved name', async () => {
    view();
    const input = screen.getByLabelText('나래 이름');
    fireEvent.change(input, { target: { value: '  ' } });
    fireEvent.blur(input);
    expect(input).toHaveValue('나래');
    expect(m.saveMemberName).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: '다온' } });
    fireEvent.blur(input);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('이름을 바꿨습니다'));
  });

  it('rolls the name back and says why when saving fails', async () => {
    m.saveMemberName.mockResolvedValue({ ok: false, error: '이름이 너무 깁니다' });
    view();
    const input = screen.getByLabelText('나래 이름');
    fireEvent.change(input, { target: { value: '새이름' } });
    fireEvent.blur(input);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('이름이 너무 깁니다'));
    expect(input).toHaveValue('나래');
  });

  it('opens six swatches under the dot, marks the other person’s color with their initial, and saves the pick', async () => {
    view();
    fireEvent.click(screen.getByRole('button', { name: '가람 색 바꾸기' }));
    const swatches = screen.getAllByRole('radio');
    expect(swatches).toHaveLength(PERSON_COLORS.length);
    expect(swatches[0]).toHaveAttribute('aria-checked', 'true');
    expect(swatches[1]).toHaveClass('is-taken');
    // 색은 그대로, 그 사람의 첫 글자
    expect(swatches[1]).toHaveAccessibleName('색 2, 나래 색');
    expect(swatches[1].querySelector('i')).toHaveTextContent('나');
    expect(swatches[1].querySelector('i')).toHaveStyle({ background: PERSON_COLORS[1] });
    expect(swatches[2].querySelector('i')).toBeEmptyDOMElement();
    fireEvent.click(swatches[3]);
    await waitFor(() => expect(m.saveMemberColor).toHaveBeenCalledWith('me', 3));
    expect(screen.queryByRole('radio')).toBeNull();
    // 다시 누르면 접힌다
    fireEvent.click(screen.getByRole('button', { name: '가람 색 바꾸기' }));
    fireEvent.click(screen.getByRole('button', { name: '가람 색 바꾸기' }));
    expect(screen.queryByRole('radio')).toBeNull();
  });

  it('rolls the color back when saving fails', async () => {
    m.saveMemberColor.mockResolvedValue({ ok: false, error: '' });
    view();
    fireEvent.click(screen.getByRole('button', { name: '나래 색 바꾸기' }));
    fireEvent.click(screen.getAllByRole('radio')[4]);
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent('저장하지 못했습니다'),
    );
  });

  it('renders nothing without members', () => {
    const { container } = view([]);
    expect(container.querySelector('.svc-member')).toBeNull();
  });
});
