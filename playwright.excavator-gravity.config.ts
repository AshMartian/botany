import { defineConfig } from '@playwright/test';
import base from './playwright.excavator.config';
export default defineConfig({ ...base, testMatch: 'excavator-gravity.spec.ts' });
