import { useMemo } from "react";
import { latestResults, formatK } from "../../../domain/contentResults";
import { dailyTip, nextToFilm, weekSlots } from "../../../domain/contentToday";
import { shotProgress } from "../../../domain/contentShots";
import type { ContentCard } from "../../../domain/content";
import { shortDate } from "../../../domain/display";
import type { ISODate } from "../../../domain/types";
import { usePanel } from "../../panelContext";
import type { ContentTab } from "../contentNav";
import { CONTENT_WORDS as W } from "../contentWords";
import { useLocalInspo } from "../inspo/useLocalInspo";
import { inspoImageUrl } from "../style/inspo";
import { readStyle } from "../style/style";
import { useMacInspo } from "../style/useMacInspo";
import { useReelLab } from "../useReelLab";
import { cardReelCode, cardTitleShown } from "../../../domain/contentWorkflow";
import { WatchButton } from "../reelLab/ReelPlayer";
import { useReels } from "../reelLab/reelsContext";
import { NewSaves } from "../workflow/NewSaves";
import { RenameTitle } from "../workflow/RenameTitle";

type Go = (t: ContentTab, extra?: Record<string, string>) => void;

/** A Today card: a ✶-marked small-caps heading, then its body. */
function TodayCard({ title, className = "", children }: { title: string; className?: string; children: React.ReactNode }) {
  const id = `cs-today-${title.toLowerCase().replace(/[^a-z]+/g, "-")}`;
  return (
    <section className={`cs-card cs-tdcard ${className}`} aria-labelledby={id}>
      <h2 id={id} className="cs-mark">
        {title}
      </h2>
      {children}
    </section>
  );
}

function NextToFilm({ card, today, go, onChanged }: { card: ContentCard | undefined; today: ISODate; go: Go; onChanged: () => Promise<void> }) {
  const panel = usePanel();
  const reels = useReels();
  if (!card) {
    return (
      <TodayCard title={W.nextToFilm} className="cs-tdnext">
        <p className="cs-quiet">{W.nothingPlanned}</p>
        <div className="cs-btnrow">
          <button type="button" className="cs-btn cs-pri" onClick={() => go("board")}>
            {W.openPlanner}
          </button>
        </div>
      </TodayCard>
    );
  }
  const shots = card.shots ?? [];
  const p = shotProgress(shots);
  const meta = [card.postDate && W.postsOn(shortDate(card.postDate, today)), card.series, card.format].filter(Boolean).join(" · ");
  return (
    <TodayCard title={W.nextToFilm} className="cs-tdnext">
      <p className="cs-tdtitle">
        <RenameTitle card={card} shown={reels ? cardTitleShown(card, reels.byCode) : card.title} today={today} onChanged={onChanged} as="text" className="" />
      </p>
      {meta && <p className="cs-quiet">{meta}</p>}
      {card.hook && (
        <p className="cs-hook">
          <b>{W.hookLabel}</b> {card.hook}
        </p>
      )}
      {shots.length ? (
        <>
          <ol className="cs-tdshots">
            {shots.slice(0, 6).map((s) => (
              <li key={s.id} className={s.done ? "is-done" : undefined}>
                {s.shot || "—"}
                {s.light && <span className="cs-quiet"> · {s.light}</span>}
              </li>
            ))}
          </ol>
          <p className="cs-quiet">{W.shotsFilmed(p.done, p.all)}</p>
        </>
      ) : (
        <p className="cs-quiet">{W.noShotList}</p>
      )}
      <div className="cs-btnrow">
        <button type="button" className="cs-btn cs-pri" onClick={() => go("projects", { ep: card.id })}>
          {W.openShotList}
        </button>
        {panel && (
          <button type="button" className="cs-btn" onClick={() => panel.open(card.id)}>
            {W.editCard}
          </button>
        )}
        {cardReelCode(card) && <WatchButton code={cardReelCode(card)!} url={card.link} title={card.title} className="cs-btn" />}
      </div>
    </TodayCard>
  );
}

/**
 * Content › Today (10 Dec 2026, the claude.ai board's home): the date in blackletter with her style
 * line, then Next to film (with its shot progress, opening Projects), this week's Tue/Thu slots,
 * the latest results, her look (name, palette, moodboard pictures: the Mac's mood pins and her own
 * hearted ones on this device) and a tip a day from her playbook.
 */
