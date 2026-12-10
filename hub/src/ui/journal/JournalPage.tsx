import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Link, Navigate, useLocation, useParams } from "react-router-dom";
import { db } from "../../data/db";
import { isKeychainError, unlockJournal, unlockJournalWithSecret, type UnlockResult } from "../../journal/keyStore";
import { checkPairingCode } from "../../pairing/acceptCode";
import type { PairingPayload } from "../../pairing/pairingText";
import type { RowStatus } from "../../journal/rows";
import type { ISODate } from "../../domain/types";
import { addDays } from "../../domain/dates";
import { syncController } from "../../sync";
import type { SyncController } from "../../sync/controller";
import { getDeviceId } from "../../sync/engine";
import { ScanPairingCode } from "../Pairing";
import { HiddenUsername } from "../HiddenUsername";
import { getAccountName } from "../../sync/account";
import { Streak } from "../Streak";
import { LOADING_LINE } from "./bits";
import { DailyCheckIn } from "./DailyCheckIn";
import { ReadOnlyTick, type TickState } from "./JournalStrip";
import { loadTimeout } from "./loadTimeout";
import { MentalHealthExercise } from "./MentalHealthExercise";
import { MorningPages } from "./MorningPages";
import { OldPassphrasePrompt } from "./OldPassphrasePrompt";
import { ReadBack } from "./ReadBack";
import { JOURNAL_TABS, TAB_FOR_HASH, tabPath, ticks, type JournalTabId, type TickingTabId } from "./tabs";
import { HARD_MOMENT, HardMomentView, NotesToMyself } from "./NotesToMyself";
import { useJournalKey } from "./useJournalKey";
import { useJournalRows } from "./useJournalRows";
import { useTabsStacked } from "./useTabsFit";
import { usePhone } from "../usePhone";
import { LearnedToday } from "../together/LearnedToday";
import { PrivateDayTick } from "../together/PrivateDayTick";
import { DailyLog } from "./RoutineForms";
import { WeeklyReviewTab } from "./WeeklyReviewTab";
import { TherapyHomeworkTab } from "./TherapyHomeworkTab";
import { LogTriggerLink, TriggersTab } from "./TriggersTab";

// The monthly review (its letter, the Rio sticker pop-in and the reflections box) loads only when
// its tab opens: the sticker art and the letter's reads stay out of the main bundle.
const MonthlyReviewTab = lazy(() => import("./MonthlyReviewTab").then((m) => ({ default: m.MonthlyReviewTab })));
import { RoutineDayLine } from "../together/RoutineDayLine";
import { TOGETHER_WORDS } from "../together/wording";

/** While a typed passphrase waits for sync to accept it (review C1's suggested words). */
export const CHECKING_LINE = "Checking your password with sync…";
/** The key check or the device id failed, or didn't answer in time (2026-11-02). */
export const CANT_OPEN_JOURNAL = "Can't open your journal on this device right now.";
/**
 * The stored journal key can't be read any more (in the Mac app: it was stored by a build
 * that used the macOS keychain, 2026-11-02). Shown above the passphrase field. Nothing is deleted.
 */
export const UNLOCK_AGAIN_LINE = "Unlock your journal once more with your password.";
/**
 * Placeholder wording (Esme may reword; journal-rekey report): accurate for both passphrases
 * after a sync passphrase change (the old one always opens the journal; the new one once a
 * device where the journal is open has taken it).
 */
export const UNLOCK_LINE =
  "Your journal is private to you. Type your password to open it on this device. If you changed your password, your old one still works, and the new one works once you've typed it on a device where the journal is open.";
/** Placeholder wording (Esme may reword): a passphrase that opens neither the journal nor a wrap. */
export const WRONG_PASSPHRASE_LINE =
  "That password doesn't open your journal. If you've just changed it, type the new one first on a device where the journal is open, or use your old one. Try again.";
/** Placeholder wording (Esme may reword), 2026-11-17: a v2 pairing code made without the journal. */
export const CODE_WITHOUT_JOURNAL = "That pairing code doesn't include your journal. Type your password instead.";
/**
 * Placeholder wording (Esme may reword), review C1: a code for another sync setup or another
 * journal key than this device's. Nothing was changed.
 */
