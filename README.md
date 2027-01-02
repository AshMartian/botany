# Terraform Together

A Mars exploration, terraforming, base-building, and co-op colony simulation built with **Babylon.js**, **Vue 3**, **TypeScript**, and **Tauri**, with an integrated **Node.js + SQLite shared-colony server** inside this repository.

[Wiki & Tutorials](https://github.com/AshMartian/Terraform-Together/wiki) · [Media Gallery](https://github.com/AshMartian/Terraform-Together/wiki/Media-Gallery) · [Shared Colonies Server](docs/SHARED_COLONIES.md) · [Playwright Testing Strategy](config/playwright/README.md)

![Terraform Together colony overview](docs/biology/colony.jpg)

---

## In-Game Footage

Click any clip below to watch raw in-game footage captured from live builds:

| Showcase | Preview / Video |
| --- | --- |
| **Colony Growth & Habitat Shift** | [Watch `habitat-shift.mp4`](docs/habitat-shift.mp4) |
| **Structure Marketplace & Drone Construction** | [Watch `marketplace.mp4`](docs/construction/marketplace.mp4) |
| **Living Biome Dome** | [Watch `living-dome.mp4`](docs/biology/living-dome.mp4) |
| **Regional Forest Progression** | [Watch `regional-forest.mp4`](docs/biology/regional-forest.mp4) |
| **Freight & Road Logistics** | [Watch `freight.mp4`](docs/roads/freight.mp4) |

---

## High-Level Features

### Terraforming & Living Ecosystems
Transform barren Martian regolith into self-sustaining habitats with progressive soil treatment, fungal fertilization, hybrid plant genetics, and evolving ecosystems—from moss and spores to full groves and domes.

![Botanical atlas and flora progression](docs/biology/botanical-atlas.jpg)

### Base-Building, Automation & Logistics
Design and expand modular colonies from the **Starship** home base with construction drones, structure marketplace blueprints, automated excavation, conveyor/road freight logistics, and resource processing.

![Structure marketplace and drone construction](docs/construction/marketplace.jpg)

### Exploration & Persistent Mars Terrain
Explore a continuous, vertex-editable Martian landscape rendered with Babylon.js, featuring orbital atlas teleportation, landmarks, terrain carving, underground ore deposits, and persistent IndexedDB saves.

![Exploring a living Martian forest](docs/biology/forest-walk.jpg)

### Multiplayer & In-Repo Shared Colony Server
Play co-op in persistent shared colonies using an eight-character join code. The server lives directly inside this repository (`src/server/colonies.mjs` and `src/server/colony-social.mjs`)—no separate backend repo required.

- **Node 22.13+ built-in SQLite** stores room state, structures, terrain edits, production buffers, and player packs atomically.
- **Same-origin API**: `npm run dev` serves both the game and `/api/colonies`; production hosts mount it on the same origin.
- **Fenced transactions & presence**: single simulation owner handoff on disconnect, spatially filtered presence, and solo saves kept strictly separate.
- Read the full architecture and operations guide in [docs/SHARED_COLONIES.md](docs/SHARED_COLONIES.md).

### Cross-Platform Client
- Web application (desktop & mobile touch controls via Nipple.js)
- Native desktop & mobile packaging via **Tauri** (`src-tauri/`)

---

## Walkthroughs, Tutorials & Wiki

Detailed feature walkthroughs, biology guides, construction references, engineering audits, and the full screenshot/GIF/video gallery live in the auto-generated **GitHub Wiki**:

- **[Wiki Home](https://github.com/AshMartian/Terraform-Together/wiki)** — categorized index of all `docs/` pages
- **[Media Gallery](https://github.com/AshMartian/Terraform-Together/wiki/Media-Gallery)** — every screenshot, GIF, and MP4/WebM clip organized by feature
- **[Biology & Flora](docs/biology/)** · **[Construction](docs/construction/README.md)** · **[Roads & Logistics](docs/roads/)** · **[Gameplay Docs](docs/gameplay-v1/)**

The wiki is automatically built from `docs/` via `scripts/wiki/generate-wiki.mjs` and published on pushes to `main` by `.github/workflows/wiki.yml`. You can build or validate it locally:

```sh
npm run wiki:check      # Validate markdown pages, media, and relative links
npm run wiki:generate   # Build wiki-build/ locally (gitignored)
```

---

## Quick Start

**Requirements:** Node.js `>= 22.13` (see `.nvmrc`), npm `>= 9.5`.

```sh
npm ci
npm run dev
```

`npm run dev` launches the Vite dev server and the local `/api/colonies` shared-colony SQLite backend (default DB: `node_modules/.terraform-colonies/dev.sqlite`, override with `TERRAFORM_COLONY_DB=/path/to/save.sqlite`).

### Common Commands

```sh
npm run build            # Production web build
npm run build:app        # Compiled app shell build (dist-app)
npm run check:types      # TypeScript check
npm run lint:check       # ESLint check
npm run test:ci          # Unit & component tests (Vitest)
npm run test:shared      # In-repo shared-colony server tests
npm run test:smoke       # Compiled app smoke suite (Playwright, Chromium)
npm run test:e2e -- tests/e2e/NAME.spec.ts  # Dev gameplay E2E (Playwright)
npm run wiki:generate    # Build GitHub Wiki from docs/
```

---

## Repository Layout

```text
├── src/                    # Game client, Babylon.js scenes, Vue 3 UI, stores
│   └── server/             # Integrated shared-colony server (Node + SQLite)
├── src-tauri/              # Native desktop/mobile shell (Tauri)
├── config/playwright/      # Consolidated Playwright lane & feature configs
│   └── suites/             # Specialized domain/UX configs
├── playwright.config.ts    # Default dev gameplay Playwright config
├── tests/                  # Unit, smoke, native, and E2E specs
├── scripts/
│   ├── qa/                 # Host resource admission, playtest & footage tools
│   ├── release/            # Local/native release automation
│   ├── shared/             # Server tests & QA companion
│   └── wiki/               # Auto-generated GitHub Wiki builder
├── docs/                   # Source markdown, screenshots, GIFs, and MP4 videos
└── .github/workflows/      # CI & automatic wiki publishing
```
