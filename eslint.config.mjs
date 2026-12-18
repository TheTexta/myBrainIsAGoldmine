import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import astro from 'eslint-plugin-astro';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig(
    globalIgnores([
        '.astro/', '.verify/', '.vercel/', 'coverage/', 'dist/',
        'playwright-report/', 'test-results/', 'public/',
        'src/lib/shared-cms/',
    ]),
    {
        files: ['**/*.{js,mjs,cjs}'],
        extends: [js.configs.recommended],
        languageOptions: { globals: globals.node },
    },
    {
        // The Playwright evaluation callback runs in the browser.
        files: ['scripts/verify-legacy-visuals.mjs'],
        languageOptions: { globals: globals.browser },
    },
    astro.configs['flat/recommended'],
    {
        files: ['**/*.astro'],
        plugins: { '@typescript-eslint': tseslint.plugin },
        rules: { '@typescript-eslint/no-unused-vars': 'error' },
    },
    {
        files: ['**/*.{ts,tsx}'],
        extends: [js.configs.recommended, tseslint.configs.recommended],
    },
    {
        files: ['src/**/*.tsx'],
        plugins: { 'react-hooks': reactHooks },
        rules: {
            'react-hooks/rules-of-hooks': 'error',
            'react-hooks/exhaustive-deps': 'error',
        },
    },
    {
        // Astro's virtual client scripts and Playwright fixtures don't need a TS project.
        files: ['src/**/*.{ts,tsx}'],
        ignores: ['**/*.astro/**'],
        languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
        rules: {
            '@typescript-eslint/no-floating-promises': ['error', { checkThenables: true }],
            '@typescript-eslint/no-misused-promises': 'error',
        },
    },
);
