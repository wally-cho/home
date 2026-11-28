import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  // 영역 화면은 `가계부 · home`. 영역 레이아웃이 제목을 준다
  title: { default: 'home', template: '%s · home' },
  description: '둘이 쓰는 집 살림',
  // 급여·대출이 든 화면이다. 검색에 잡히는 건 확실한 유출이다
  robots: { index: false, follow: false },
};

// 모바일 웹 전용이다. 데스크톱 레이아웃은 만들지 않는다.
// maximumScale을 걸지 않는다 - iOS 입력 확대를 막는 대신 핀치 확대까지 막는다.
// 입력 확대의 원인은 16px보다 작은 입력칸이었고, 입력칸은 전부 16px 이상이다(tokens.css)
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#f3f4f6',
  colorScheme: 'light',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
