import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';

// 컴포넌트 테스트도 DB에 붙지 않는다(unit.ts와 같은 이유)
delete process.env.DATABASE_URL;

afterEach(() => {
  cleanup();
});
