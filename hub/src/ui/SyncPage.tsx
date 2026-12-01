import { useEffect, useRef, useState } from "react";
import { syncController, useSyncState } from "../sync";
import type { SyncController } from "../sync/controller";
import { DEFAULT_SYNC_URL, getMeta, saveSyncSettings, stopSyncing } from "../sync/engine";
import { deriveToken } from "../sync/token";
import { cleanAccountName, getAccountName, MAX_ACCOUNT_NAME, setAccountName } from "../sync/account";
import {
  confirmJournalKey, giveOldPassphrase, lockJournalHere, retireCandidateForToken, saveJournalKeyFromPairing, saveJournalKeyFromSync,
} from "../journal/keyStore";
import { checkPairingCode } from "../pairing/acceptCode";
import { confirmDeviceOwner, windowFocused } from "../pairing/deviceOwner";
import { pairingCodeForDevice } from "../pairing/devicePairing";
import { MAX_PAIRING_PASSPHRASE, pairingText, type PairingPayload } from "../pairing/pairingText";
import { CODE_FAILED, PairingCode, ScanPairingCode, SYNC_ONLY_NOTE, TOO_LONG } from "./Pairing";
import { TogetherBox } from "./together/TogetherBox";
import { OldPassphrasePrompt } from "./journal/OldPassphrasePrompt";
import { useUpdateHold } from "../native/updateHolds";
import { HiddenUsername } from "./HiddenUsername";

// Simple sign-in (Esme, 1 Dec 2026): the words say "password"; it is the same sync passphrase
// as before, through the same derivations. All wording here is provisional (Esme may reword).

export const SIGN_IN_HEADING = "Sign in";
export const SIGN_IN_AGAIN_HEADING = "Sign in again";
export const USERNAME_LABEL = "Username";
export const PASSWORD_LABEL = "Password";
export const SIGN_IN_BUTTON = "Sign in";
/** Under the Sign in form: the password is also the journal's lock, and can't be reset. */
export const JOURNAL_PASSWORD_LINE =
  "Your password also locks your journal. We can't reset it for you, so let your Passwords app save it.";
export const ADVANCED = "Advanced";
export const OTHER_WAYS = "Other ways to sign in";
export const OTHER_WAYS_LINE = "Scan or paste a pairing code from a device that's already signed in.";
export const SKIP_BUTTON = "Use without signing in";
export const SIGNED_IN = "Signed in.";
export const signedInAs = (name: string) => `Signed in as ${name}.`;
export const SIGNED_IN_HERE = "Signed in on this device.";
export const SIGN_OUT = "Sign out";
export const SIGNED_OUT = "Signed out. Sync is off and your journal is locked on this device.";
/** Fix round 1 (review I2): Sign out also locks the journal here. */
export const SIGN_OUT_LINE =
  "Signing out stops sync on this device and locks your journal here. Your tasks and goals stay on this device; your journal entries stay too, sealed, and only your password opens them again.";
export const CHANGE_PASSWORD = "Change password";
export const CHANGE_PASSWORD_LINE =
  "First the new password is set on the sync server (on the Mac, in Terminal: node sync/tools/set-passphrase.mjs). " +
  "Then type your current and new password here, on a device where your journal is open, and sign in with the new one on your other devices. " +
  "Your old password will still open your journal, so keep it somewhere safe, for example in the notes of this entry in your Passwords app.";
export const CURRENT_PASSWORD_LABEL = "Current password";
export const NEW_PASSWORD_LABEL = "New password";
/** Change password: the current one isn't the one this device signs in with. */
export const NOT_CURRENT_PASSWORD = "That isn't your current password.";
/** Change password while the password is refused here (no current one to check). */
export const SIGN_IN_FIRST = "Sign in again first (above), then change your password.";
export const SAME_PASSWORD = "The new password is the same as the current one.";
export const PASSWORD_CHANGED = "Password changed. Your old password still opens your journal.";
/** Change password: the server refused the new one (not set there yet). */
export const CHANGE_REFUSED =
  "The sync server didn't take the new password, so nothing changed there. Sign in again below with your current password. Set the new one on the sync server first, then change it here.";
/** Change password: the server couldn't be asked (offline, or waiting after wrong tries). */
export const CHANGE_UNCHECKED =
  "Couldn't check the new password with the sync server right now. Sync will try it again by itself. If it's refused, sign in again with your current password.";
