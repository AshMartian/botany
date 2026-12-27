import { chooseOption } from './ui-select.mjs';
export function gameplayActions(api) {
  const { page, state, waitState, inspect, closeMachine, openHub, closeHub } = api;
  const event = api.event ?? api.log;
  async function toggle(id, enabled) {
    const now = await state();
    if (!now.colony.disabled[id] === enabled) return;
    await inspect(id);
    await page.locator('#machine-manage').click();
    await page.getByTestId('status-power-toggle').click();
    await waitState((s) => !s.colony.disabled[id] === enabled, 5000);
    await closeMachine();
  }
  async function transfer(id, item, q, direction) {
    await inspect(id);
    const panel = page.getByTestId('production-panel');
    await chooseOption(panel.getByRole('combobox', { name: 'Resource', exact: true }), item);
    await panel.getByRole('spinbutton', { name: 'Quantity', exact: true }).fill(String(q));
    await panel
      .getByRole('button', {
        name: direction === 'deposit' ? 'Load from inventory' : 'Collect to inventory',
        exact: true,
      })
      .click();
    await waitState((s) => !s.productionBusy, 5000);
    await closeMachine();
  }
  async function craft(id, batches) {
    const name = await page.evaluate(async (id) => {
      const p = '/src/models/building/CraftingRecipe.ts';
      return (await import(p)).CraftingRegistry.getById(id).name;
    }, id);
    await openHub();
    await page.getByTestId('tab-craft').click();
    await page.getByRole('searchbox').fill(name);
    await page.getByRole('spinbutton', { name: 'Craft batches' }).fill(String(batches));
    const button = page.getByTestId('craft-button-' + id);
    await button.waitFor({ state: 'visible' });
    if (await button.isDisabled()) throw new Error('Cannot fund ' + id + ' × ' + batches);
    await button.click();
    await page.getByTestId('craft-feedback-toast').filter({ hasText: 'Crafted' }).waitFor();
    await closeHub();
    event('paid-craft', { id, batches });
  }

  return { toggle, transfer, craft };
}
