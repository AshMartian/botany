import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline/promises';
import { chromium } from 'playwright';

const repo = resolve(process.env.HUMANOIT_V11 || join(homedir(), 'humanoit-v1.1'));
const local = (file) => import(pathToFileURL(join(repo, file)).href);
const root = resolve(process.env.HUMANOIT_HOME || join(homedir(), 'Humanoit/v1.1'));
const python = join(root, 'conversion/bin/python');
const license = join(repo, 'public/licenses/Unreal-Engine.txt');
async function confirm(choice) {
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    throw Error('Review requires an interactive terminal. No approval was recorded.');
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    if ((await rl.question('Type “' + choice + '” to proceed, or Enter to cancel > ')) !== choice)
      throw Error('Cancelled.');
  } finally {
    rl.close();
  }
}
async function configure() {
  if (!existsSync(join(repo, 'package.json')))
    throw Error('Missing Humanoit v1.1 checkout. Set HUMANOIT_V11.');
  const pkg = JSON.parse(await readFile(join(repo, 'package.json'), 'utf8'));
  if (pkg.version !== '1.1.0') throw Error('Expected Humanoit 1.1.0');
  process.env.HUMANOIT_HOME = root;
  if (!process.env.HUMANOIT_PACKAGES_ROOT)
    process.env.HUMANOIT_PACKAGES_ROOT = join(root, 'PrivateAssets/Companion/Packages');
  if (existsSync(python) && !process.env.HUMANOIT_CHARACTER_PYTHON)
    process.env.HUMANOIT_CHARACTER_PYTHON = python;
  return local('services/character-catalog.mjs');
}

export async function core(install = false) {
  const {
    characterPackages,
    requiredKeys,
    characterInstallSize,
    sourceManifest,
    missingCharacter,
  } = await configure();
  const { inspectCharacter, installCharacter } = await local('services/character-install.mjs');
  const { modelRoot, epicRoot } = await local('services/epic-paths.mjs');
  const missing = async () =>
    missingCharacter((await inspectCharacter(epicRoot, modelRoot)).present);
  const keys = await missing();
  console.log(
    'Humanoit 1.1 · ' +
      (requiredKeys.length - keys.length) +
      '/' +
      requiredKeys.length +
      ' verified · ' +
      modelRoot
  );
  if (!keys.length) return true;
  const plan = Object.values(characterPackages).filter((item) =>
    item.outputs.some((k) => keys.includes(k))
  );
  for (const item of plan) console.log('  ' + item.title + ' · ' + item.use);
  console.log(
    'Publisher inputs · up to ' +
      (characterInstallSize(plan) / 1e6).toFixed(1) +
      ' MB · ' +
      sourceManifest
  );
  if (!install) return false;
  const { checkCharacterTools } = await local('services/character-tools/setup.mjs');
  await checkCharacterTools({});
  console.log(await readFile(license, 'utf8'));
  console.log(
    'By choosing Download, you agree to the Epic Games terms above. Only the listed character files will be downloaded and converted locally.'
  );
  await confirm('Download');
  for (const item of plan) {
    console.log(item.title);
    let previous;
    await installCharacter(item.id, {
      pack: epicRoot,
      root: modelRoot,
      signal: new AbortController().signal,
      prepareTools: checkCharacterTools,
      progress: ({ message }) => {
        if (message && previous !== message) console.log((previous = message));
      },
    });
  }
  if ((await missing()).length) throw Error('Incomplete character pack.');
  return true;
}

