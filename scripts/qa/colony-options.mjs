/** Input-only runner validation. Never changes a live game. */
export function colonyBrowserOptions(scenario, options = {}) {
  if (options.profile && !['desktop', 'touch'].includes(options.profile))
    throw Error('Profile must be desktop or touch');
  const touch = options.profile ? options.profile === 'touch' : scenario.touch === true;
  const viewport = touch
    ? options.profile
      ? { width: 390, height: 844 }
      : { width: 844, height: 390 }
    : { width: 1280, height: 800 };
  const url = options.url ? new URL(options.url) : null;
  const devUrl = options['dev-url'] ? new URL(options['dev-url']) : null;
  if (
    devUrl &&
    (url ||
      devUrl.protocol !== 'http:' ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(devUrl.hostname) ||
      devUrl.username ||
      devUrl.password)
  )
    throw Error('--dev-url must be a local HTTP preview, without --url or credentials');
  if (url && (!['http:', 'https:'].includes(url.protocol) || url.username || url.password))
    throw Error('Game URL must be HTTP(S) without credentials');
  if (!!options.resume !== !!options['prior-report'])
    throw Error('Resume requires both --resume and --prior-report');
  return {
    url,
    devUrl,
    touch,
    context: {
      viewport,
      hasTouch: touch,
      isMobile: touch,
      reducedMotion: scenario.reducedMotion === true ? 'reduce' : 'no-preference',
    },
  };
}
