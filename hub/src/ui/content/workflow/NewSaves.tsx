import { useMemo, useState } from "react";
import { cardFrom, clearInbox, planReady, setTriage, updateCard } from "../../../data/repo";
import { CONTENT_LIMITS, isContentDate, seriesOptions, TRIAGE_CHOICES, type ContentCard, type TriageChoice } from "../../../domain/content";
import { newestAdded, newSaves } from "../../../domain/contentWorkflow";
import { shortDate } from "../../../domain/display";
import type { ISODate } from "../../../domain/types";
import { useSaveError } from "../../messages";
import { usePanel } from "../../panelContext";
import { CONTENT_WORDS as W } from "../contentWords";
import { FilmStrip, reelMeta, useTriage } from "../reelLab/Library";
import { WatchButton } from "../reelLab/ReelPlayer";
import { reelTitle, type ShownReel } from "../reelLab/reels";
import { useReels } from "../reelLab/reelsContext";
import { useReelLab } from "../useReelLab";
import { AutoField } from "./AutoField";
import { useInbox } from "./useContentRows";

/**
 * "Plan it", right under New saves for a reel she just chose to make (Esme's morning: "logs them, I
 * make notes on what I will do"): My version, its project and its post day, all saving as she types.
 */
function PlanIt({ card, cards, today, onChanged }: { card: ContentCard; cards: ContentCard[]; today: ISODate; onChanged: () => Promise<void> }) {
  const panel = usePanel();
  const { lab } = useReelLab();
  const { attempt, saveError } = useSaveError();
  const projects = seriesOptions(cards, lab?.series ?? []);
  const listId = `cs-projects-${card.id}`;
  const save = async (patch: Parameters<typeof updateCard>[1]) => {
    if (await attempt(() => updateCard(card.id, patch, today))) await onChanged();
  };
  return (
    <li className="cs-planit">
      <p className="cs-planit-title">
        <b>{W.madeCard(card.title)}</b>
        {card.postDate && <span className="cs-quiet"> · {W.postsOn(shortDate(card.postDate, today))}</span>}
      </p>
      <p className="cs-quiet">{W.planItHelp}</p>
      <label className="cs-field">
        <span className="cs-label">{W.myVersion}</span>
        <AutoField multiline rows={3} value={card.mine ?? ""} label={W.myVersion} placeholder={W.myVersionPlaceholder} max={CONTENT_LIMITS.mine} save={(v) => save({ mine: v })} />
      </label>
      <div className="cs-planit-row">
        <label className="cs-field">
          <span className="cs-label">{W.projectField}</span>
          <AutoField value={card.series ?? ""} label={W.projectField} list={listId} max={CONTENT_LIMITS.short} placeholder={W.noProject} save={(v) => save({ series: v })} />
          <datalist id={listId}>
            {projects.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
        </label>
        <label className="cs-field">
          <span className="cs-label">{W.postDay}</span>
          <input
            type="date"
            aria-label={W.postDay}
            value={card.postDate ?? ""}
            onChange={(e) => void save({ postDate: isContentDate(e.target.value) ? e.target.value : undefined })}
          />
        </label>
      </div>
      <div className="cs-btnrow">
        {panel && (
          <button type="button" className="cs-btn" onClick={() => panel.open(card.id)}>
            {W.editCard}
          </button>
        )}
      </div>
      {saveError && <p className="form-message">{saveError}</p>}
    </li>
  );
}

function SaveRow({ reel, pictures, busy, onChoose }: { reel: ShownReel; pictures: boolean; busy: boolean; onChoose: (c: TriageChoice) => void }) {
  const title = reelTitle(reel);
  const meta = [reel.account, reelMeta(reel)].filter(Boolean).join(" · ");
  return (
    <li className="cs-save">
      {pictures && <FilmStrip reel={reel} className="is-small" />}
      <div className="cs-savebody">
        <p className="cs-savetitle">{title}</p>
        {meta && <p className="cs-reelmeta">{meta}</p>}
        <div className="cs-btnrow" role="group" aria-label={title}>
          {TRIAGE_CHOICES.map((c) => (
            <button
              key={c}
              type="button"
              className={c === "week" ? "cs-btn cs-pri cs-small" : "cs-btn cs-small"}
              aria-label={W.triageLabel(W.triage[c], title)}
              disabled={busy}
              onClick={() => onChoose(c)}
            >
              {W.triage[c]}
            </button>
          ))}
          <WatchButton code={reel.code} url={reel.url} title={title} />
        </div>
      </div>
    </li>
  );
}

/**
 * Today's New saves (Esme, 15 Dec 2026): her Reels making saves first fetched since she last cleared
 * this (or in the last week), not triaged and not planned yet. One tap each: Make this week (a ready
 * card on the next free Tue/Thu), Make someday (a ready card, no day), Just inspo, Skip. A card just
 * made opens "Plan it" right here. Clear all marks the inbox up to the newest save shown.
 */
export function NewSaves({ cards, today, onChanged }: { cards: ContentCard[]; today: ISODate; onChanged: () => Promise<void> }) {
  const reels = useReels();
  const triage = useTriage();
  const inbox = useInbox();
  const { lab } = useReelLab();
  const { attempt, saveError } = useSaveError();
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<string[]>([]);
  const list = useMemo(
    () => (reels ? newSaves(reels.reels, triage, inbox.value?.clearedAt, today).filter((r) => !cardFrom(cards, "pick", r.code)) : []),
    [reels, triage, inbox.value?.clearedAt, today, cards],
  );
  const planned = made.map((id) => cards.find((c) => c.id === id && c.status === "on")).filter((c): c is ContentCard => !!c);
  if (!reels || !inbox.loaded) return null;

  async function choose(reel: ShownReel, choice: TriageChoice) {
    setBusy(true);
    let card: ContentCard | undefined;
    const ok = await attempt(async () => {
      if (choice === "week" || choice === "someday") card = await planReady(reel, { when: choice, shotbank: lab?.shotbank }, today);
      else await setTriage(reel.code, choice, today);
    });
    setBusy(false);
    if (!ok) return;
    if (card) {
      const id = card.id;
      setMade((m) => (m.includes(id) ? m : [id, ...m]));
    }
    await onChanged();
  }
  async function clearAll() {
    const upTo = newestAdded(list);
    if (!upTo) return;
    if (await attempt(() => clearInbox(upTo, today))) await onChanged();
  }

  return (
    <section className="cs-card cs-tdcard cs-newsaves" aria-labelledby="cs-newsaves-h">
      <h2 id="cs-newsaves-h" className="cs-mark">
        {W.newSaves}
        {list.length > 0 && <span className="cs-count"> {list.length}</span>}
      </h2>
      {planned.length > 0 && (
        <ul className="cs-planits" aria-label={W.planIt}>
          {planned.map((c) => (
            <PlanIt key={c.id} card={c} cards={cards} today={today} onChanged={onChanged} />
          ))}
        </ul>
      )}
      {list.length === 0 ? (
        <p className="cs-quiet">{W.noNewSaves}</p>
      ) : (
        <>
          <p className="cs-quiet">{W.newSavesHelp}</p>
          <ul className="cs-saves" aria-label={W.newSaves}>
            {list.slice(0, 30).map((r) => (
              <SaveRow key={r.code} reel={r} pictures={reels.pictures} busy={busy} onChoose={(c) => void choose(r, c)} />
            ))}
          </ul>
          <div className="cs-btnrow">
            <button type="button" className="cs-btn" onClick={() => void clearAll()}>
              {W.clearInbox}
            </button>
            <span className="cs-quiet">{W.clearInboxHelp}</span>
          </div>
        </>
      )}
      {saveError && <p className="form-message">{saveError}</p>}
    </section>
  );
}