/** Fix round 1 (review I5): on the Sign in form, a password the server refused. */
export const WRONG_PASSWORD = "That password wasn't accepted. Check it and try again.";
/** Fix round 1 (review I5): on the Sign in form, the server couldn't be asked (offline, 429). */
export const CANT_CHECK = "Couldn't check your password right now. Try again in a moment.";
/** Review M2: what the username is for. */
export const USERNAME_HINT = "Your username is only for your Passwords app, so it can save and fill your password.";
export const PAIR_ANOTHER = "Pair another device";
/** The fold round pairing on a signed-in device. */
export const PAIR_A_DEVICE = "Pair a device";
export const USERNAME_MISSING = "Enter your username.";
export const PASSWORD_MISSING = "Enter your password.";
export const ADDRESS_MISSING = "Enter the sync address, starting with https://.";
/** Advanced: moving this device to another sync address needs the password again. */
export const ADDRESS_LINE = "To use a different sync address, enter it and your password, then Save.";
export const KEPT_LINE =
  "Your password itself is never kept. Keys made from it are stored on this device so sync can run by itself and your journal can open; Sign out removes them.";

/** The server limits wrong passwords (5 per 15 minutes). */
export const LOCKOUT_LINE =
  "After several wrong passwords, sync stops accepting tries for 15 minutes. Wait, then try again.";
/** 2026-11-17: above the password field for a v1 code. */
export const PASSPHRASE_CODE_LINE =
  "Or type your password to show a code made from it. Use this if the other device has an older version of Esmeworld.";
/** A v2 code whose address isn't https (or this machine). */
export const BAD_CODE_ADDRESS = "That pairing code's sync address can't be used here.";
// Fix round 1 (2026-11-17):
/** Review C1: a device that syncs, and a code for another address. Nothing changes. */
export const otherAddressLine = (address: string) =>
  `That pairing code is for another sync address (${address}), so nothing was changed. ` +
  "To move this device to that address, choose Sign out on this device first, then use the code again.";
/** Review C1: a code whose journal secret isn't this device's journal. Nothing changes. */
export const OTHER_JOURNAL = "That pairing code is for a different journal, so nothing was changed.";
/** Review C1: a new device, a code with an address other than the usual one. */
export const confirmAddressLine = (address: string) =>
  `This code sets up sync with ${address}. Only use it if you set up that address yourself.`;
export const CONFIRM_ADDRESS_BUTTON = "Use this address";
/** Review I2: the Mac's Touch ID or password check didn't pass. */
export const OWNER_REFUSED = "The code is only shown once this Mac has checked it's you.";
/** Review I2: a Mac app too old to have the check. */
export const OWNER_UNAVAILABLE = "Update the Esmeworld app on this Mac to show a code here, or type your password below.";
/**
 * Review RI1: her own code, but nothing on this device can prove its journal part (it once
 * retired another key, and no verifier is here yet): sync is set up, the journal waits.
 */
export const TYPE_PASSPHRASE_ONCE = "Signed in. Type your password once to open your journal on this device.";
/** Review RM5: the code was ready but the page went to the background. */
export const TAP_AGAIN = "Tap Pair another device again to show the code.";
/** Review M4: a v1 code whose password didn't open the journal here. */
export const JOURNAL_MAY_ASK_NOTE = "On the other device, your journal may ask for your password once.";
export const NOT_THIS_PASSWORD = "That isn't the password this device signs in with.";

