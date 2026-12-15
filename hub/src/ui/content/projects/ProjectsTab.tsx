import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { changeShots, createCard, updateCard } from "../../../data/repo";
import { CONTENT_LIMITS, seriesOptions, sortCards, type ContentCard, type Shot } from "../../../domain/content";
import {
  addBankShot, addShot, moveShot, readShotBank, removeShot, shotListText, shotProgress, updateShot, type BankShot,
} from "../../../domain/contentShots";
import { nextToFilm } from "../../../domain/contentToday";
import { shortDate } from "../../../domain/display";
import type { ISODate } from "../../../domain/types";
import { useSaveError } from "../../messages";
import { usePanel } from "../../panelContext";
import { CONTENT_WORDS as W } from "../contentWords";
import { useReelLab } from "../useReelLab";
import { cardReelCode, cardTitleShown } from "../../../domain/contentWorkflow";
import { ReelThumb, WatchButton } from "../reelLab/ReelPlayer";
import { reelTitle } from "../reelLab/reels";
import { useReels } from "../reelLab/reelsContext";
import { AutoField } from "../workflow/AutoField";
import { RenameTitle } from "../workflow/RenameTitle";

/** The URL parameter naming the open episode (`?tab=projects&ep=<card id>`, from Today). */
export const EP_PARAM = "ep";

type Field = "shot" | "framing" | "light" | "action" | "len";
const FIELDS: Field[] = ["shot", "framing", "light", "action", "len"];
/** How long after the last key a shot's words save by themselves. */
const SAVE_AFTER_MS = 700;

/** One words field of a shot: typed freely, saved shortly after typing stops, on leaving, and on closing. */
function ShotField({ value, label, max, save, wide }: { value: string; label: string; max: number; save: (v: string) => void; wide?: boolean }) {
  const [draft, setDraft] = useState(value);
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef({ draft, save });
  latest.current = { draft, save };
  // The saved words changed beside it (another device, a reorder): follow them unless she is typing.
  useEffect(() => {
    if (!dirty.current) setDraft(value);
  }, [value]);
  const flush = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (!dirty.current) return;
    dirty.current = false;
    latest.current.save(latest.current.draft);
  };
  // Never lose what she typed: whatever is waiting saves when the list closes.
  useEffect(() => flush, []);
  return (
    <input
      type="text"
      className={wide ? "cs-shotfield is-wide" : "cs-shotfield"}
      aria-label={label}
      maxLength={max}
      value={draft}
      onChange={(e) => {
        setDraft(e.target.value);
        dirty.current = true;
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(flush, SAVE_AFTER_MS);
      }}
      onBlur={flush}
    />
  );
}

function ShotRow({
  shot, n, last, change,
}: { shot: Shot; n: number; last: boolean; change: (f: (s: Shot[]) => Shot[]) => void }) {
  const [sure, setSure] = useState(false);
  return (
    <li className={shot.done ? "cs-shot is-done" : "cs-shot"}>
      <label className="cs-shotdone">
        <input
          type="checkbox"
          className="tick"
          aria-label={W.filmedLabel(n)}
          checked={!!shot.done}
          onChange={(e) => {
            // Read now: the controlled box is set back before the save runs.
            const done = e.target.checked;
            change((s) => updateShot(s, shot.id, { done }));
          }}
        />
        <span className="cs-shotn" aria-hidden="true">
          {n}
        </span>
      </label>
      <div className="cs-shotfields">
        {FIELDS.map((f) => (
          <label key={f} className={`cs-shotcell cs-shotcell-${f}`}>
            <span className="cs-label">{W.shotCols[f]}</span>
            <ShotField
              value={shot[f] ?? ""}
              label={W.shotFieldLabel(W.shotCols[f], n)}
              max={f === "len" ? CONTENT_LIMITS.shotLen : CONTENT_LIMITS.shotText}
              wide={f === "shot"}
              save={(v) => change((s) => updateShot(s, shot.id, { [f]: v }))}
            />
          </label>
        ))}
        {shot.ref && (
          <WatchButton code={shot.ref} title={shot.ref} label={W.refLink} className="cs-linkbtn cs-reellink" />
        )}
      </div>
      <div className="cs-shotbtns">
        <button type="button" className="cs-iconbtn" aria-label={W.moveUp(n)} disabled={n === 1} onClick={() => change((s) => moveShot(s, shot.id, -1))}>
          ↑
        </button>
        <button type="button" className="cs-iconbtn" aria-label={W.moveDown(n)} disabled={last} onClick={() => change((s) => moveShot(s, shot.id, 1))}>
          ↓
        </button>
        <button
          type="button"
          className={sure ? "cs-iconbtn is-sure" : "cs-iconbtn"}
          aria-label={sure ? `${W.sureRemove} ${W.removeShot(n)}` : W.removeShot(n)}
          onClick={() => (sure ? change((s) => removeShot(s, shot.id)) : setSure(true))}
          onBlur={() => setSure(false)}
        >
          {sure ? W.sureRemove : "✕"}
        </button>
      </div>
    </li>
  );
}

