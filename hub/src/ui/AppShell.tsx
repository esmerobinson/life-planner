import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Link, Outlet, useLocation, useNavigate } from "react-router-dom";
import { PhoneTopBar, phoneTitle } from "./PhoneTopBar";
import { usePhone } from "./usePhone";
import { requestPersistence, type PersistenceStatus } from "../data/storage";
import { needsALook } from "../domain/attention";
import { todayISO } from "../domain/dates";
import { AddDefaultsContext, BASE_ADD_DEFAULTS, OpenAddContext, type AddDefaults } from "./addContext";
import { AddButton } from "./AddButton";
import { UndoLine } from "./DeleteButton";
import { ShellUndoContext, type UndoNote } from "./undoContext";
import { draftHasContent, QuickAdd, type AddDraft } from "./QuickAdd";
import { readAddDraft, writeAddDraft } from "./addDraft";
import { clearQuickDraft, QuickCapture, quickDayAndTime, setQuickDraftFromForm, type QuickDraft } from "./QuickCapture";
import { DEFAULT_SESSIONS } from "../domain/projects";
import { CHECK_DATE_EVENT, ShellContext } from "./shellContext";
import { Sidebar } from "./Sidebar";
import { UpdatePrompt } from "./UpdatePrompt";
import { addUpdateHold, clearPageEdits } from "../native/updateHolds";
import { DbClosedNotice } from "./DbClosedNotice";
import { db } from "../data/db";
import { migrateMilestones } from "../data/migrateMilestones";
import { migrateGoalsV2 } from "../data/goalsV2Repo";
import { PanelProvider } from "./panelContext";
import { SidePanel } from "./SidePanel";
import { isSearchShortcut, SearchDialog } from "./SearchDialog";
import { useHubData } from "./useHubData";
import { syncController } from "../sync";
import { togetherRunner } from "../together/runner";
import { inboxRunner } from "../inbox/runner";
import { FarmProvider } from "../farm/FarmContext";
import { Nook } from "../farm/Nook";
import { ErrorGuard } from "./ErrorGuard";
import { useReminderScheduler } from "../reminders/scheduler";
import { calendarRunner } from "../data/calendarSync";
import { useNativeNavigate } from "../reminders/nativeNavigate";
import { WhatIDidContext } from "./whatIDid/context";
import { WhatIDidSheet } from "./whatIDid/WhatIDidSheet";
import { didTarget } from "../domain/whatIDid";
import { recoverDidDraft } from "../data/didDraft";
import { schedulePhotoSweep, sweepRemovedPhotos } from "../data/photoPurge";
import type { DidEntry, Item } from "../domain/types";

/** How often the shell re-reads the clock (a technical check, not a motion timing). */
const CLOCK_CHECK_MS = 60_000;

