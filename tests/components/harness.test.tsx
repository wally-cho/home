import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// 컴포넌트 테스트 하네스(jsdom + RTL + user-event + jest-dom)가 도는지 본다.
// 화면 컴포넌트는 개편 중이라 그 테스트는 개편이 끝난 뒤 이 폴더에 붙인다.

function Counter() {
  const [n, setN] = useState(0);
  return (
    <button type="button" onClick={() => setN(n + 1)}>
      {n}번
    </button>
  );
}

describe('component test harness', () => {
  it('renders React 19 components into jsdom and handles user events', async () => {
    render(<Counter />);
    await userEvent.click(screen.getByRole('button'));
    expect(screen.getByRole('button')).toHaveTextContent('1번');
  });

  it('never exposes the production DATABASE_URL to component tests', () => {
    expect(process.env.DATABASE_URL).toBeUndefined();
  });
});
