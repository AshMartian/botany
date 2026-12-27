import type { Locator } from '@playwright/test';
/** UI-only interaction, works with native selectors and shared icon menus. */
export async function chooseOption(control: Locator, value: string | number | boolean) {
  if (await control.evaluate((element) => element.tagName === 'SELECT')) {
    await control.selectOption(String(value));
    return;
  }
  await control.click();
  const id = await control.getAttribute('aria-controls');
  if (!id) throw Error('Picker has no associated options');
  const option = control
    .page()
    .locator('#' + id)
    .locator(`[role="option"][data-value=${JSON.stringify(String(value))}]`);
  await option.waitFor({ state: 'visible' });
  if ((await option.getAttribute('aria-disabled')) === 'true')
    throw Error('Requested option is locked: ' + value);
  await option.click();
}