export const CODE_REFUSED_LINE =
  "This device can't open your journal with that pairing code, so nothing was changed. Type your password instead.";
/** Placeholder wording (Esme may reword), simple sign-in: the pairing code, folded away. */
export const OTHER_WAYS_TO_UNLOCK = "Other ways to unlock";
/** WebCrypto threw while reading or storing the journal key (Mac app). Nothing is deleted. */
export const KEYCHAIN_LINE =
  "This Mac's keychain didn't let Esmeworld open your journal key. Quit and reopen Esmeworld, enter your Mac login password and choose Always Allow.";

const isTab = (t: string | undefined): t is JournalTabId => JOURNAL_TABS.some((x) => x.id === t);

/**
 * The Journal (journal brief; Journal v2): big tabs, in her order: Mental health exercise ·
 * Weekly review (v2, its own tab) · Monthly review · Morning pages · Daily check-in · Read back · Notes to myself,
 * each at its own address (`/journal`
 * opens the exercise); stacked when they don't fit in a row. Once the journal is open, "Hard
 * moment" (top right, every tab) opens her notes to herself at once. Each of the first three shows a small read-only tick when that part is done
 * today, and its streak. Everything here is end-to-end encrypted. Only a CONFIRMED key shows
 * or writes entries; without one the page shows "Unlock journal" (or "Checking your
 * passphrase with sync…", or a can't-open line with Try again) above the tabs. Synced entries
 * still arrive and wait, sealed.
 */
