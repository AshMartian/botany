// Scope is fixed at page load. Even a malformed invitation must stop at
// colony recovery, never silently enter solo or create a different room.
const selected =
  typeof location === 'undefined' ? null : new URL(location.href).searchParams.get('colony');
export const worldScope = Object.freeze({
  code: selected && /^[A-Z2-9]{8}$/.test(selected) ? selected : '',
});
export const sharedActive = () => selected !== null;

export function leaveSharedColony() {
  const url = new URL(location.href);
  for (const name of ['colony', 'crew', 'play']) url.searchParams.delete(name);
  location.assign(url.href);
}

// Only show known messages. An unexpected response must not display raw
// server content, credentials or details about the local database.
export function colonyLoadFailure(error: unknown) {
  const message = error instanceof Error ? error.message : '';
  switch (message) {
    case 'Invalid colony code.':
    case 'Colony not found.':
      return 'Colony not found. Check the eight-character code with your host.';
    case 'Invalid room credentials.':
    case 'This player could not be resumed.':
      return 'Could not resume your explorer. Check that you’re using the original browser profile.';
    case 'This colony is full. Try again later.':
    case 'Update the colony host before joining.':
      return message;
    case 'Failed to fetch':
    case 'Colony service unavailable.':
      return 'Could not reach the colony. Check your connection and retry.';
    default:
      if (error instanceof Error && error.name === 'QuotaExceededError')
        return 'Could not load this colony. Free some device storage and retry.';
      return 'Could not load this colony. Check your connection and close any other tabs running the game.';
  }
}
