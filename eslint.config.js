import eslint from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import prettier from 'eslint-config-prettier';
import tseslint from 'typescript-eslint';

export default defineConfig(
  globalIgnores([
    'dist/**',
    'coverage/**',
    'playwright-report/**',
    'test-results/**',
    'infra/cdk.out/**',
    '.workflow/**',
    '.pi/**',
    '.rumdl_cache/**',
    '.serena/**',
    'topic-reviews/**',
    'worktrees/**',
  ]),
  eslint.configs.recommended,
  tseslint.configs.recommended,
  prettier,
);