export function JournalPage({ today, controller = syncController }: { today: ISODate; controller?: SyncController }) {
  const { tab } = useParams();
  const location = useLocation();
  const view = useJournalKey();
  const device = useDeviceId();
  const rows = useJournalRows(today);
  const asked = useRef(false);
  const tabsRef = useRef<HTMLElement>(null);
  const stacked = useTabsStacked(tabsRef, usePhone());
  // "Hard moment": her notes, open over the page.
  const [hard, setHard] = useState(false);

  // A candidate key is confirmed by a successful sync: ask for one (once per visit).
  useEffect(() => {
    if (view.state !== "checking" || asked.current) return;
    asked.current = true;
    void controller.syncNow().catch(() => undefined);
  }, [view.state, controller]);

  // `/journal` (or an earlier `/journal#morning-pages` link, or an unknown tab) opens a tab.
  if (!isTab(tab)) return <Navigate to={tabPath(TAB_FOR_HASH[location.hash] ?? "exercise")} replace />;

  const deviceId = device.state === "ok" ? device.id : null;
  // Never blank (2026-11-02): until the journal opens, the tabs still show (no ticks) under
  // whatever this device can say: Loading…, Unlock, Checking, or a can't-open line with Try again.
  const keyProblem = view.state === "error" ? view.problem : null;
  const deviceProblem = view.state === "confirmed" && device.state === "error";
  const loading = view.state === "loading" || (view.state === "confirmed" && device.state === "loading");
  const open = view.state === "confirmed" && deviceId ? { jk: view.jk, deviceId } : null;
  const retry = () => {
    if (keyProblem) view.retry();
    if (device.state === "error") device.retry();
  };
  const status: Record<TickingTabId, RowStatus | null> =
    rows.state === "ok" ? { exercise: rows.exercise, morning: rows.morning, "check-in": rows.checkin } : { exercise: null, morning: null, "check-in": null };
  const unknown: TickState = loading || rows.state === "loading" ? "loading" : "locked";
  const current = JOURNAL_TABS.find((t) => t.id === tab)!;

  return (
    <div className="journal-page">
      <div className="journal-head">
        <h1>Journal</h1>
        {open && (
          <button type="button" className="journal-hard-moment" onClick={() => setHard(true)}>
            {HARD_MOMENT}
          </button>
        )}
        {/* Triggers' quick log, one tap from every tab (PLACEHOLDER look and place, for Design). */}
        {open && <LogTriggerLink />}
      </div>
      {open && hard && <HardMomentView jk={open.jk} onClose={() => setHard(false)} />}
      {loading ? (
        <p className="journal-muted" role="status">
          {LOADING_LINE}
        </p>
      ) : keyProblem || deviceProblem ? (
        <div className="journal-card" role="alert">
          <p>{keyProblem === "keychain" ? KEYCHAIN_LINE : CANT_OPEN_JOURNAL}</p>
          <button type="button" className="btn-secondary" onClick={retry}>
            Try again
          </button>
        </div>
      ) : view.state === "checking" ? (
        <section className="journal-card" aria-labelledby="unlock-journal">
          <h2 id="unlock-journal" className="journal-big">
            Unlock journal
          </h2>
          <p role="status">{CHECKING_LINE}</p>
          <p>
            <Link to="/sync">Sync</Link>
          </p>
        </section>
      ) : view.state === "locked" ? (
        <UnlockJournal />
      ) : view.state === "unreadable" ? (
        <UnlockJournal again />
      ) : null}
      <nav ref={tabsRef} className={stacked ? "journal-tabs is-stacked" : "journal-tabs"} aria-label="Journal parts">
        {JOURNAL_TABS.map((t) => {
          const selected = t.id === tab;
          const s = ticks(t.id) ? status[t.id] : undefined;
          return (
            <Link
              key={t.id}
              to={t.path}
              className={selected ? "journal-tab is-selected" : "journal-tab"}
              aria-current={selected ? "page" : undefined}
            >
              {ticks(t.id) && (
                <ReadOnlyTick state={open && s ? (s.done ? "done" : "todo") : unknown} title={t.title} inLink />
              )}
              <span className="journal-tab-label">{t.title}</span>
              {open && s && <Streak n={s.streak} week={s.week} always />}
            </Link>
          );
        })}
      </nav>
      {open && <OldPassphrasePrompt db={db} className="journal-card" />}
      {open && (
        <section className="journal-card journal-panel" aria-labelledby="journal-panel-heading">
          <h2 id="journal-panel-heading" className="visually-hidden">
            {current.title}
          </h2>
          {tab === "exercise" && <MentalHealthExercise jk={open.jk} today={today} deviceId={open.deviceId} />}
          {tab === "exercise" && <LearnedToday jk={open.jk} today={today} deviceId={open.deviceId} />}
          {tab === "exercise" && <PrivateDayTick jk={open.jk} date={today} part="exercise" />}
          {tab === "weekly-review" && <WeeklyReviewTab jk={open.jk} today={today} deviceId={open.deviceId} />}
          {tab === "therapy" && <TherapyHomeworkTab jk={open.jk} today={today} deviceId={open.deviceId} />}
          {tab === "monthly-review" && (
            <Suspense fallback={<p className="journal-muted" role="status">{LOADING_LINE}</p>}>
              <MonthlyReviewTab jk={open.jk} today={today} deviceId={open.deviceId} />
            </Suspense>
          )}
          {tab === "morning" && <MorningPages jk={open.jk} today={today} deviceId={open.deviceId} />}
          {tab === "check-in" && <DailyCheckIn jk={open.jk} today={today} deviceId={open.deviceId} />}
          {tab === "check-in" && (
            <DailyLog jk={open.jk} date={today} deviceId={open.deviceId} extra={(d) => <RoutineDayLine jk={open.jk} date={today} day={d} />} />
          )}
          {tab === "check-in" && <PrivateDayTick jk={open.jk} date={today} part="checkin" />}
          {/* Yesterday's log below today's tick, with its own tick for that day (fix round 2, R-I1; placement for Design). */}
          {tab === "check-in" && (
            <DailyLog
              jk={open.jk} date={addDays(today, -1)} deviceId={open.deviceId} yesterday
              extra={() => (
                <>
                  <PrivateDayTick jk={open.jk} date={addDays(today, -1)} part="checkin" label={TOGETHER_WORDS.privateTickYesterday} />
                </>
              )}
            />
          )}
          {tab === "read-back" && <ReadBack jk={open.jk} today={today} deviceId={open.deviceId} />}
          {tab === "notes" && <NotesToMyself jk={open.jk} today={today} deviceId={open.deviceId} />}
          {tab === "triggers" && <TriggersTab jk={open.jk} today={today} deviceId={open.deviceId} />}
        </section>
      )}
    </div>
  );
}

type DeviceView = { state: "loading" } | { state: "ok"; id: string } | { state: "error" };