/** "Last synced" time: the time today, or the date and time on another day. */
function when(ms: number): string {
  const d = new Date(ms);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

/** https anywhere; plain http only for this machine (a local test server). */
function validAddress(text: string): boolean {
  try {
    const u = new URL(text);
    return u.protocol === "https:" || (u.protocol === "http:" && ["127.0.0.1", "localhost"].includes(u.hostname));
  } catch {
    return false;
  }
}

/** The page or app is in the background (a code made meanwhile is not shown). */
const backgrounded = () => typeof document !== "undefined" && document.visibilityState === "hidden";

/**
 * One password form (Sign in, Sign in again, Change password, Advanced). A real form posting
 * nowhere (submit is always prevented; method="post" so even a failure never puts the password
 * in an address), with the autofill names a password manager looks for. The password is held
 * only in this field until submitted; never stored, never logged.
 */
function PasswordForm({
  label,
  username,
  askUsername,
  passwordLabel = PASSWORD_LABEL,
  autoComplete = "current-password",
  submit,
  secondary = false,
  busy,
  check,
  onCommit,
  top,
  children,
}: {
  label: string;
  username: string;
  askUsername: boolean;
  passwordLabel?: string;
  autoComplete?: "current-password" | "new-password";
  submit: string;
  secondary?: boolean;
  busy: boolean;
  /** Says what is missing (and returns false); the typed password then stays in the field. */
  check: (name: string, password: string) => boolean;
  onCommit: (name: string, password: string) => Promise<void>;
  /** Above the fields (Advanced: the sync address). */
  top?: React.ReactNode;
  /** Under the fields, above the button. */
  children?: React.ReactNode;
}) {
  const [name, setName] = useState(username);
  const nameEdited = useRef(false);
  const [password, setPassword] = useState("");
  // The stored name, once read (unless she has started typing one).
  useEffect(() => {
    if (!nameEdited.current) setName(username);
  }, [username]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const n = askUsername ? cleanAccountName(name) : username;
    if (!check(n, password)) return;
    const secret = password;
    setPassword("");
    await onCommit(n, secret);
  }

  return (
    <form method="post" aria-label={label} onSubmit={(e) => void onSubmit(e)}>
      {top}
      {askUsername ? (
        <label className="form-field">
          <span className="form-label">{USERNAME_LABEL}</span>
          <input
            type="text"
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={MAX_ACCOUNT_NAME}
            value={name}
            onChange={(e) => {
              nameEdited.current = true;
              setName(e.target.value);
            }}
          />
        </label>
      ) : (
        <HiddenUsername name={username} />
      )}
      <label className="form-field">
        <span className="form-label">{passwordLabel}</span>
        <input
          type="password"
          name={autoComplete === "new-password" ? "new-password" : "password"}
          autoComplete={autoComplete}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      {children}
      <div className="form-actions">
        <button type="submit" className={secondary ? "btn-secondary" : undefined} disabled={busy}>
          {submit}
        </button>
      </div>
    </form>
  );
}

/**
 * Change password (fix round 1, review I3): the current password (`current-password`) and the
 * new one (`new-password`) in one real form with the username, so a password manager offers to
 * update its entry only for this form, and only once it goes (after the sync server accepted the
 * new one). On any failure both fields keep what was typed and the form stays.
 */
function ChangePasswordForm({
  username,
  busy,
  onChange,
  onDone,
}: {
  username: string;
  busy: boolean;
  onChange: (current: string, next: string) => Promise<boolean>;
  onDone: () => void;
}) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [working, setWorking] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || working) return;
    setWorking(true);
    try {
      if (await onChange(current, next)) {
        setCurrent("");
        setNext("");
        onDone();
      }
    } finally {
      setWorking(false);
    }
  }

  return (
    <form method="post" aria-label={CHANGE_PASSWORD} onSubmit={(e) => void onSubmit(e)}>
      <HiddenUsername name={username} />
      <label className="form-field">
        <span className="form-label">{CURRENT_PASSWORD_LABEL}</span>
        <input type="password" name="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
      </label>
      <label className="form-field">
        <span className="form-label">{NEW_PASSWORD_LABEL}</span>
        <input type="password" name="new-password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
      </label>
      <div className="form-actions">
        <button type="submit" className="btn-secondary" disabled={busy || working}>
          {CHANGE_PASSWORD}
        </button>
      </div>
    </form>
  );
}

/**
 * Sync, and signing in (simple sign-in, 1 Dec 2026).
 * - Not signed in here: "Sign in" (username, password; the sync address under Advanced;
 *   pairing codes under Other ways to sign in). The SignInGate shows the same, with "Use
 *   without signing in", on a device that isn't set up (`gate`).
 * - Signed in: the status first, "Signed in as …" and Sign out (Stop syncing, as before), then
 *   Change password, Pair another device and Advanced, folded away.
 * Signing in is the old Save: the password becomes the sync token and the journal's candidate
 * key exactly as the passphrase did, so the journal opens once sync confirms it.
 */
