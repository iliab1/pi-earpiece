import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// Beyond the recommended rules, this file enforces the boundaries in ARCHITECTURE.md.

/** What the extension runs inside: it can't bring dependencies, and its terminal belongs to the host. */
const INSIDE_HOST = ['src/index.ts', 'src/extension/**', 'src/shared/**'];

const noDependencies = {
  regex: '^(?!node:|\\.{1,2}/)',
  allowTypeImports: true,
  message:
    'The extension runs inside Pi or omp and cannot load dependencies. Import types only, or move the code to src/voice/.',
};
const fromOtherSide = (side: string) => ({
  regex: `/${side}/`,
  message: `The extension and the voice process are separate programs. Put what both need in src/shared/.`,
});

export default defineConfig([
  globalIgnores(['node_modules', 'dist']),
  {
    files: ['**/*.{ts,js,mjs}'],
    extends: [js.configs.recommended, tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      globals: globals.node,
      parserOptions: {
        projectService: {
          allowDefaultProject: [
            '*.mjs',
            'eslint.config.ts',
            'vitest.e2e.config.ts',
            'vitest.live.config.ts',
          ],
        },
      },
    },
    rules: {
      eqeqeq: 'error',
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { fixStyle: 'inline-type-imports', disallowTypeAnnotations: false },
      ],
      // Pi's and LiveKit's interfaces decide what is async, not whether there is an await.
      '@typescript-eslint/require-await': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      // Numbers and booleans read fine in a message.
      '@typescript-eslint/restrict-template-expressions': [
        'error',
        { allowNumber: true, allowBoolean: true },
      ],
    },
  },
  {
    files: INSIDE_HOST,
    rules: {
      // The host draws the terminal: say things with ui.notify.
      'no-console': 'error',
      '@typescript-eslint/no-restricted-imports': [
        'error',
        { patterns: [noDependencies, fromOtherSide('voice')] },
      ],
    },
  },
  {
    files: ['src/shared/**'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        { patterns: [noDependencies, fromOtherSide('voice'), fromOtherSide('extension')] },
      ],
    },
  },
  {
    files: ['src/voice/**'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        { patterns: [fromOtherSide('extension')] },
      ],
    },
  },
  {
    // Tests stand in for Pi and omp with partial objects.
    files: ['test/**'],
    rules: {
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
      '@typescript-eslint/no-unsafe-return': 'off',
    },
  },
]);
