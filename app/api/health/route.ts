import { NextResponse } from 'next/server';
import pkg from '../../../package.json';

// answered per request, not prerendered at build time
export const dynamic = 'force-dynamic';

/** Liveness check for hosting and monitoring: app version and runtime, nothing else. */
export async function GET() {
  return NextResponse.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    version: `${pkg.version}+${(pkg as { build?: number }).build ?? 0}`,
    environment: process.env.NODE_ENV || 'development',
    node: process.version,
  });
}
