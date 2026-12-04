import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import hooks from 'eslint-plugin-react-hooks'
import globals from 'globals'

export default tseslint.config(
  { ignores: ['dist', 'node_modules', 'data', 'test-results', 'playwright-report'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
    rules: { '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }] },
  },
  { files: ['client/**/*.{ts,tsx}'], plugins: { 'react-hooks': hooks }, rules: hooks.configs.recommended.rules },
  // The simulation must stay pure: no Node, no processes, no network, no wall clock randomness.
  {
    files: ['engine/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: ['node:*', 'child_process', 'fs', 'net', 'http', '../server/*', '../client/*'] }],
      'no-restricted-properties': ['error', { object: 'Math', property: 'random', message: 'Use Rng so seeds stay reproducible.' }, { object: 'Date', property: 'now', message: 'Use sim time.' }],
      'no-restricted-globals': ['error', 'process', 'fetch', 'eval'],
    },
  },
)