/** This device's id, never stuck: a failure, or no answer within loadTimeout.ms, is "error". */
function useDeviceId(): DeviceView & { retry: () => void } {
  const [view, setView] = useState<DeviceView>({ state: "loading" });
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let alive = true;
    setView({ state: "loading" });
    const timer = setTimeout(() => alive && setView((v) => (v.state === "loading" ? { state: "error" } : v)), loadTimeout.ms);
    void getDeviceId(db)
      .then(
        (id) => alive && setView({ state: "ok", id }),
        () => alive && setView({ state: "error" }),
      )
      .finally(() => clearTimeout(timer));
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [tries]);
  const retry = useCallback(() => setTries((n) => n + 1), []);
  return { ...view, retry };
}

const PROBLEMS: Record<Exclude<UnlockResult, "ok" | "checking"> | "failed" | "keychain" | "no-journal", React.ReactNode> = {
  wrong: WRONG_PASSPHRASE_LINE,
  "no-journal": CODE_WITHOUT_JOURNAL,
  "code-refused": CODE_REFUSED_LINE,
  "no-sync": (
    <>
      Sign in on this device first, then unlock the journal here. <Link to="/sync">Sync</Link>
    </>
  ),
  "sync-unconfirmed": (
    <>
      That doesn't match the password this device signed in with, and sync hasn't accepted that one yet. If it has a
      typo, sign in again on the Sync page. <Link to="/sync">Sync</Link>
    </>
  ),
  failed: "That didn't work. Try again.",
  keychain: KEYCHAIN_LINE,
};

/**
 * The passphrase is held only in this field until Unlock; never stored, never logged.
 * `again`: a key is stored here but can't be read any more, so it asks for the passphrase once more.
 */
function UnlockJournal({ again = false }: { again?: boolean }) {
  const [passphrase, setPassphrase] = useState("");
  // The Sign in form's username, so a password manager fills the password here too.
  const [account, setAccount] = useState("");
  useEffect(() => {
    let live = true;
    void getAccountName(db).then(
      (n) => live && setAccount(n),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<keyof typeof PROBLEMS | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const secret = passphrase;
    setPassphrase("");
    await unlock(secret);
  }

  /** Unlock: the one routine for a typed passphrase and for a scanned or pasted pairing code. */
  async function unlock(secret: string | Extract<PairingPayload, { v: 2 }>) {
    const s = typeof secret === "string" ? null : secret.secret;
    try {
      if (busy) return;
      setProblem(null);
      if (typeof secret !== "string" && !s) {
        setProblem("no-journal");
        return;
      }
      setBusy(true);
      try {
        // A code must be for this device's own sync address and journal (review C1).
        if (typeof secret !== "string") {
          const v = await checkPairingCode(db, secret);
          if (!v.ok) {
            setProblem("code-refused");
            return;
          }
          if (!v.configured) {
            setProblem("no-sync");
            return;
          }
        }
        const result = typeof secret === "string" ? await unlockJournal(db, secret) : await unlockJournalWithSecret(db, s!, secret.token);
        if (result !== "ok" && result !== "checking") setProblem(result);
      } catch (e) {
        setProblem(isKeychainError(e) ? "keychain" : "failed");
      } finally {
        setBusy(false);
      }
    } finally {
      s?.fill(0); // a v2 code's journal secret: wiped once used
    }
  }

  return (
    <section className="journal-card" aria-labelledby="unlock-journal">
      <h2 id="unlock-journal" className="journal-big">
        Unlock journal
      </h2>
      <p>
        {again
          ? UNLOCK_AGAIN_LINE
          : UNLOCK_LINE}
      </p>
      {/* A real form posting nowhere (submit is prevented; post, so never in an address). */}
      <form method="post" aria-label="Unlock journal" onSubmit={(e) => void submit(e)}>
        <HiddenUsername name={account} />
        <label className="form-field">
          <span className="form-label">Password</span>
          <input
            type="password"
            name="password"
            autoComplete="current-password"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
          />
        </label>
        <div className="form-actions">
          <button type="submit" disabled={busy || !passphrase}>
            Unlock
          </button>
        </div>
      </form>
      {problem && <p role="alert">{PROBLEMS[problem]}</p>}
      <details className="signin-fold">
        <summary>{OTHER_WAYS_TO_UNLOCK}</summary>
        <ScanPairingCode busy={busy} onCode={(code) => unlock(code.v === 1 ? code.passphrase : code)} />
      </details>
    </section>
  );
}