// Keep the developer backend private and short-lived, including on a failed export.
export async function withEditor(work) {
  await configure();
  let server, browser;
  try {
    process.chdir(repo);
    const { createServer } = await local('node_modules/vite/dist/node/index.js');
    server = await createServer({
      root: repo,
      mode: 'backend',
      logLevel: 'error',
      server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
    });
    await server.listen();
    const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
    const executablePath =
      process.env.CHROMIUM_PATH ||
      ['/usr/bin/chromium-browser', '/usr/bin/chromium', '/usr/bin/google-chrome'].find(existsSync);
    browser = await chromium.launch({
      executablePath,
      headless: true,
      args: ['--disable-background-networking', '--enable-unsafe-swiftshader'],
    });
    const context = await browser.newContext({
      acceptDownloads: true,
      serviceWorkers: 'block',
      viewport: { width: 1500, height: 960 },
    });
    await context.route('**/*', (route) => {
      const req = route.request();
      return new URL(req.url()).origin === origin && ['GET', 'HEAD'].includes(req.method())
        ? route.continue()
        : route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(150000);
    const open = async () => {
      await page.goto(origin + '/editor.html?qa=1&preset=neutral&tab=Pose&tool=Rigging&motion=off');
      await page.waitForFunction(
        () =>
          document.querySelector('.pack-message') ||
          (window.forma?.model &&
            !window.forma.loading &&
            document.documentElement.dataset.ready === 'true')
      );
      return (await page.locator('.pack-message').count()) === 0;
    };
    await work(page, open);
  } finally {
    try {
      await browser?.close();
    } finally {
      await server?.close();
    }
  }
}

async function review(page) {
  const dialog = page.locator('dialog.license-dialog[open]').first();
  const text = await dialog.innerText();
  const links = await dialog
    .locator('a')
    .evaluateAll((items) => items.map((a) => a.getAttribute('href')));
  console.log(text);
  for (const href of links) {
    if (href === './licenses/Unreal-Engine.txt') console.log(await readFile(license, 'utf8'));
    else if (href?.startsWith('./licenses/')) console.log(join(repo, 'public', href));
    else console.log(href);
  }
  const button = dialog.locator('button[value="agree"]');
  const choice = await button.innerText();
  await confirm(choice);
  await button.click();
}

export async function exportHuman(page, open, r) {
  if (!(await open())) throw Error('Humanoit cannot mount the character files.');
  await page.evaluate(async (person) => {
    const ctx = window.forma;
    const { settings } = await import('/src/hair-studio/curves.js');
    const { addGarmentPreset } = await import('/src/clothing/atelier.js');
    const { editRegion } = await import('/src/clothing/wardrobe.js');
    ctx.edit((s) => {
      s.name = person.role + ' ' + person.id;
      Object.assign(s.head.values, person.face);
      s.targets[0] = ctx.model.values[0] * person.height;
      Object.assign(s.look, {
        skin: person.skin,
        hairColor: person.hair,
        showHair: true,
        hair: person.cut === 'bob' ? 'studio' : 'bun',
        clothing: true,
      });
      for (const [piece, color] of [
        ['longTee', person.uniform],
        ['cargo', '#283647'],
        ['boots', '#202b36'],
      ]) {
        const item = addGarmentPreset(s, piece);
        editRegion(item, 'whole', 'material', 'color', color);
      }
      if (person.cut === 'bob') s.look.groom = { ...settings('bob'), density: 8000 };
    }, 'commit');
    ctx.resolution = 1024;
  }, r);
  await page.waitForFunction(
    () => !window.forma.loading && window.forma.s.wardrobe?.items.length >= 3
  );
  const panel = page.locator('.rig-panel');
  await panel.getByRole('radio', { name: 'Joints only' }).check();
  await panel.getByRole('button', { name: 'Build rig', exact: true }).click();
  await panel.getByLabel('Animation clip', { exact: true }).selectOption('Idle');
  await page.waitForFunction(
    () => window.forma.s.rig?.options?.clip?.id === 'Idle' && !window.forma.loading
  );
  let download;
  page.once('download', (file) => {
    download = file;
  });
  await panel.getByRole('button', { name: 'Export animation rig', exact: true }).click();
  const deadline = Date.now() + 300000;
  while (!download) {
    if (Date.now() > deadline) throw Error('Timed out exporting ' + r.id);
    if (await page.locator('dialog.license-dialog[open]').count()) await review(page);
    else await page.waitForTimeout(250);
  }
  const path = await download.path();
  if (!path) throw Error('Character export failed');
  try {
    return await readFile(path);
  } finally {
    await download.delete();
  }
}
