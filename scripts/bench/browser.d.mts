import type { BrowserContext } from '@playwright/test';
export interface BenchmarkAssets {
  manifest: { version: string; files: Record<string, { bytes: number; sha256: string }> };
  buffers: Record<string, Buffer>;
}
export function fixtureAssets(): Promise<BenchmarkAssets>;
export function installBenchmarkNetwork(context: BrowserContext, options: {
  url: string; assets: BenchmarkAssets;
}): Promise<{
  pending: Set<unknown>; denied: string[]; failed: { url: string; error?: string }[];
  requests: number; terrainRequests: number;
}>;
