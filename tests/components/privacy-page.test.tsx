import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server';
import { NextRequest } from 'next/server';
import PrivacyPage, { metadata } from '@/app/privacy/page';
import { config, proxy } from '@/proxy';

// 구글 OAuth 동의 화면 게시에 필요한 공개 페이지다. 로그인 없이 읽혀야 하고,
// 연결을 끊으면 가져온 일정을 지운다는 약속이 적혀 있어야 한다(lib/actions.ts의 disconnectCalendar)

const auth = vi.hoisted(() => ({ currentUser: vi.fn(), auth: vi.fn() }));
vi.mock('@/auth', () => auth);

describe('privacy page', () => {
  it('renders the 개인정보처리방침 heading', () => {
    render(<PrivacyPage />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('개인정보처리방침');
  });

  it('promises read-only calendar access and deleting imported events on disconnect', () => {
    render(<PrivacyPage />);
    const main = screen.getByRole('main');
    expect(main).toHaveTextContent('읽기만 하고 고치거나 만들지 않습니다');
    expect(main).toHaveTextContent('연결을 끊으면 가져온 일정을 지웁니다');
    expect(main).toHaveTextContent('calendar.readonly');
  });

  it('has a section on keeping and deleting data', () => {
    render(<PrivacyPage />);
    expect(screen.getByRole('heading', { name: '보관과 삭제' })).toBeInTheDocument();
  });

  it('renders without asking who the visitor is', () => {
    render(<PrivacyPage />);
    expect(auth.currentUser).not.toHaveBeenCalled();
    expect(auth.auth).not.toHaveBeenCalled();
  });

  it('is reachable without a session cookie through the proxy', () => {
    const res = proxy(new NextRequest('https://home.example.test/privacy'));
    expect(res.status).toBe(200);
    expect(res.headers.get('location')).toBeNull();
    expect(unstable_doesMiddlewareMatch({ config, url: '/privacy' })).toBe(true);
  });

  it('is the one page search engines may index', () => {
    expect(metadata.robots).toEqual({ index: true, follow: false });
  });
});
