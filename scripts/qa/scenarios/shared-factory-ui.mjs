import fs from 'node:fs/promises';
import path from 'node:path';
import { chooseOption } from '../ui-select.mjs';

// Normal controls only. State reads measure outcomes; they never fund or advance play.
export async function factoryUi(qa) {
  const { page, activate, aliases: ids } = qa;
  const panel = page.getByTestId('building-inspector');
  await page.evaluate(() => {
    window.__factoryInputs = { clicks: 0, taps: 0, keys: 0 };
    document.addEventListener('click', (e) => {
      if (e.isTrusted) {
        window.__factoryInputs.clicks++;
        if (e.pointerType === 'touch') window.__factoryInputs.taps++;
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.isTrusted) window.__factoryInputs.keys++;
    });
  });
  async function pick(control, value) {
    if (!qa.touch) return chooseOption(control, value);
    if (await control.evaluate((e) => e.tagName === 'SELECT')) return control.selectOption(value);
    await activate(control);
    await activate(
      page
        .locator('#' + (await control.getAttribute('aria-controls')))
        .locator('[role=option][data-value=' + JSON.stringify(value) + ']')
    );
  }
  async function task(name, value) {
    await qa.inspect(name);
    await activate(panel.getByRole('tab', { name: 'Operate', exact: true }));
    await pick(panel.getByRole('combobox', { name: 'Building task', exact: true }), value);
  }
  async function queue(name, recipe, batches = 1) {
    await task(name, 'orders');
    await pick(panel.getByRole('combobox', { name: 'Automatic recipe', exact: true }), recipe);
    await panel.getByRole('spinbutton', { name: 'Batches', exact: true }).fill(String(batches));
    await activate(panel.getByTestId('queue-order'));
    await qa.waitFor((s) => s.production.units[ids[name]]?.batches > 0);
    qa.log('queue-through-controls', { name, recipe, batches });
  }
  async function pause(name, paused) {
    await qa.inspect(name);
    await activate(
      panel.getByRole('button', {
        name: paused ? 'Pause building' : 'Resume building',
        exact: true,
      })
    );
    await qa.waitFor((s) => !!s.colony.disabled[ids[name]] === paused);
  }
  async function inventory(name) {
    await qa.inspect(name);
    await activate(panel.getByRole('tab', { name: 'Inventory', exact: true }));
    const move = panel.getByRole('button', { name: 'Move items', exact: true });
    if (await move.isVisible()) await activate(move);
  }
  async function move(name, item, direction) {
    await inventory(name);
    const before = (await qa.state()).production.units[ids[name]]?.stock[item] ?? 0;
    await activate(panel.getByTestId('stock-' + (direction === 'take' ? 'here-' : 'pack-') + item));
    await activate(
      panel.getByRole('button', {
        name: direction === 'take' ? /^Take \d+ .* to pack$/ : /^Store \d+ /,
      })
    );
    await qa.waitFor((s) => (s.production.units[ids[name]]?.stock[item] ?? 0) !== before);
  }
  async function capture(label) {
    const dom = await panel.evaluate((el) => {
      const rect = (e) => {
        const r = e.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height };
      };
      const visible = (e) => e.getBoundingClientRect().width && e.getBoundingClientRect().height;
      return {
        viewport: { width: innerWidth, height: innerHeight },
        panel: rect(el),
        text: el.innerText,
        inputs: window.__factoryInputs,
        dialogs: [...document.querySelectorAll('[role=dialog]')]
          .filter(visible)
          .map((e) => ({ text: e.innerText, ...rect(e) })),
        controls: [...el.querySelectorAll('button,input,select,[role=combobox],[role=tab],summary')]
          .filter(visible)
          .map((e) => {
            const r = e.getBoundingClientRect();
            return {
              name: e.getAttribute('aria-label') || e.textContent.trim(),
              ...rect(e),
              centerHit: e.contains(
                document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
              ),
            };
          }),
      };
    });
    await fs.writeFile(path.join(qa.out, label + '-dom.json'), JSON.stringify(dom, null, 2));
    return qa.checkpoint(label);
  }
  return { panel, pick, task, queue, pause, inventory, move, capture };
}
