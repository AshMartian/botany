import type { Page } from '@playwright/test';
export function installMapColdDiagnostic(page: Page): Promise<void>;
export function markMapColdPhase(page: Page, name: string): Promise<void>;
export function finishMapColdDiagnostic(page: Page): Promise<unknown>;