export function TodayTab({ cards, today, go, onChanged }: { cards: ContentCard[]; today: ISODate; go: Go; onChanged: () => Promise<void> }) {
  const panel = usePanel();
  const { lab } = useReelLab();
  const style = useMemo(() => readStyle(lab?.style), [lab?.style]);
  const { state: mac } = useMacInspo();
  const { pictures, marks, urlOf } = useLocalInspo();
  const next = nextToFilm(cards, today);
  const slots = weekSlots(cards, today);
  const results = latestResults(cards, 3);
  const tip = dailyTip(lab?.playbook, today);
  const date = new Date(`${today}T12:00:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
  const macMood = mac.phase === "ready" ? mac.file.pins.filter((p) => marks.get(p.id) ?? p.mood) : [];
  const mood = [
    ...pictures.filter((p) => p.mood).map((p) => ({ key: p.id, src: urlOf(p) })),
    ...macMood.map((p) => ({ key: p.id, src: inspoImageUrl(p.file) })),
  ].slice(0, 6);

  return (
    <div className="cs-today">
      <div className="cs-tdhead">
        <p className="cs-tddate">{date}</p>
        {style?.line && <p className="cs-tdmotto">{style.line}</p>}
      </div>
      <div className="cs-tdgrid">
        <NewSaves cards={cards} today={today} onChanged={onChanged} />
        <NextToFilm card={next} today={today} go={go} onChanged={onChanged} />
        <TodayCard title={W.thisWeekSlots}>
          {slots.map((s) => (
            <div key={s.date} className="cs-tdslot">
              <span className="cs-tdday">{new Date(`${s.date}T12:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric" })}</span>
              {s.cards.length ? (
                s.cards.map((c) => (
                  <button key={c.id} type="button" className="cs-post" onClick={() => panel?.open(c.id)}>
                    <b>{c.title}</b>
                    <span className="cs-quiet">{W.stages[c.stage]}</span>
                  </button>
                ))
              ) : (
                <button type="button" className="cs-slot" onClick={() => go("schedule")}>
                  {W.emptySlot}
                </button>
              )}
            </div>
          ))}
          <p className="cs-quiet">{W.postingDaysNote}</p>
        </TodayCard>
        <TodayCard title={W.latestResults}>
          {results.length ? (
            <>
              {results.map((r) => (
                <div key={r.card.id} className="cs-tdres">
                  <b>{r.card.title}</b>
                  <span className="cs-quiet">{W.resultLine(formatK(r.views), r.card.sends, r.card.skip)}</span>
                </div>
              ))}
              <div className="cs-btnrow">
                <button type="button" className="cs-btn" onClick={() => go("board", { view: "results" })}>
                  {W.allResults}
                </button>
              </div>
            </>
          ) : (
            <p className="cs-quiet">{W.noResultsYet}</p>
          )}
        </TodayCard>
        <TodayCard title={W.yourLook} className="cs-tdstyle">
          {style?.name && <p className="cs-tdname">{style.name}</p>}
          {style && style.palette.length > 0 && (
            <div className="cs-palette" aria-hidden="true">
              {style.palette.map((c, i) => (
                <i key={i} style={c.hex ? { background: c.hex } : undefined} title={c.name} />
              ))}
            </div>
          )}
          {mood.length > 0 && (
            <div className="cs-tdmood">
              {mood.map((m) => (
                <img key={m.key} src={m.src} alt="" loading="lazy" />
              ))}
            </div>
          )}
          <div className="cs-btnrow">
            <button type="button" className="cs-btn" onClick={() => go("inspo", { inspo: "mood" })}>
              {W.openMoodboard}
            </button>
          </div>
        </TodayCard>
        {tip && (
          <TodayCard title={W.fromPlaybook} className="cs-tdtip">
            <p className="cs-tiptext">{tip}</p>
            <div className="cs-btnrow">
              <button type="button" className="cs-btn" onClick={() => go("advice")}>
                {W.tabs.advice}
              </button>
            </div>
          </TodayCard>
        )}
      </div>
    </div>
  );
}
