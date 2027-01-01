# Playwright Testing Strategy

Playwright configs are consolidated here to keep the repository root clean.
Only the default development gameplay config (`playwright.config.ts`) remains at
the root so `npx playwright test` and `npm run test:e2e` work out of the box.

## Core Lanes

| Command | Config | Purpose |
| --- | --- | --- |
| `npm run test:e2e -- tests/e2e/NAME.spec.ts` | `../../playwright.config.ts` | Default dev gameplay lane (`127.0.0.1:4173`, software WebGL) |
| `npm run test:smoke` | `config/playwright/ci.config.ts` | Compiled `dist-app` smoke suite in Chromium (`127.0.0.1:4180`) |
| `npm run test:smoke:webkit` | `config/playwright/ci.config.ts` | Compiled `dist-app` smoke suite in WebKit |
| `npm run test:benchmark-qa` | `config/playwright/benchmark.config.ts` | Functional progression QA against `dist-benchmark` (`:4177`) |
| `npm run test:release-qa` | `config/playwright/release.config.ts` | Release interaction QA against `dist-benchmark` (`:4178`) |
| `npm run test:native:update-ui` | `config/playwright/native-updates.config.ts` | Native updater UI checks (`:4971`) |
| `npm run test:shared:e2e` | `config/playwright/shared-colony.config.ts` | Two-browser multiplayer shared colony suite |
| `npm run test:lake:e2e` | `config/playwright/raised-lake.config.ts` | Raised lake prototype QA (`:4386`) |

Additional core environment configs live alongside them in `config/playwright/`:
- `mobile.config.ts` — mobile viewport navigation
- `performance.config.ts` — browser checks against `dist-performance` (`:4175`)

## Feature & Audit Suites (`config/playwright/suites/`)

Specialized feature/UX configs live under `config/playwright/suites/`. Prefer
passing a specific spec file to an existing base config instead of adding a new
root `playwright.*.config.ts` file:

```sh
# Examples of specs previously wrapped by one-off root configs:
npm run test:e2e -- --config config/playwright/suites/excavator.config.ts excavator-deep.spec.ts
npm run test:e2e -- --config config/playwright/suites/excavator.config.ts excavator-gravity.spec.ts
npm run test:e2e -- --config config/playwright/suites/storage.config.ts ore-ux.spec.ts world-prompt.spec.ts essential-hud.spec.ts
npm run test:e2e -- --config config/playwright/suites/automation-ux.config.ts placement-feedback.spec.ts
npm run test:e2e -- --config config/playwright/suites/automation-ux.config.ts storage-construction-ui.spec.ts
npm run test:e2e -- --config config/playwright/suites/catalog-primitives.config.ts resource-recipe-guide.spec.ts
```

## Reports & Artifacts

All generated reports and outputs resolve to the repository root's gitignored
directories:

- `test-results/` — failure traces, screenshots, videos, and per-lane outputs
- `playwright-report/` — HTML reports (e.g. `npx playwright show-report playwright-report/smoke`)
- `playtest-results/` — attended playtest outputs
