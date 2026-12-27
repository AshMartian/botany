/** Choose via the real rendered control. Supports retained native saves/UI and icon pickers. */
export async function chooseOption(control, value) {
  if (await control.evaluate(element => element.tagName === 'SELECT')) {
    await control.selectOption(String(value));
    return;
  }
  await control.click();
  const id = await control.getAttribute('aria-controls');
  if (!id) throw Error('Picker has no associated options');
  const list = control.page().locator('#' + id);
  const option = list.locator(`[role="option"][data-value=${JSON.stringify(String(value))}]`);
  await option.waitFor({state:'visible'});
  if (await option.getAttribute('aria-disabled') === 'true') throw Error('Requested option is locked: ' + value);
  await option.click();
}
