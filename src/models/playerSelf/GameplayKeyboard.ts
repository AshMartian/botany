/** Use physical bindings first. Some iPad keyboard events only provide a key. */
export function gameplayCode(event: KeyboardEvent): string {
  if (event.code && event.code !== 'Unidentified') return event.code;
  const key = event.key;
  if (/^[a-z]$/i.test(key)) return 'Key' + key.toUpperCase();
  if (/^[0-9]$/.test(key)) return 'Digit' + key;
  if (key === ' ' || key === 'Spacebar') return 'Space';
  if (key === 'Shift') return event.location === 2 ? 'ShiftRight' : 'ShiftLeft';
  return key;
}

export function acceptsShortcut(event: KeyboardEvent, allowSlider = false): boolean {
  if (event.defaultPrevented || event.isComposing || event.altKey || event.metaKey || event.ctrlKey)
    return false;
  const target = event.target;
  if (!(target instanceof Element)) return true;
  if (allowSlider && target.matches('input[type=range]')) return true;
  return !target.closest(
    'input, select, textarea, [contenteditable], [role=textbox], [role=combobox]'
  );
}
