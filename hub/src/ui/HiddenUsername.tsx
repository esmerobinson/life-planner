/**
 * The account name for a password manager on a form that doesn't ask for it (Change password,
 * Advanced, the journal's Unlock): present for autofill, invisible and out of the tab order.
 */
export function HiddenUsername({ name }: { name: string }) {
  return (
    <input
      type="text"
      name="username"
      autoComplete="username"
      value={name}
      readOnly
      tabIndex={-1}
      aria-hidden="true"
      className="visually-hidden"
    />
  );
}
