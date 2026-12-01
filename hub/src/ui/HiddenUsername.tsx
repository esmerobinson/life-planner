/**
 * The account name for a password manager on a form that doesn't ask for it (Change password,
 * Advanced, the journal's Unlock): present for autofill, invisible and out of the tab order.
 */
export function HiddenUsername({ name }: { name: string }) {
  // None kept here (a device signed in before usernames, or by a code): nothing for a password
  // manager to save a blank-username entry from (review M3).
  if (!name) return null;
  return (
    <input
      type="text"
      name="username"
      autoComplete="username"
      value={name}
      readOnly
      tabIndex={-1}
      aria-label="Username"
      className="visually-hidden"
    />
  );
}
