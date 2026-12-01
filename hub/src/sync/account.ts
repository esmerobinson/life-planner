// Simple sign-in (Esme, 1 Dec 2026: "just a username and password setup").
//
// - The PASSWORD is the sync passphrase, exactly as before: it becomes the sync token and the
//   journal's candidate key through the same derivations (token.ts, journal/keyStore.ts). It is
//   never stored, logged or put in a URL.
// - The USERNAME is only a fixed account name she types once (her name or email), so that a
//   password manager (iCloud Keychain, Chrome) offers to save the password and fills it on her
//   other devices. Nothing checks it: the sync server has one account. It is kept on this
//   device only (syncMeta, never synced, never in a backup) and shown as "Signed in as …".
// - A device that isn't set up shows the Sign in screen first (SignInGate). "Use without
//   signing in" is remembered in this browser only (localStorage), so a device that is only
//   ever used on its own never has to see it again.

import type { HubDB } from "../data/db";

/** syncMeta: the account name typed on the Sign in form (local to this device). */
export const ACCOUNT_NAME_META = "accountName";
/** Longest account name kept (an email address can be up to 254 characters). */
export const MAX_ACCOUNT_NAME = 254;
/** localStorage: she chose to use this device without signing in. */
export const SIGN_IN_SKIPPED_KEY = "esmeworld.signInSkipped";

/** The name as it is kept: trimmed, at most MAX_ACCOUNT_NAME characters; "" for none. */
export function cleanAccountName(text: string): string {
  return text.trim().slice(0, MAX_ACCOUNT_NAME);
}

export async function getAccountName(db: HubDB): Promise<string> {
  const v = (await db.syncMeta.get(ACCOUNT_NAME_META))?.value;
  return typeof v === "string" ? v : "";
}

/** Keeps the account name (an empty name changes nothing). */
export async function setAccountName(db: HubDB, name: string): Promise<void> {
  const clean = cleanAccountName(name);
  if (clean) await db.syncMeta.put({ key: ACCOUNT_NAME_META, value: clean });
}

/** Whether "Use without signing in" was chosen in this browser. Never throws. */
export function signInSkipped(): boolean {
  try {
    return globalThis.localStorage?.getItem(SIGN_IN_SKIPPED_KEY) === "1";
  } catch {
    return false;
  }
}

/** Remembers (or forgets) "Use without signing in" in this browser. Never throws. */
export function setSignInSkipped(skipped: boolean): void {
  try {
    if (skipped) globalThis.localStorage?.setItem(SIGN_IN_SKIPPED_KEY, "1");
    else globalThis.localStorage?.removeItem(SIGN_IN_SKIPPED_KEY);
  } catch {
    /* private mode or blocked storage: the choice lasts for this visit only */
  }
}