/** The episode's reference reel, beside its shot list: thumbnail, its premise, Watch. */
function Reference({ card }: { card: ContentCard }) {
  const reels = useReels();
  const code = cardReelCode(card);
  if (!code) return null;
  const reel = reels?.byCode.get(code);
  const name = reel ? reelTitle(reel) : code;
  return (
    <div className="cs-ref" aria-label={W.reference}>
      <ReelThumb reel={reel} code={code} pictures={!!reels?.pictures} />
      <div className="cs-refbody">
        <span className="cs-label">{W.reference}</span>
        <span className="cs-reftitle">{name}</span>
        {reel?.account && <span className="cs-quiet">{reel.account}</span>}
        <WatchButton code={code} url={reel?.url ?? card.link} title={name} />
      </div>
    </div>
  );
}

function Episode({
  card, today, change, message, onChanged,
}: { card: ContentCard; today: ISODate; change: (f: (s: Shot[]) => Shot[]) => void; message: string; onChanged: () => Promise<void> }) {
  const panel = usePanel();
  const reels = useReels();
  const { attempt, saveError } = useSaveError();
  const [copied, setCopied] = useState("");
  const shots = card.shots ?? [];
  const p = shotProgress(shots);
  const meta = [card.format, card.sound, card.postDate && W.postsOn(shortDate(card.postDate, today))].filter(Boolean).join(" · ");
  async function copy() {
    try {
      await navigator.clipboard.writeText(shotListText(card));
      setCopied(W.copied);
    } catch {
      setCopied(W.copyFailed);
    }
  }
  return (
    <div className="cs-epmain">
      <RenameTitle card={card} shown={reels ? cardTitleShown(card, reels.byCode) : card.title} today={today} onChanged={onChanged} as="heading" className="cs-eptitle" />
      {meta && <p className="cs-quiet">{meta}</p>}
      <Reference card={card} />
      <label className="cs-field cs-mine">
        <span className="cs-label">{W.myVersion}</span>
        <AutoField
          multiline
          rows={3}
          value={card.mine ?? ""}
          label={W.myVersion}
          placeholder={W.myVersionPlaceholder}
          max={CONTENT_LIMITS.mine}
          save={async (v) => {
            if (await attempt(() => updateCard(card.id, { mine: v }, today))) await onChanged();
          }}
        />
      </label>
      {saveError && <p className="form-message">{saveError}</p>}
      {card.hook && (
        <p className="cs-hook">
          <b>{W.hookLabel}</b> {card.hook}
        </p>
      )}
      <h3 className="cs-h3">{W.shotList}</h3>
      {shots.length > 0 && (
        <ol className="cs-shots" aria-label={W.shotList}>
          {shots.map((s, i) => (
            <ShotRow key={s.id} shot={s} n={i + 1} last={i === shots.length - 1} change={change} />
          ))}
        </ol>
      )}
      <div className="cs-btnrow">
        <button type="button" className="cs-btn" disabled={shots.length >= CONTENT_LIMITS.shots} onClick={() => change((s) => addShot(s))}>
          {W.addShot}
        </button>
        <button type="button" className="cs-btn" onClick={() => void copy()}>
          {W.copyShotList}
        </button>
        {panel && (
          <button type="button" className="cs-btn" onClick={() => panel.open(card.id)}>
            {W.editCard}
          </button>
        )}
        <span className="cs-quiet">{W.shotsFilmed(p.done, p.all)}</span>
      </div>
      {shots.length >= CONTENT_LIMITS.shots && <p className="cs-quiet">{W.maxShots}</p>}
      {(copied || message) && (
        <p className="form-message" role="status">
          {message || copied}
        </p>
      )}
      {card.notes && (
        <details className="cs-details">
          <summary>{W.notesFromPlan}</summary>
          <p className="cs-pre">{card.notes}</p>
        </details>
      )}
      {card.why && (
        <details className="cs-details">
          <summary>{W.whyWorks}</summary>
          <p className="cs-pre">{card.why}</p>
        </details>
      )}
      {card.structure && (
        <details className="cs-details">
          <summary>{W.structure}</summary>
          <p className="cs-pre">{card.structure}</p>
        </details>
      )}
    </div>
  );
}

