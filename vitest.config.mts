import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/**
 * 테스트는 세 갈래다.
 *
 *   unit  node 환경. lib의 순수 함수, auth.ts, proxy.ts, API 라우트. DB에 붙지 않는다
 *   dom   jsdom 환경. 컴포넌트 (React Testing Library)
 *   db    node 환경. 진짜 MySQL 8.4(Docker, 13307)에 붙는다. 파일을 하나씩 돌린다
 *
 * 컨테이너와 같은 시간대로 돌린다(Dockerfile의 `TZ=Asia/Seoul`). 머신마다 시간대가
 * 다르면 날짜 경계 테스트가 어떤 데서만 깨진다. 워커가 뜨기 전에 정해야 먹는다.
 */
process.env.TZ = 'Asia/Seoul';

const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  resolve: {
    // `@/` 만 잡는다. `@testing-library/...` 같은 스코프 패키지를 건드리지 않게 정규식으로 쓴다
    // root는 끝이 `/`로 끝난다
    alias: [
      { find: /^@\//, replacement: root },
      // 'server-only'는 Next 번들러가 서버 쪽에서 빈 모듈로 바꿔 준다. 테스트는 번들러를 안 거치므로
      // 같은 빈 모듈을 가리킨다(설치하지 않았다 - Next에서는 선택이다)
      { find: /^server-only$/, replacement: `${root}node_modules/next/dist/compiled/server-only/empty.js` },
    ],
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          environment: 'node',
          include: ['tests/unit/**/*.test.ts'],
          setupFiles: ['tests/setup/unit.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'dom',
          environment: 'jsdom',
          include: ['tests/components/**/*.test.tsx'],
          setupFiles: ['tests/setup/dom.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'db',
          environment: 'node',
          include: ['tests/db/**/*.test.ts'],
          globalSetup: ['tests/db/global-setup.ts'],
          setupFiles: ['tests/db/setup.ts'],
          // DB가 하나뿐이다. 파일끼리 동시에 돌면 서로의 데이터를 지운다
          fileParallelism: false,
          testTimeout: 20_000,
          hookTimeout: 60_000,
        },
      },
    ],
    coverage: {
      provider: 'v8',
      // 테스트가 일부 실패해도 숫자는 보여준다. 어디가 비었는지 알아야 고칠 수 있다
      reportOnFailure: true,
      reporter: ['text', 'text-summary', 'html', 'json-summary'],
      include: [
        'lib/**/*.{ts,tsx}',
        'components/**/*.{ts,tsx}',
        'app/**/*.{ts,tsx}',
        'auth.ts',
        'proxy.ts',
      ],
      exclude: [
        // 타입만 있는 파일. 실행될 코드가 없다
        'lib/types.ts',
        // Auth.js가 만든 핸들러를 다시 내보내는 한 줄
        'app/api/auth/[...nextauth]/route.ts',
        '**/*.d.ts',
      ],
      thresholds: {
        lines: 80,
        statements: 80,
        functions: 80,
        branches: 80,
      },
    },
  },
});
