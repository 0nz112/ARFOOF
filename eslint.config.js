import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['.railway', '**/dist', '**/.next', '**/node_modules', '**/*.gen.ts', '**/next-env.d.ts', '**/*.mjs', 'eslint.config.js', 'vitest.config.ts', '**/public/**'] },
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: { attributes: false } }],
      // A leading underscore marks a field that is taken out of an object on purpose.
      '@typescript-eslint/no-unused-vars': ['error', { varsIgnorePattern: '^_', argsIgnorePattern: '^_', destructuredArrayIgnorePattern: '^_' }],
      // Money and permissions pass through these files; `any` would hide mistakes.
      '@typescript-eslint/no-explicit-any': 'error',
      'no-restricted-properties': ['error', { object: 'Math', property: 'random', message: 'Use node:crypto.' }],
    },
  },
  // Component props and hooks never rely on `this`.
  { files: ['packages/ui/**', 'apps/admin/**', 'apps/dashboard/**', 'apps/pos/**', 'apps/storefront/**'], rules: { '@typescript-eslint/unbound-method': 'off' } },
  { files: ['tests/**', '**/test/**'], rules: { '@typescript-eslint/no-unsafe-assignment': 'off', '@typescript-eslint/no-unsafe-member-access': 'off' } },
)