export function SyncPage({
  controller = syncController,
  gate,
}: {
  controller?: SyncController;
  /** Shown as the Sign in screen: told when signed in, or when she chose not to. */
  gate?: { onSignedIn: () => void; onSkip: () => void };
}) {
  const state = useSyncState(controller);
  // The stored settings have been read once (until then, which view to show isn't known).
  const [loaded, setLoaded] = useState(false);
  // A saved address (applied below once read) wins; else the build's VITE_SYNC_URL; else the
  // deployed server, so on a new device only the username and password have to be typed.
  const [address, setAddress] = useState<string>(import.meta.env.VITE_SYNC_URL || DEFAULT_SYNC_URL);
  const addressEdited = useRef(false);
  const [accountName, setAccountNameShown] = useState("");
  const [busy, setBusy] = useState(false);
  // Signing in from the Sign in form or a code (fix round 1, review I5/M4): the form stays until
  // the sync server has accepted the password; a refused or unchecked one leaves nothing saved.
  const [signingIn, setSigningIn] = useState(false);
  const verifying = useRef(false);
  // What a verified sign-in says once accepted (a code may say the journal needs the password once).
  const acceptedNote = useRef(SIGNED_IN);
  // Change password went through: its form goes (only then may a password manager update).
  const [changed, setChanged] = useState(false);
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState("");
  // Pairing (pair a device by QR code). "Pair another device" shows this device's v2 code (its
  // sync token, address and copy of the journal secret: no password needed). The password
  // signed in with in THIS page visit is kept only in memory as a fallback while the journal key
  // is still being confirmed (a v1 code then); gone when the page is left or a code is hidden.
  const [savedSecret, setSavedSecret] = useState<string | null>(null);
  // The pairing text on screen (null: hidden), with a note when it may not bring the journal.
  // Only in memory.
  const [shown, setShown] = useState<{ text: string; note?: string } | null>(null);
  // A v2 code for a new device with an address other than the usual one, waiting for her
  // "Use this address" (review C1). Its secret is only in memory and wiped on Cancel or leaving.
  const [confirming, setConfirming] = useState<{ code: Extract<PairingPayload, { v: 2 }>; serverUrl: string } | null>(null);
  // Saving settings or pairing runs several steps (a key derived between writes): no automatic
  // update until they are done (fix round 1, M1).
  useUpdateHold(busy || signingIn || confirming !== null, "pairing");
  const confirmingRef = useRef(confirming);
  confirmingRef.current = confirming;
  useEffect(
    () => () => {
      confirmingRef.current?.code.secret?.fill(0);
    },
    [],
  );
  // "Pair another device" is being worked out (the Mac's check, the code): a second tap waits.
  const pairing = useRef(false);
  // "Show pairing code" later: the password pasted for it. Cleared once used.
  const [showField, setShowField] = useState("");
  const [showProblem, setShowProblem] = useState("");

  useEffect(() => {
    let live = true;
    void controller.reload().finally(() => live && setLoaded(true));
    void getAccountName(controller.db).then(
      (n) => live && setAccountNameShown(n),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [controller]);

  // Show the stored address once it has been read (unless the field was already edited).
  useEffect(() => {
    if (state.serverUrl && !addressEdited.current) setAddress(state.serverUrl);
  }, [state.serverUrl]);

  /** What a password form is missing, said; true when it can go ahead. */
  function check(needName: boolean) {
    return (name: string, password: string) => {
      setNote("");
      setProblem("");
      if (needName && !name) {
        setProblem(USERNAME_MISSING);
        return false;
      }
      if (!password) {
        setProblem(PASSWORD_MISSING);
        return false;
      }
      if (!validAddress(address.trim())) {
        setProblem(ADDRESS_MISSING);
        return false;
      }
      return true;
    };
  }

  /** True when the sync server accepted exactly `token` in a whole run (the engine records it). */
  async function accepted(token: string): Promise<boolean> {
    return (await getMeta<string>(controller.db, "acceptedToken").catch(() => undefined)) === token;
  }

  /** Keeps the username, only once its password was accepted (review M1). */
  async function keepName(name: string) {
    if (!name) return;
    await setAccountName(controller.db, name).catch(() => undefined);
    setAccountNameShown(cleanAccountName(name));
  }

  /**
   * Signing in on a device that isn't (the Sign in form, a code there): `save` is the usual save
   * (commit or commitCode). It counts only once the sync server has accepted that token. Refused,
   * or not checkable (offline, waiting after wrong tries): the device goes back to signed out as
   * it was, with nothing of that try kept (its token, its journal candidate and pending wrap),
   * and the form stays, so a browser never takes it for a successful sign-in (review I5, M4, M5).
   */
  async function verifiedSignIn(save: () => Promise<string | null>, name = ""): Promise<boolean> {
    verifying.current = true;
    acceptedNote.current = SIGNED_IN;
    setSigningIn(true);
    try {
      const token = await save();
      if (!token) return false;
      if (await accepted(token)) {
        await keepName(name);
        setProblem("");
        setNote(acceptedNote.current);
        gate?.onSignedIn();
        return true;
      }
      const refused = controller.getState().status === "needs-passphrase";
      try {
        await stopSyncing(controller.db);
        await controller.db.transaction("rw", controller.db.syncMeta, () => retireCandidateForToken(controller.db, token));
      } catch {
        /* shown below either way */
      }
      controller.clearError();
      await controller.reload();
      setSavedSecret(null);
      setNote("");
      setProblem(refused ? WRONG_PASSWORD : CANT_CHECK);
      return false;
    } finally {
      verifying.current = false;
      setSigningIn(false);
    }
  }

  /** Sign in again (a refused password, signed-in view) or Advanced's Save: the usual save. */
  async function saveAgain(name: string, password: string, done = SIGNED_IN) {
    const token = await commit(password, done);
    if (token && (await accepted(token))) await keepName(name);
  }

  /**
   * Change password (fix round 1, review I3): the current password must be the one this device
   * signs in with; then the usual save with the new one (the re-key logic is unchanged). True
   * only once the sync server has accepted the new one, so the form (and a password manager's
   * "update password?") goes only then.
   */
  async function changePassword(current: string, next: string): Promise<boolean> {
    setNote("");
    setProblem("");
    if (!current || !next) {
      setProblem(PASSWORD_MISSING);
      return false;
    }
    try {
      const token = await getMeta<string>(controller.db, "token");
      if (!token) {
        setProblem(SIGN_IN_FIRST); // a refused password: Sign in again comes first
        return false;
      }
      if ((await deriveToken(current)) !== token) {
        setProblem(NOT_CURRENT_PASSWORD);
        return false;
      }
    } catch {
      setProblem("That didn't work. Try again.");
      return false;
    }
    if (current === next) {
      setProblem(SAME_PASSWORD);
      return false;
    }
    const token = await commit(next, "");
    if (!token) return false;
    if (await accepted(token)) {
      setNote(PASSWORD_CHANGED);
      return true;
    }
    setNote("");
    setProblem(controller.getState().status === "needs-passphrase" ? CHANGE_REFUSED : CHANGE_UNCHECKED);
    return false;
  }

  /**
   * Save: the one routine for a typed password and for a scanned or pasted v1 pairing code.
   * Derives the sync token and the journal's candidate key from `secret`. The token once saved
   * (and synced, or tried), else null.
   */
  async function commit(secret: string, done = SIGNED_IN): Promise<string | null> {
    if (busy) return null;
    setNote("");
    setProblem("");
    const serverUrl = address.trim();
    if (!validAddress(serverUrl)) {
      setProblem(ADDRESS_MISSING);
      return null;
    }
    if (!secret) {
      setProblem(PASSWORD_MISSING);
      return null;
    }
    setShown(null);
    setSavedSecret(null);
    // Sign in stays disabled until the whole save (both derivations) is done, so two never
    // overlap (security re-review, fix round 2).
    setBusy(true);
    let token: string;
    try {
      token = await deriveToken(secret);
      await saveSyncSettings(controller.db, { serverUrl, token });
      controller.clearError();
      await controller.reload();
      if (!verifying.current && done) setNote(done); // a sign-in says so only once accepted
    } catch {
      setProblem("That did not save. Try again.");
      setBusy(false);
      return null;
    }
    setSavedSecret(secret);
    // The journal's key from the same password is only a candidate, bound to this token: it
    // can't seal anything until the verifier or the server accepting exactly this token
    // confirms it (review C1). Sync is saved either way; a failure here only means the Journal
    // asks to unlock.
    const journal = saveJournalKeyFromSync(controller.db, secret).catch(() => undefined);
    const sync = controller.syncNow();
    try {
      await journal;
    } finally {
      setBusy(false);
    }
    await sync;
    await confirmJournalKey(controller.db).catch(() => undefined);
    return token;
  }

  /**
   * A v2 code (2026-11-17): set up from what another device that syncs keeps, no password.
   * Review C1: a device that already syncs takes it only for its own address and journal
   * (checkPairingCode), and a device with a working journal key keeps it untouched. A new device
   * is asked before a non-default address is used. The secret becomes a candidate key only when
   * nothing here contradicts it, confirmed only by the journal's verifier (review I1).
   */
  async function commitCode(code: Extract<PairingPayload, { v: 2 }>, addressConfirmed = false): Promise<string | null> {
    let handedOver = false; // the secret now waits in `confirming`
    try {
      if (busy) return null;
      setNote("");
      setProblem("");
      let v: Awaited<ReturnType<typeof checkPairingCode>>;
      try {
        v = await checkPairingCode(controller.db, code, { typed: address.trim() });
      } catch {
        setProblem("That didn't work. Try again.");
        return null;
      }
      if (!v.ok) {
        setProblem(v.why === "other-address" ? otherAddressLine(v.serverUrl) : v.why === "other-journal" ? OTHER_JOURNAL : BAD_CODE_ADDRESS);
        return null;
      }
      if (v.confirmAddress && !addressConfirmed) {
        confirmingRef.current?.code.secret?.fill(0);
        setConfirming({ code, serverUrl: v.serverUrl });
        handedOver = true;
        return null;
      }
      setShown(null);
      setSavedSecret(null);
      setBusy(true);
      try {
        await saveSyncSettings(controller.db, { serverUrl: v.serverUrl, token: code.token });
        addressEdited.current = false;
        setAddress(v.serverUrl);
        controller.clearError();
        await controller.reload();
        const said = v.journalNeedsPassphrase ? TYPE_PASSPHRASE_ONCE : SIGNED_IN;
        if (verifying.current) acceptedNote.current = said;
        else setNote(said);
      } catch {
        setProblem("That did not save. Try again.");
        setBusy(false);
        return null;
      }
      const journal =
        code.secret && v.journal === "new" ? saveJournalKeyFromPairing(controller.db, code.secret, code.token).catch(() => undefined) : undefined;
      const sync = controller.syncNow();
      try {
        await journal;
      } finally {
        code.secret?.fill(0);
        setBusy(false);
      }
      await sync;
      await confirmJournalKey(controller.db).catch(() => undefined);
      return code.token;
    } finally {
      if (!handedOver) code.secret?.fill(0);
    }
  }

  /** "Use this address" / Cancel on a new device's address question. */
  function answerAddress(use: boolean) {
    const c = confirming;
    setConfirming(null);
    if (!c) return;
    if (use) void (signInView ? verifiedSignIn(() => commitCode(c.code, true)) : commitCode(c.code, true));
    else c.code.secret?.fill(0);
  }

  /** A scanned or pasted code of either version (on the Sign in form: counted once accepted). */
  async function takeCode(code: PairingPayload) {
    const save = () => (code.v === 1 ? commit(code.passphrase) : commitCode(code));
    if (signInView) await verifiedSignIn(save);
    else await save();
  }

  /**
   * "Pair another device": this device's v2 code, made at the tap. In the Mac app it first needs
   * Touch ID or the Mac login password (review I2). Carries the journal when this device has its
   * copy of the journal secret. Otherwise the password signed in with in this visit gives it, if
   * it opens the journal here (then the code carries it), or a v1 code saying the journal may
   * ask; with neither, a sync-only code with a note.
   */
  async function pairAnother() {
    if (pairing.current) return;
    pairing.current = true;
    try {
      setShowProblem("");
      const owner = await confirmDeviceOwner();
      if (owner === "refused" || owner === "unavailable") {
        setShowProblem(owner === "refused" ? OWNER_REFUSED : OWNER_UNAVAILABLE);
        return;
      }
      // After the Mac's sheet, the window gets focus back a moment later: wait for it (a code
      // shown before would be hidden at once by the "lost focus" rule), but never show nothing.
      if (owner === "ok") await windowFocused(3000);
      const make = () => pairingCodeForDevice(controller.db).catch(() => null);
      let made = await make();
      let shownNext: { text: string; note?: string } | null = null;
      if (made && !made.journal && savedSecret !== null) {
        const opens = (await giveOldPassphrase(controller.db, savedSecret).catch(() => "wrong" as const)) === "ok";
        if (opens) made = await make();
        else shownNext = { text: pairingText(savedSecret), note: JOURNAL_MAY_ASK_NOTE };
      }
      if (!shownNext && made) shownNext = { text: made.text, ...(made.journal ? {} : { note: SYNC_ONLY_NOTE }) };
      // Gone to the background meanwhile: it is not shown behind her back, and she is told so.
      if (backgrounded()) {
        setShowProblem(TAP_AGAIN);
        return;
      }
      if (shownNext) setShown(shownNext);
      else setShowProblem(CODE_FAILED);
    } finally {
      pairing.current = false;
    }
  }

  /**
   * The code was hidden (Hide, after 2 minutes, or the app going to the background): it is
   * forgotten, and so is any password from this visit. Showing it again is another tap.
   */
  function hideCode() {
    setShown(null);
    setSavedSecret(null);
    setShowField("");
  }

  /**
   * "Show pairing code" from a typed password (a v1 code, which older app versions read):
   * only the one this device syncs with. Typing it is its own proof, so no Touch ID here. If it
   * opens the journal here, this device also keeps its copy of the journal secret (a key from
   * before the re-key update had none), so the next "Pair another device" carries the journal by
   * itself; if not, the code says the journal may ask (review M4).
   */
  async function showFromField(e: React.FormEvent) {
    e.preventDefault();
    const secret = showField;
    setShowField("");
    setShowProblem("");
    if (!secret) return;
    if (secret.length > MAX_PAIRING_PASSPHRASE) {
      setShowProblem(TOO_LONG);
      return;
    }
    try {
      const token = await getMeta<string>(controller.db, "token");
      if (token && (await deriveToken(secret)) !== token) {
        setShowProblem(NOT_THIS_PASSWORD);
        return;
      }
    } catch {
      setShowProblem("That didn't work. Try again.");
      return;
    }
    const opens = (await giveOldPassphrase(controller.db, secret).catch(() => "wrong" as const)) === "ok";
    if (!backgrounded()) setShown({ text: pairingText(secret), ...(opens ? {} : { note: JOURNAL_MAY_ASK_NOTE }) });
  }

  /** Sign out: Stop syncing on this device, as before (the token goes; the data stays). */
  async function stop() {
    setNote("");
    setProblem("");
    setShown(null);
    setSavedSecret(null);
    try {
      await stopSyncing(controller.db);
      // Signing out also locks the journal here (fix round 1, review I2): its keys go, every
      // sealed entry stays.
      await lockJournalHere(controller.db);
      await controller.reload();
      setNote(SIGNED_OUT);
    } catch {
      setProblem("That did not save. Try again.");
    }
  }

  const waiting = state.pendingCount;
  // A refused password is never offered as a code.
  const canPair = state.configured && state.status !== "needs-passphrase";
  // The Sign in view: on the Sign in screen, while signed out, and while a sign-in is being checked.
  const signInView = Boolean(gate) || !state.syncOn || signingIn;
  const signedIn = !signInView;

  const addressField = (
    <label className="form-field">
      <span className="form-label">Sync address</span>
      <input
        type="url"
        value={address}
        onChange={(e) => {
          addressEdited.current = true;
          setAddress(e.target.value);
        }}
      />
    </label>
  );

  const messages = (
    <>
      {state.message && <p role="alert">{state.message}</p>}
      {note && <p role="status">{note}</p>}
      {problem && <p role="alert">{problem}</p>}
    </>
  );

  const confirmAddress = confirming && (
    <div role="group" aria-label="Sync address in the code" className="pairing-confirm">
      <p>{confirmAddressLine(confirming.serverUrl)}</p>
      <div className="form-actions">
        <button type="button" onClick={() => answerAddress(true)}>
          {CONFIRM_ADDRESS_BUTTON}
        </button>
        <button type="button" className="btn-secondary" onClick={() => answerAddress(false)}>
          Cancel
        </button>
      </div>
    </div>
  );

  if (!loaded && !gate) {
    return (
      <section className="sync-page">
        <h1>Sync</h1>
      </section>
    );
  }

  if (!signedIn) {
    return (
      <section className="sync-page signin" aria-labelledby="signin-heading">
        <h1 id="signin-heading">{SIGN_IN_HEADING}</h1>
        <PasswordForm
          label={SIGN_IN_HEADING}
          username={accountName}
          askUsername
          submit={SIGN_IN_BUTTON}
          busy={busy || signingIn}
          check={check(true)}
          onCommit={(n, p) => verifiedSignIn(() => commit(p), n).then(() => undefined)}
        >
          <p>{USERNAME_HINT}</p>
          <p>{JOURNAL_PASSWORD_LINE}</p>
          <details className="signin-fold">
            <summary>{ADVANCED}</summary>
            {addressField}
            <p>{KEPT_LINE}</p>
            <p>{LOCKOUT_LINE}</p>
          </details>
        </PasswordForm>
        {messages}
        <details className="signin-fold">
          <summary>{OTHER_WAYS}</summary>
          <p>{OTHER_WAYS_LINE}</p>
          {confirmAddress}
          <ScanPairingCode busy={busy || signingIn || confirming !== null} onCode={takeCode} />
        </details>
        {gate && (
          <div className="form-actions">
            <button type="button" className="btn-secondary" onClick={gate.onSkip}>
              {SKIP_BUTTON}
            </button>
          </div>
        )}
        {/* The Together link's own box, as before (not on the Sign in screen). */}
        {!gate && <TogetherBox />}
      </section>
    );
  }

  return (
    <section className="sync-page">
      <h1>Sync</h1>
      <section aria-label="Status">
        {state.status === "syncing" && <p role="status">Syncing.</p>}
        {state.configured && (state.lastSyncedAt ? <p>{`Last synced ${when(state.lastSyncedAt)}`}</p> : <p>Not synced yet.</p>)}
        {waiting > 0 && <p>{waiting === 1 ? "1 change waiting" : `${waiting} changes waiting`}</p>}
        {state.stuckCount > 0 && (
          <p>
            {state.stuckCount === 1
              ? "1 change could not be sent. It is kept on this device."
              : `${state.stuckCount} changes could not be sent. They are kept on this device.`}
          </p>
        )}
        {state.quarantineCount > 0 && (
          <p>
            {state.quarantineCount === 1
              ? "1 item from another device couldn't be read yet"
              : `${state.quarantineCount} items from another device couldn't be read yet`}
          </p>
        )}
        {messages}
        <div className="form-actions">
          <button
            type="button"
            className="btn-secondary"
            disabled={!state.configured || state.status === "syncing"}
            onClick={() => void controller.syncNow()}
          >
            Sync now
          </button>
        </div>
      </section>

      {state.status === "needs-passphrase" && (
        <section aria-labelledby="signin-again-heading">
          <h2 id="signin-again-heading">{SIGN_IN_AGAIN_HEADING}</h2>
          <PasswordForm
            label={SIGN_IN_AGAIN_HEADING}
            username={accountName}
            askUsername
            submit={SIGN_IN_BUTTON}
            busy={busy}
            check={check(true)}
            onCommit={(n, p) => saveAgain(n, p)}
          />
        </section>
      )}
      <OldPassphrasePrompt db={controller.db} />

      <p>{accountName ? signedInAs(accountName) : SIGNED_IN_HERE}</p>
      {/* Also after a refused password, so Replace, Merge and imports are never stuck behind it. */}
      <div className="form-actions">
        <button type="button" className="btn-secondary" onClick={() => void stop()}>
          {SIGN_OUT}
        </button>
      </div>
      <p>{SIGN_OUT_LINE}</p>

      {/* Stays mounted after a refusal too: only a change the server took makes it go. */}
      <details className="signin-fold">
        <summary>{CHANGE_PASSWORD}</summary>
        <p>{CHANGE_PASSWORD_LINE}</p>
        {changed ? null : <ChangePasswordForm username={accountName} busy={busy} onChange={changePassword} onDone={() => setChanged(true)} />}
      </details>

      <details className="signin-fold">
        <summary>{PAIR_A_DEVICE}</summary>
        <p>Set up another device without typing: show a pairing code here, then scan it on the other device.</p>
        {shown !== null ? (
          <PairingCode text={shown.text} note={shown.note} onHide={hideCode} />
        ) : (
          canPair && (
            <>
              <div className="form-actions">
                <button type="button" className="btn-secondary" onClick={() => void pairAnother()}>
                  {PAIR_ANOTHER}
                </button>
              </div>
              <form onSubmit={(e) => void showFromField(e)}>
                <p>{PASSPHRASE_CODE_LINE}</p>
                <label className="form-field">
                  <span className="form-label">Password for the pairing code</span>
                  <input type="password" autoComplete="off" value={showField} onChange={(e) => setShowField(e.target.value)} />
                </label>
                <div className="form-actions">
                  <button type="submit" className="btn-secondary" disabled={!showField}>
                    Show pairing code
                  </button>
                </div>
                {showProblem && <p role="alert">{showProblem}</p>}
              </form>
            </>
          )
        )}
        {confirmAddress}
        <ScanPairingCode busy={busy || confirming !== null} onCode={takeCode} />
      </details>

      <details className="signin-fold">
        <summary>{ADVANCED}</summary>
        <PasswordForm
          label={ADVANCED}
          username={accountName}
          askUsername={false}
          submit="Save"
          secondary
          busy={busy}
          check={check(false)}
          onCommit={(n, p) => saveAgain(n, p, "Saved.")}
          top={
            <>
              <p>{ADDRESS_LINE}</p>
              {addressField}
            </>
          }
        />
        <p>{KEPT_LINE}</p>
        <p>{LOCKOUT_LINE}</p>
      </details>

      <TogetherBox />
    </section>
  );
}
