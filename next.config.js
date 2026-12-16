import { createRequire } from 'module'
const require = createRequire(import.meta.url)
const pkg = require('./package.json')

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  typescript: {
    tsconfigPath: './tsconfig.ui.json',
  },
  env: {
    // version plus build number (counted up by .githooks/pre-commit), e.g. 1.2.0+57
    NEXT_PUBLIC_APP_VERSION: process.env.NEXT_PUBLIC_APP_VERSION || (pkg.build ? `${pkg.version}+${pkg.build}` : pkg.version),
  },
  // Server-side rendering for API routes
  images: {
    unoptimized: true
  },
  // This folder is the project root, also when a parent folder has its own lockfile
  turbopack: {
    root: import.meta.dirname,
  },
  // Experimental features for large file handling
  experimental: {
    largePageDataBytes: 128 * 1024, // 128KB
  },
}

export default nextConfig
