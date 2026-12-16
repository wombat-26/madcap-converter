import nextVitals from 'eslint-config-next/core-web-vitals'

const config = [
  { ignores: ['.next/**', 'node_modules/**', 'build/**', 'coverage/**', '.claude/**', 'public/**', 'next-env.d.ts'] },
  ...nextVitals,
  {
    files: ['**/*.{js,jsx,mjs,ts,tsx,mts,cts}'],
    rules: {
      'prefer-const': 'warn',
      'no-var': 'error',
      'no-console': 'warn',
      eqeqeq: 'error',
      curly: 'warn',
      // New React Compiler checks in eslint-config-next 16; existing code still breaks them
      'react-hooks/immutability': 'warn',
      'react-hooks/preserve-manual-memoization': 'warn',
      'react-hooks/set-state-in-effect': 'warn',
    },
  },
  {
    files: ['**/*.test.ts', '**/*.test.tsx', '**/*.spec.ts', '**/*.spec.tsx'],
    rules: { 'no-console': 'off' },
  },
]

export default config
