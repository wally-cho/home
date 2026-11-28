import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // vitest --coverage 가 만드는 HTML 리포트
    "coverage/**",
    // 에이전트 작업 디렉터리. 커밋하지 않는 로컬 산출물이다
    ".omc/**",
  ]),
]);

export default eslintConfig;