export function AppShell() {
  const [, setClock] = useState(0); // bumped on focus/visibility/interval so `today` is re-read
  const today = todayISO();
  const { items, goals, meetings, cards, dreams, refresh } = useHubData(today);
  const [adding, setAdding] = useState(false);
  // Where Add opens pre-set, as the current page says (addContext.ts); read when it opens.
  const [addDefaults, setAddDefaults] = useState<AddDefaults | null>(null);
  const [addOpened, setAddOpened] = useState(0);
  const addButton = useRef<HTMLButtonElement>(null);
  // The full Add form's kept draft, kept on this device as she types (addDraft.ts), so the Mac
  // app updating itself or the phone's automatic update loses nothing (housekeeping 1 Dec).
  const [startDraft] = useState(readAddDraft);
  const addDraft = useRef<AddDraft | null>(startDraft);
  const draftOnDevice = useRef(true);
  const keepAddDraft = useCallback((d: AddDraft | null) => {
    addDraft.current = d;
    draftOnDevice.current = writeAddDraft(d && draftHasContent(d) ? d : null);
  }, []);
  // Only when it could not be kept on the device (storage blocked) does the phone's automatic
  // update wait until it is added or cancelled (native/pwaUpdate.ts).
  useEffect(
    () => addUpdateHold(() => (addDraft.current && draftHasContent(addDraft.current) && !draftOnDevice.current ? "draft" : null)),
    [],
  );
  // A new page drops the old page's unsaved form state (as it always has), so its edits no longer
  // hold the automatic update (native/updateHolds.ts). A layout effect: cleared in the same commit
  // that shows the new page (the router renders a page change as a transition, and a passive
  // effect could still be waiting when she leaves and comes back; e2e pwa-auto-update).
  const pathname = useLocation().pathname;
  useLayoutEffect(() => clearPageEdits(), [pathname]);
  const [version, setVersion] = useState(0);
  const [persistence, setPersistence] = useState<PersistenceStatus | null>(null);
  const unsorted = items.filter((i) => i.areaId === "inbox" && i.status === "open").length;
  const look = needsALook(items, today);
  // An unsorted item with a deadline is in both: count it once.
  const lookCount = [...look.overdue, ...look.dueSoon, ...look.stale].filter((i) => i.areaId !== "inbox").length;
  const inboxCount = unsorted + lookCount;
  const inboxLabel = inboxCount > 0 ? `Inbox (${inboxCount})` : "Inbox";
  const phone = usePhone();
  const location = useLocation();
  const navigate = useNavigate();
  // Home with the quick add open (her home-screen "Add" bookmark, /add).
  const atAdd = location.pathname === "/add";
  // Esme's Rio is a full-window game (Esme, 2026-11-17): none of the app's own chrome round it.
  const game = location.pathname === "/farm" || location.pathname === "/farm/";
  // The Mac app's reminders follow every change (does nothing elsewhere).
  useReminderScheduler();
  useNativeNavigate();

  // Ask the browser once, on start, to keep this data.
  useEffect(() => {
    let live = true;
    void requestPersistence().then((s) => live && setPersistence(s));
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    const bump = () => setClock((c) => c + 1);
    const onVisible = () => {
      if (document.visibilityState !== "hidden") bump();
    };
    window.addEventListener("focus", bump);
    window.addEventListener(CHECK_DATE_EVENT, bump);
    document.addEventListener("visibilitychange", onVisible);
    // A tab left focused across midnight gets no focus event; check the date periodically.
    const timer = setInterval(bump, CLOCK_CHECK_MS);
    return () => {
      window.removeEventListener("focus", bump);
      window.removeEventListener(CHECK_DATE_EVENT, bump);
      document.removeEventListener("visibilitychange", onVisible);
      clearInterval(timer);
    };
  }, []);

  const changed = useCallback(async () => {
    // Legacy goal milestones become flagged tasks (idempotent; waits for the first sync
    // pull; writes nothing when there is nothing to convert). Run on start, after every
    // sync and after local changes such as a restore, so late arrivals are converted too.
    await migrateMilestones(todayISO()).catch((e: unknown) => {
      // Retried on the next change; leave a trace rather than fail silently (review M-6).
      console.warn("Milestone migration did not run:", e);
      return 0;
    });
    await refresh();
    setVersion((v) => v + 1);
    // Goals v2 (design 4.7): the start month and Journal links from "counts from"; same gate,
    // idempotent. Never awaited (fix round 4): a change's own refresh must not wait on it (a habit's
    // repeat editor closed late); views re-read only if it wrote.
    void migrateGoalsV2(todayISO()).then(
      (wrote) => {
        if (wrote > 0) void refresh().then(() => setVersion((v) => v + 1));
      },
      (e: unknown) => console.warn("Goals v2 migration did not run:", e),
    );
  }, [refresh]);

  useEffect(() => {
    void changed();
  }, [changed]);

  // Automatic sync (does nothing until an address and passphrase are saved on the Sync
  // page). Rows that arrive refresh every view the same way a local write does.
  useEffect(() => syncController.start({ onSynced: () => void changed() }), [changed]);
  // The Together link copies after each finished sync run (only on a device signed in to it).
  useEffect(() => togetherRunner.start(syncController), []);
  // The Claude inbox: entries Claude dropped are filed after each finished sync run (inbox/runner.ts).
  useEffect(() => inboxRunner.start(syncController), []);
  // Apple Calendar in and out, on the Mac only (Meetings Phase 2): on launch, coming back, every
  // 15 minutes, a change in Calendar; the Esmeworld calendar soon after a meeting changes.
  useEffect(() => calendarRunner.start(syncController), []);

  // The shell's Undo line (fix round 1, I-2): e.g. after a project lost its sessions.
  const [undoNote, setUndoNote] = useState<UndoNote | null>(null);
  useEffect(() => setUndoNote(null), [location.pathname]); // a new page: the line goes
  const undoNow = useCallback(async () => {
    const note = undoNote;
    if (!note) return;
    if (!(await note.undo())) return;
    setUndoNote(null);
    await changed();
  }, [undoNote, changed]);

  // "+ Add a book" (and the like): Add opens pre-set as asked, not as the page says.
  const [addOverride, setAddOverride] = useState<AddDefaults | null>(null);
  // The round + opens the one-box quick add, on the phone (Esme, 2026-11-17) and on a computer
  // (her "do what's best", 2026-11-17); "More options" and "+ Add a book" and the like open the
  // full form.
  const [addMode, setAddMode] = useState<"quick" | "full">("full");
  // The full form opened by More options: it starts from the quick box's text, and keeps the
  // quick draft in step until it adds or is cancelled.
  const [handover, setHandover] = useState<AddDraft | null>(null);
  const fromQuick = useRef(false);
  const toggleAdd = useCallback(
    (open: boolean) => {
      if (open) {
        setAddOpened((n) => n + 1); // a fresh form, pre-set from this page
        setAddMode("quick");
        setHandover(null);
        fromQuick.current = false;
      }
      setAddOverride(null);
      setAdding(open);
      // Closed on /add: Home is what was under it.
      if (!open && atAdd) navigate("/", { replace: true });
    },
    [atAdd, navigate],
  );
  const openAddWith = useCallback((d: AddDefaults) => {
    setAddOpened((n) => n + 1);
    setAddMode("full");
    setHandover(null);
    fromQuick.current = false;
    setAddOverride(d);
    setAdding(true);
  }, []);
  // /add: the quick add opens by itself (no tap: on an iPhone the keyboard then waits for a tap on the box).
  useEffect(() => {
    if (!atAdd) return;
    setAddOpened((n) => n + 1);
    setAddMode("quick");
    setHandover(null);
    fromQuick.current = false;
    setAddOverride(null);
    setAdding(true);
  }, [atAdd]);
  // On /add, "Add to Home Screen" saves an icon that opens /add (its own manifest and name).
  useEffect(() => {
    if (!atAdd) return;
    const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    const title = document.querySelector<HTMLMetaElement>('meta[name="apple-mobile-web-app-title"]');
    const was = { href: link?.getAttribute("href"), title: title?.getAttribute("content") };
    link?.setAttribute("href", "/manifest-add.webmanifest");
    title?.setAttribute("content", ADD_BOOKMARK_NAME);
    return () => {
      if (link && was.href) link.setAttribute("href", was.href);
      if (title && was.title) title.setAttribute("content", was.title);
    };
  }, [atAdd]);
  /**
   * More options: the full form, starting from what was typed and the day and time chosen (its
   * Do it on and Time: URGENT fix, 29 Nov 2026, they used to be dropped), its title focused in the
   * same tap.
   */
  const moreOptions = useCallback((d: QuickDraft) => {
    const base = addDefaults ?? BASE_ADD_DEFAULTS;
    // A meeting draft's day and time are the meeting's, not a to-do's: only its title goes on.
    const chosen = d.meeting ? {} : quickDayAndTime(d, today);
    // The box's day replaces the form's; its time goes with it (a time only with a day).
    const dayAndTime = chosen.pinnedDate ? { pinnedDate: chosen.pinnedDate, time: chosen.time ?? "" } : null;
    flushSync(() => {
      fromQuick.current = true;
      // The full form's own kept draft carries on when the box holds its title (or nothing);
      // new text in the box starts a fresh form with it.
      const kept = addDraft.current && draftHasContent(addDraft.current) ? addDraft.current : null;
      const same = kept && (!d.text.trim() || d.text === kept.title);
      setHandover(
        same
          ? dayAndTime ? { ...kept, ...dayAndTime } : null
          : d.text.trim() || dayAndTime ? { ...blankDraft(base), title: d.text, ...dayAndTime } : null,
      );
      setAddOpened((n) => n + 1);
      setAddMode("full");
    });
    document.querySelector<HTMLElement>(".add-sheet [data-focus-first], .add-pop [data-focus-first]")?.focus();
  }, [addDefaults, today]);

  // ⌘K search (3A): ⌘K on a Mac, Ctrl+K elsewhere, from any page; the phone's 🔍 too.
  const [searching, setSearching] = useState(false);
  const openSearch = useCallback(() => {
    setAdding(false); // one pop-up at a time
    setSearching(true);
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isSearchShortcut(e)) return;
      e.preventDefault();
      openSearch();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [openSearch]);

  // "What did you do?" after a to-do tick (Esme, 19 Nov 2026). One pop-up at a time.
  const [didAsk, setDidAsk] = useState<{
    item: Item; at: Pick<DidEntry, "id" | "on" | "session">; n: number; back: readonly (HTMLElement | null | undefined)[];
  } | null>(null);
  const askDid = useCallback((item: Item, session?: string, back: readonly (HTMLElement | null | undefined)[] = []) => {
    setAdding(false);
    setSearching(false);
    setDidAsk((was) => ({ item, at: didTarget(item, todayISO(), session, true), n: (was?.n ?? 0) + 1, back }));
  }, []);
  // Words typed in it when the app was closed mid-word are saved on start; photos removed before
  // the app was closed are deleted once their grace period is over (review I1).
  useEffect(() => {
    void recoverDidDraft()
      .then(() => changed())
      .catch(() => undefined);
    void sweepRemovedPhotos().catch(() => undefined);
    schedulePhotoSweep();
  }, [changed]);

  const ctx = useMemo(() => ({ refresh: changed, version, today, persistence }), [changed, version, today, persistence]);

  return (
    <ShellContext.Provider value={ctx}>
      <AddDefaultsContext.Provider value={setAddDefaults}>
      <OpenAddContext.Provider value={openAddWith}>
      <ShellUndoContext.Provider value={setUndoNote}>
      <WhatIDidContext.Provider value={askDid}>
      <PanelProvider>
      <FarmProvider items={items} goals={goals} today={today}>
      {/* /farm is the game: a fixed screen beside the sidebar (rio/GameScreen.tsx, game-screen.css). */}
      <div className={`app-shell${phone ? " is-phone" : ""}${game ? " is-game" : ""}`}>
        {!phone && !game && <Sidebar />}
        <main className={phone && phoneTitle(location.pathname) ? "app-content has-bar-title" : "app-content"}>
          {phone && !game && <PhoneTopBar inboxLabel={inboxLabel} onSearch={openSearch} />}
          <UpdatePrompt />
          <DbClosedNotice db={db} />
          {/* Always shown (in the phone top bar on phone): on a fresh install it is the only way to reach Import.
              It floats right, so the page's h1 is the first thing on the page (1C: Add left this row). */}
          {!phone && !game && (
            <div className="shell-actions">
              <Link to="/inbox" className="btn-secondary shell-inbox">{inboxLabel}</Link>
            </div>
          )}
          {/* A page that throws while drawing shows this instead; the sidebar and every other page stay (bug #46). */}
          <ErrorGuard resetOn={location.pathname} name="page" fallback={<PageProblem />}>
            <Outlet />
          </ErrorGuard>
          <SidePanel items={items} goals={goals} meetings={meetings} cards={cards} today={today} onChanged={changed} />
          {searching && (
            <SearchDialog items={items} goals={goals} meetings={meetings} cards={cards} dreams={dreams} today={today} phone={phone} onClose={() => setSearching(false)} />
          )}
          {didAsk && (
            <WhatIDidSheet
              key={didAsk.n}
              item={items.find((i) => i.id === didAsk.item.id) ?? didAsk.item}
              at={didAsk.at}
              back={didAsk.back}
              today={today}
              phone={phone}
              onClose={() => setDidAsk(null)}
              onSaved={changed}
            />
          )}
          {/* Only while there is something to undo: an always-there status region would be a
              second "status" on pages that have their own. */}
          {undoNote && (
            <div className="shell-undo has-note">
              <UndoLine message={undoNote.message} onUndo={() => void undoNow()} takeFocus />
            </div>
          )}
          {!game && <AddButton open={adding} onToggle={toggleAdd} phone={phone} buttonRef={addButton}>
            {(close) =>
              addMode === "quick" ? (
                <QuickCapture key={addOpened} today={today} autoFocus onAdded={() => void changed()} onMore={moreOptions} />
              ) : (
              <QuickAdd
                key={addOpened}
                today={today}
                autoFocus
                defaults={addOverride ?? addDefaults ?? BASE_ADD_DEFAULTS}
                // A click outside, Escape or the button keep what was typed for the next open (I-5);
                // Cancel and a successful add start afresh. Opened as asked ("+ Add a book"): fresh.
                // Opened by More options: what the quick box had.
                initial={handover ?? (!addOverride && addDraft.current && draftHasContent(addDraft.current) ? addDraft.current : undefined)}
                onDraft={(d) => {
                  // The quick box's text, day and time follow the form, so closing it and adding from
                  // the quick box loses nothing.
                  if (fromQuick.current) setQuickDraftFromForm(d, today);
                  // A fresh form opened as asked ("+ Add a book") must not wipe a draft kept from
                  // before until something is typed in it (review M-12).
                  if (addOverride && !draftHasContent(d)) return;
                  keepAddDraft(d);
                }}
                onCancel={() => {
                  keepAddDraft(null);
                  if (fromQuick.current) clearQuickDraft();
                  close();
                }}
                onAdded={() => {
                  keepAddDraft(null);
                  if (fromQuick.current) clearQuickDraft();
                  close(); // saved: the form goes away and focus goes back to "+" (a failed save never reaches here)
                  void changed();
                }}
              />
              )
            }
          </AddButton>}
          {/* On the phone the nook stands bottom left on every page. Not on the desktop game screen (Esme,
              2026-11-17: "Bottom left UI box seems to be redundant"): its moments pop up there instead (rio/GameMoments.tsx). */}
          {phone && <ErrorGuard name="nook"><Nook phone /></ErrorGuard>}
        </main>
      </div>
      </FarmProvider>
      </PanelProvider>
      </WhatIDidContext.Provider>
      </ShellUndoContext.Provider>
      </OpenAddContext.Provider>
      </AddDefaultsContext.Provider>
    </ShellContext.Provider>
  );
}

/** The home-screen bookmark's name (WORDING PROVISIONAL, for Esme / Design). */
const ADD_BOOKMARK_NAME = "Add";

/** An empty full-form draft, pre-set as the page says (More options fills in the title). */
function blankDraft(d: AddDefaults): AddDraft {
  return {
    title: "", type: d.type, areaId: d.areaId, goalId: "", priority: 2, due: "", recur: [], notes: "",
    goalKind: "finite", deadline: "", target: "", sessionCount: String(DEFAULT_SESSIONS), time: "",
  };
}

/** Wording provisional (for Esme / Design). */
function PageProblem() {
  return (
    <div role="alert">
      <p>This page hit a problem. Everything you wrote is saved.</p>
      <button type="button" className="btn-secondary" onClick={() => window.location.reload()}>
        Reload
      </button>
    </div>
  );
}