function Bank({ raw, onAdd }: { raw: unknown; onAdd: (s: BankShot) => void }) {
  const bank = useMemo(() => readShotBank(raw), [raw]);
  const [stage, setStage] = useState("all");
  return (
    <aside className="cs-bank" aria-labelledby="cs-bank-h">
      <h3 id="cs-bank-h" className="cs-h3">
        {W.shotBank}
      </h3>
      {bank.stages.length === 0 ? (
        <p className="cs-quiet">{W.noShotBank}</p>
      ) : (
        <>
          {bank.lead && <p className="cs-quiet">{bank.lead}</p>}
          <label className="cs-field">
            <span className="cs-label">{W.buildStage}</span>
            <select value={stage} onChange={(e) => setStage(e.target.value)}>
              <option value="all">{W.allStages}</option>
              {bank.stages.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.shots.length})
                </option>
              ))}
            </select>
          </label>
          <ul className="cs-bklist">
            {bank.stages
              .filter((s) => stage === "all" || s.id === stage)
              .flatMap((s) =>
                s.shots.map((sh, i) => (
                  <li key={`${s.id}-${i}`} className="cs-bk">
                    <b>{sh.name}</b>
                    <span className="cs-quiet">{s.name}</span>
                    {sh.how && <span>{sh.how}</span>}
                    {sh.light && <span className="cs-quiet">{W.lightLine(sh.light)}</span>}
                    {sh.why && <span className="cs-quiet">{W.whyLine(sh.why)}</span>}
                    <span className="cs-btnrow">
                      {sh.refs.slice(0, 3).map((r) => (
                        <WatchButton
                          key={r.code}
                          code={r.code}
                          title={r.account ? `@${r.account.replace(/^@/, "")}` : r.code}
                          label={`▶ ${r.account ? `@${r.account.replace(/^@/, "")}` : r.code}${r.t ? ` ${r.t}` : ""}`}
                          className="cs-linkbtn cs-reellink"
                        />
                      ))}
                      <button type="button" className="cs-btn cs-small" aria-label={W.addToEpisode(sh.name)} onClick={() => onAdd(sh)}>
                        {W.addBankShot}
                      </button>
                    </span>
                  </li>
                )),
              )}
          </ul>
        </>
      )}
    </aside>
  );
}

/** "Add a planned reel": a card made from a reel, not in this project yet, becomes one of its episodes. */
function AddPlanned({ cards, onAdd }: { cards: ContentCard[]; onAdd: (c: ContentCard) => Promise<void> }) {
  const reels = useReels();
  if (!cards.length) return null;
  return (
    <label className="cs-field cs-addplanned">
      <span className="cs-label">{W.addPlanned}</span>
      <select
        value=""
        onChange={(e) => {
          const c = cards.find((x) => x.id === e.target.value);
          if (c) void onAdd(c);
        }}
      >
        <option value="">{W.addToProject}…</option>
        {cards.map((c) => (
          <option key={c.id} value={c.id}>
            {reels ? cardTitleShown(c, reels.byCode) : c.title}
            {c.series ? ` (${c.series})` : ""}
          </option>
        ))}
      </select>
    </label>
  );
}

/** An inline name box (+ New project, + Add episode): Enter adds, Escape closes. */
function NameBox({ label, placeholder, onDone }: { label: string; placeholder: string; onDone: (name: string | null) => Promise<void> | void }) {
  const [name, setName] = useState("");
  return (
    <form
      className="cs-namebox"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        if (name.trim()) void onDone(name.trim());
      }}
    >
      <input
        type="text"
        aria-label={label}
        placeholder={placeholder}
        maxLength={CONTENT_LIMITS.short}
        // eslint-disable-next-line jsx-a11y/no-autofocus
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && void onDone(null)}
      />
      <button type="submit" className="cs-btn cs-pri" disabled={!name.trim()}>
        {label}
      </button>
    </form>
  );
}

/**
 * Content › Make › Projects (10 Dec 2026, from the claude.ai board): a project is a series, its
 * episodes are the cards in it. Each episode has its own shot list (add, edit, reorder, delete with a
 * second tap, tick as filmed, copy), saved on the card and synced. Beside it, the shot bank from the
 * Reel Lab import: + Add puts a bank shot on the open episode.
 */
