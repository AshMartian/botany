import { parseArgs } from 'node:util';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { mkdir, readFile, writeFile, rename, mkdtemp } from 'node:fs/promises';
import { inspect, resident, dress, uniforms } from '../../src/models/common/character/wardrobe.mjs';

process.umask(0o077);
const base = resolve(process.env.COLONIST_HOME || join(homedir(), 'Humanoit', 'Rosters'));
const masters = new URL('../../public/resources/graphics/characters/settlers/', import.meta.url);
async function run() {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'setup' || command === 'check') {
    if (args.length) throw Error('Setup and check take no arguments.');
    const { core, withEditor } = await import('./humanoit.mjs');
    const ready = await core(command === 'setup');
    if (command === 'check')
      await withEditor(async (page, open) => {
        const available = await open();
        console.log(
          available ? 'Editor loaded.' : 'Editor reached the local character setup screen.'
        );
        if (!available || !ready) process.exitCode = 2;
      });
    return;
  }
  if (!['generate', 'export'].includes(command))
    throw Error('Choose generate, export, setup or check.');
  const { values } = parseArgs({
    args,
    options: {
      seed: { type: 'string', default: '42' },
      count: { type: 'string', default: '8' },
      role: { type: 'string' },
      humanoit: { type: 'boolean' },
    },
  });
  const count = Number(values.count);
  if (!Number.isInteger(count) || count < 1 || count > 128)
    throw Error('Count must be an integer between 1 and 128.');
  if (values.role && !Object.hasOwn(uniforms, values.role))
    throw Error('Choose ' + Object.keys(uniforms).join(', '));
  const roster = Array.from({ length: count }, (_, i) => resident(values.seed, i, values.role));
  await mkdir(base, { recursive: true, mode: 0o700 });
  const mode = command === 'generate' ? 'plan' : values.humanoit ? 'humanoit' : 'aster';
  const out = await mkdtemp(join(base, mode + '-' + roster[0].id + '-'));
  const manifest = { version: 1, mode, seed: values.seed, roster, completed: [] };
  async function save() {
    await writeFile(join(out, 'roster.tmp'), JSON.stringify(manifest, null, 2) + '\n');
    await rename(join(out, 'roster.tmp'), join(out, 'roster.json'));
  }
  await save();
  console.log(count + ' residents · ' + out);
  if (mode === 'plan') return;
  const render = async (renderOne) => {
    for (const r of roster) {
      const bytes = await renderOne(r);
      const { model } = inspect(bytes);
      if (mode === 'humanoit') {
        const clothes = new Set(model.nodes.map((n) => n.extras?.ultrahumanGarment?.type));
        if (!['longTee', 'cargo', 'boots'].every((type) => clothes.has(type)))
          throw Error('Incomplete clothing export. Stopped before saving ' + r.file);
      }
      await writeFile(join(out, r.file), bytes, { flag: 'wx' });
      manifest.completed.push({
        id: r.id,
        clips: model.animations.map((a) => a.name),
        bytes: bytes.length,
      });
      await save();
      console.log('Saved ' + r.file);
    }
  };
  if (mode === 'aster') {
    await render(async (r) => dress(await readFile(new URL(r.profile + '.glb', masters)), r));
  } else {
    const { core, withEditor, exportHuman } = await import('./humanoit.mjs');
    if (!(await core()))
      throw Error('Humanoit files missing. Review npm run colonists:setup or omit --humanoit.');
    await withEditor((page, open) => render((r) => exportHuman(page, open, r)));
  }
}
run().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
