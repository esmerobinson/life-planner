import { useEffect, useState, type ReactNode } from "react";
import { db as appDb, type HubDB } from "../data/db";
import { readSyncGate } from "../data/syncGate";
import { setSignInSkipped, signInSkipped } from "../sync/account";
import { syncController } from "../sync";
import type { SyncController } from "../sync/controller";
import { SyncPage } from "./SyncPage";

/**
 * The Sign in screen on a device that isn't set up (simple sign-in, 1 Dec 2026). Shown once at
 * app start when sync is off here (no token and none waiting for the password again) and she
 * hasn't chosen "Use without signing in" in this browser. A device that already syncs (or had
 * its password refused) never sees it, so existing devices stay signed in. Signing in (or a
 * pairing code) sets up sync and the journal exactly as the Sync page always has, then shows
 * the app. Not a lock: everything on the device was already readable without it.
 *
 * The check reads only this device's settings; if that read fails, the app shows as before
 * (its own notices say what is wrong), never a blank screen.
 */
export function SignInGate({
  children,
  controller = syncController,
  db = appDb,
}: {
  children: ReactNode;
  controller?: SyncController;
  db?: HubDB;
}) {
  const [show, setShow] = useState<boolean | null>(null);

  useEffect(() => {
    let live = true;
    if (signInSkipped()) {
      setShow(false);
      return;
    }
    readSyncGate(db.syncMeta).then(
      (g) => live && setShow(!g.syncOn),
      () => live && setShow(false),
    );
    return () => {
      live = false;
    };
  }, [db]);

  if (show === null) return null; // one quick read of this device's settings
  if (!show) return <>{children}</>;
  return (
    <main className="signin-screen">
      <SyncPage
        controller={controller}
        gate={{
          onSignedIn: () => {
            setSignInSkipped(false);
            setShow(false);
          },
          onSkip: () => {
            setSignInSkipped(true);
            setShow(false);
          },
        }}
      />
    </main>
  );
}