export function ProjectsTab({ cards, today, onChanged }: { cards: ContentCard[]; today: ISODate; onChanged: () => Promise<void> }) {
  const { lab } = useReelLab();
  const reels = useReels();
  const [params, setParams] = useSearchParams();
  const { attempt, saveError } = useSaveError();
  const live = useMemo(() => sortCards(cards.filter((c) => c.status === "on")), [cards]);
  const names = useMemo(() => seriesOptions(live, lab?.series ?? []).filter((n) => live.some((c) => c.series === n)), [live, lab?.series]);
  const fromUrl = live.find((c) => c.id === params.get(EP_PARAM));
  const [project, setProject] = useState<string | undefined>(fromUrl?.series);
  const [adding, setAdding] = useState<"project" | "episode" | null>(null);
  const [message, setMessage] = useState("");
  // With no episode asked for, open on the next one to film (Today's own pick, nextToFilm), and in a
  // chosen project on its next one; the first in the list only when nothing there is next.
  const next = nextToFilm(live, today);
  const nextProject = next?.series && names.includes(next.series) ? next.series : undefined;
  const shownProject = project && names.includes(project) ? project : fromUrl?.series ?? nextProject ?? names[0];
  const episodes = live.filter((c) => c.series === shownProject);
  const ep = (fromUrl && fromUrl.series === shownProject ? fromUrl : undefined) ?? nextToFilm(episodes, today) ?? episodes[0];

  function openEpisode(id: string) {
    const next = new URLSearchParams(params);
    next.set(EP_PARAM, id);
    setParams(next, { replace: true });
  }

  function change(f: (s: Shot[]) => Shot[]) {
    if (!ep) return;
    void attempt(() => changeShots(ep.id, f, today)).then(async (ok) => {
      if (ok) await onChanged();
    });
  }

  async function newEpisode(series: string, title: string) {
    let made: ContentCard | undefined;
    if (await attempt(async () => (made = await createCard({ title, series }, today)))) {
      await onChanged();
      setProject(series);
      if (made) openEpisode(made.id);
    }
  }

  return (
    <div className="cs-projects">
      <div className="cs-tools">
        {names.length > 0 && (
          <label className="cs-field cs-inline">
            <span className="cs-label">{W.project}</span>
            <select
              value={shownProject}
              onChange={(e) => {
                setProject(e.target.value);
                const next = new URLSearchParams(params);
                next.delete(EP_PARAM);
                setParams(next, { replace: true });
              }}
            >
              {names.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        )}
        {adding === "project" ? (
          <NameBox
            label={W.newProjectName}
            placeholder={W.newProjectPlaceholder}
            onDone={async (n) => {
              setAdding(null);
              if (n) await newEpisode(n, `${n} · 01`);
            }}
          />
        ) : (
          <button type="button" className="cs-btn" onClick={() => setAdding("project")}>
            {W.newProject}
          </button>
        )}
      </div>
      {saveError && <p className="form-message">{saveError}</p>}
      {!shownProject ? (
        <p className="cs-quiet">{W.noProjects}</p>
      ) : (
        <div className="cs-proj">
          <nav className="cs-eplist" aria-label={W.episodes}>
            {episodes.map((c) => (
              <button key={c.id} type="button" aria-current={c.id === ep?.id ? "true" : undefined} onClick={() => openEpisode(c.id)}>
                {reels ? cardTitleShown(c, reels.byCode) : c.title}
                <span className="cs-quiet">{W.episodeLine(W.stages[c.stage], c.postDate && shortDate(c.postDate, today), c.shots?.length ?? 0)}</span>
              </button>
            ))}
            {adding === "episode" ? (
              <NameBox
                label={W.newEpisodeTitle}
                placeholder={`${shownProject} · ${String(episodes.length + 1).padStart(2, "0")}`}
                onDone={async (t) => {
                  setAdding(null);
                  if (t) await newEpisode(shownProject, t);
                }}
              />
            ) : (
              <button type="button" className="cs-epadd" onClick={() => setAdding("episode")}>
                {W.addEpisode}
              </button>
            )}
            <AddPlanned
              cards={live.filter((c) => c.series !== shownProject && c.stage !== "posted" && cardReelCode(c))}
              onAdd={async (c) => {
                if (await attempt(() => updateCard(c.id, { series: shownProject }, today))) {
                  await onChanged();
                  openEpisode(c.id);
                }
              }}
            />
          </nav>
          {ep ? (
            <Episode key={ep.id} card={ep} today={today} change={change} message={message} onChanged={onChanged} />
          ) : (
            <p className="cs-quiet">{W.pickEpisode}</p>
          )}
          <Bank
            raw={lab?.shotbank}
            onAdd={(sh) => {
              if (!ep) return setMessage(W.pickEpisodeFirst);
              change((s) => addBankShot(s, sh));
              setMessage(W.added(ep.title));
            }}
          />
        </div>
      )}
    </div>
  );
}
