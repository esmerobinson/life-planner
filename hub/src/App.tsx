import { lazy, Suspense } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation, useParams } from "react-router-dom";
import { useShellToday } from "./ui/shellContext";
import { AppShell } from "./ui/AppShell";
import { NAV } from "./ui/areas";
import { AreaPage } from "./ui/AreaPage";
import { ContentPage } from "./ui/content/ContentPage";
import { BackupPage } from "./ui/BackupPage";
import { GoalsPage } from "./ui/GoalsPage";
import { HomePage } from "./ui/HomePage";
import { InboxPage } from "./ui/InboxPage";
import { BinPage } from "./ui/BinPage";
import { SortPage } from "./ui/SortPage";
import { SyncPage } from "./ui/SyncPage";
import { SignInGate } from "./ui/SignInGate";
import { RemindersPage } from "./ui/RemindersPage";
import { RepeatingPage } from "./ui/RepeatingPage";
import { VisionPage } from "./ui/VisionPage";
import { JournalPage } from "./ui/journal/JournalPage";
import { WhatIDidPage } from "./ui/whatIDid/WhatIDidPage";
import { StickersPage } from "./farm/StickersPage";
/**
 * Portuguese (/portuguese) is its own lazily loaded chunk too; each annotated chapter is a further
 * chunk of its own, loaded on demand (portuguese/content.ts), so the main chunk never carries the book.
 */
const PortuguesePage = lazy(() => import("./ui/portuguese/PortuguesePage").then((m) => ({ default: m.PortuguesePage })));

/**
 * There is no Today page (Esme, 2026-11-04: "today page is a little redundant with the
 * existence of home"): old /today links and notifications open Home, keeping what they asked
 * for (?open=<id>, a #hash).
 */
function TodayRedirect() {
  const { search, hash } = useLocation();
  return <Navigate to={{ pathname: "/", search, hash }} replace />;
}

function HomeRoute() {
  return <HomePage today={useShellToday()} />;
}

function DreamsRoute() {
  return <VisionPage today={useShellToday()} />;
}

function GoalsRoute() {
  return <GoalsPage today={useShellToday()} />;
}

/** Old goal links (/goals/<id>) open the goal in the side panel on the Goals page. */
function GoalDetailRoute() {
  const { id = "" } = useParams();
  return <Navigate to={`/goals?open=${encodeURIComponent(id)}`} replace />;
}

function AreaRoute() {
  const today = useShellToday();
  // Content has its own tabs (content planning): Board, Reel Lab, Posting schedule, To-dos.
  return useParams().areaId === "content" ? <ContentPage today={today} /> : <AreaPage today={today} />;
}

function InboxRoute() {
  return <InboxPage today={useShellToday()} />;
}

function SortRoute() {
  return <SortPage today={useShellToday()} />;
}

function BinRoute() {
  return <BinPage today={useShellToday()} />;
}

function JournalRoute() {
  return <JournalPage today={useShellToday()} />;
}

function RepeatingRoute() {
  return <RepeatingPage today={useShellToday()} />;
}

function BackupRoute() {
  return <BackupPage today={useShellToday()} />;
}

export default function App() {
  return (
    <BrowserRouter>
      {/* A device that isn't set up shows Sign in first (simple sign-in, 1 Dec 2026). */}
      <SignInGate>
        <AppRoutes />
      </SignInGate>
    </BrowserRouter>
  );
}

/** Every route of the app (inside whichever router: the browser's, or a test's). */
export function AppRoutes() {
  return (
      <Routes>
        <Route element={<AppShell />}>
          {NAV.map((n) =>
            n.id === "home" ? (
              <Route key={n.id} path={n.path} element={<HomeRoute />} />
            ) : n.id === "vision" ? (
              <Route key={n.id} path={n.path} element={<DreamsRoute />} />
            ) : n.id === "journal" ? (
              <Route key={n.id} path={n.path} element={<JournalRoute />} />
            ) : n.id === "goals" || n.id === "stickers" || n.id === "repeating" || n.id === "portuguese" || n.path.startsWith("/area/") ? null : (
              <Route key={n.id} path={n.path} element={<h1>{n.label}</h1>} />
            ),
          )}
          <Route path="/today" element={<TodayRedirect />} />
          {/* The Vision board is the Dream board now (goals v2); old links still open it. */}
          <Route path="/vision" element={<Navigate to="/dreams" replace />} />
          {/* Home with the quick add open: the address of her home-screen "Add" bookmark (AppShell opens it). */}
          <Route path="/add" element={<HomeRoute />} />
          <Route path="/journal/:tab" element={<JournalRoute />} />
          <Route path="/goals" element={<GoalsRoute />} />
          <Route path="/goals/:id" element={<GoalDetailRoute />} />
          <Route path="/area/:areaId" element={<AreaRoute />} />
          <Route path="/inbox" element={<InboxRoute />} />
          <Route path="/inbox/sort" element={<SortRoute />} />
          <Route path="/bin" element={<BinRoute />} />
          <Route path="/backup" element={<BackupRoute />} />
          <Route path="/sync" element={<SyncPage />} />
          <Route path="/stickers" element={<StickersPage />} />
          {/* Esme's Rio lived at /farm until 2026-12-03 (shelved); old links open the stickers. */}
          <Route path="/farm" element={<Navigate to="/stickers" replace />} />
          <Route path="/reminders" element={<RemindersPage />} />
          <Route path="/repeating" element={<RepeatingRoute />} />
          <Route path="/what-i-did" element={<WhatIDidPage />} />
          <Route path="/portuguese" element={<Suspense fallback={null}><PortuguesePage /></Suspense>} />
        </Route>
      </Routes>
  );
}
