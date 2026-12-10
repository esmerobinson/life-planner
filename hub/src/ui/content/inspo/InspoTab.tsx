import { useEffect, useMemo, useRef, useState, type ClipboardEvent as ReactClipboardEvent, type DragEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { seriesOptions, type ContentCard } from "../../../domain/content";
import { CONTENT_WORDS as W } from "../contentWords";
import { chooseReelLabFolder } from "../reelLab/bridge";
import { inspoImageUrl, type InspoPin } from "../style/inspo";
import { readStyle } from "../style/style";
import { useMacInspo } from "../style/useMacInspo";
import { useReelLab } from "../useReelLab";
import {
  addPictures, deletePicture, INSPO_KINDS, INSPO_LIMITS, readTags, setPinMark, updatePicture, type InspoKind, type LocalPicture,
} from "./localInspo";
import { inspoChanged, useLocalInspo } from "./useLocalInspo";

/** The URL parameter for the moodboard view (`?tab=inspo&inspo=mood`). */
export const INSPO_PARAM = "inspo";

/** One picture on the wall or the moodboard: hers (this device) or a Mac pin. */
interface Shown {
  key: string;
  src: string;
  what: string;
  mood: boolean;
  meta: string;
  note?: string;
  local?: LocalPicture;
  pin?: InspoPin;
  /** A Mac pin's place (1 first), for its words. */
  n?: number;
}

function Editor({ pic, src, projects, onClose }: { pic: LocalPicture; src: string; projects: string[]; onClose: () => void }) {
  const [note, setNote] = useState(pic.note);
  const [tags, setTags] = useState(pic.tags.join(", "));
  const [project, setProject] = useState(pic.project);
  const [mood, setMood] = useState(pic.mood);
  const [kind, setKind] = useState<InspoKind>(pic.kind);
  const [source, setSource] = useState(pic.source);
  const [sure, setSure] = useState(false);
  const [error, setError] = useState("");
  const first = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    first.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  async function save() {
    try {
      await updatePicture(pic.id, { note, tags: readTags(tags), project, mood, kind, source });
      inspoChanged();
      onClose();
    } catch {
      setError(W.importFailed);
    }
  }
  async function remove() {
    if (!sure) return setSure(true);
    await deletePicture(pic.id);
    inspoChanged();
    onClose();
  }
  return (
    <div className="cs-dialog-back" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="cs-dialog cs-ined" role="dialog" aria-modal="true" aria-label={W.editPicture}>
        <img src={src} alt={pic.note || W.aPicture} />
        <div className="cs-inf">
          <label className="cs-field">
            <span className="cs-label">{W.note}</span>
            <textarea ref={first} rows={4} maxLength={INSPO_LIMITS.note} placeholder={W.notePlaceholder} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <label className="cs-field">
            <span className="cs-label">{W.tags}</span>
            <input type="text" value={tags} onChange={(e) => setTags(e.target.value)} />
          </label>
          <label className="cs-field">
            <span className="cs-label">{W.project}</span>
            <input type="text" list="cs-inspo-projects" maxLength={INSPO_LIMITS.project} value={project} onChange={(e) => setProject(e.target.value)} />
            <datalist id="cs-inspo-projects">
              {projects.map((p) => (
                <option key={p} value={p} />
              ))}
            </datalist>
          </label>
          <label className="cs-check">
            <input type="checkbox" className="tick" checked={mood} onChange={(e) => setMood(e.target.checked)} /> {W.onMoodboard}
          </label>
          <label className="cs-field">
            <span className="cs-label">{W.kind}</span>
            <select value={kind} onChange={(e) => setKind(e.target.value as InspoKind)}>
              {INSPO_KINDS.map((k) => (
                <option key={k} value={k}>
                  {W.kinds[k]}
                </option>
              ))}
            </select>
          </label>
          <label className="cs-field">
            <span className="cs-label">{W.source}</span>
            <input type="text" inputMode="url" value={source} onChange={(e) => setSource(e.target.value)} />
          </label>
          {error && <p className="form-message">{error}</p>}
          <div className="cs-btnrow">
            <button type="button" className={sure ? "cs-btn is-sure" : "cs-btn"} onClick={() => void remove()}>
              {sure ? W.sureDelete : W.delete}
            </button>
            <span className="cs-grow" />
            <button type="button" className="cs-btn" onClick={onClose}>
              {W.cancel}
            </button>
            <button type="button" className="cs-btn cs-pri" onClick={() => void save()}>
              {W.save}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Content › Study › Visual inspo (10 Dec 2026, from the claude.ai board): a wall of her inspo, her
 * own pictures (pasted, dropped or chosen here; kept on THIS device only, which the screen says)
 * with a note, tags, project, kind and source, plus her Pinterest pins on the Mac (the exporter
 * copies them); ♥ puts any of them on the moodboard, the second view, under her style's name, line
 * and palette.
 */
export function InspoTab({ cards }: { cards: ContentCard[] }) {
  const [params, setParams] = useSearchParams();
  const view = params.get(INSPO_PARAM) === "mood" ? "mood" : "wall";
  const { lab } = useReelLab();
  const style = useMemo(() => readStyle(lab?.style), [lab?.style]);
  const { state: mac, reload } = useMacInspo();
  const { pictures, marks, urlOf, failed } = useLocalInspo();
  const [project, setProject] = useState("");
  const [tag, setTag] = useState("");
  const [query, setQuery] = useState("");
  const [message, setMessage] = useState("");
  const [over, setOver] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const projects = useMemo(() => {
    const all = new Set(seriesOptions(cards.filter((c) => c.status === "on"), lab?.series ?? []));
    for (const p of pictures) if (p.project) all.add(p.project);
    return [...all].sort((a, b) => a.localeCompare(b));
  }, [cards, lab?.series, pictures]);
  const tags = useMemo(() => [...new Set(pictures.flatMap((p) => p.tags))].sort(), [pictures]);

  async function add(files: File[]) {
    if (!files.length) return;
    try {
      const r = await addPictures(files, project);
      setMessage(W.addedPictures(r.added.length, r.refused, r.full));
      inspoChanged();
      if (r.added.length === 1) setEditing(r.added[0].id);
    } catch {
      setMessage(W.importFailed);
    }
  }

  // Paste anywhere on this tab (not into a field): her pictures come in.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest?.("input, textarea, [contenteditable]")) return;
      const files = [...(e.clipboardData?.files ?? [])];
      if (!files.length) return;
      e.preventDefault();
      void add(files);
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project]);

  const q = query.trim().toLowerCase();
  const mine: Shown[] = pictures
    .filter((p) => (!project || p.project === project) && (!tag || p.tags.includes(tag)) && (!q || [p.note, p.project, ...p.tags].join(" ").toLowerCase().includes(q)))
    .map((p) => ({
      key: p.id, src: urlOf(p), what: p.note || W.kinds[p.kind], mood: p.mood, note: p.note,
      meta: [W.kinds[p.kind], p.project, p.tags.join(", ")].filter(Boolean).join(" · "), local: p,
    }));
  // Mac pins have no words of their own: they show when no project, tag or search narrows the wall.
  const pins: Shown[] =
    mac.phase === "ready" && !project && !tag && !q
      ? mac.file.pins.map((p, i) => ({
          key: `pin-${p.id}`, src: inspoImageUrl(p.file), what: W.pinPicture(i + 1, p.board), mood: marks.get(p.id) ?? p.mood, meta: W.macPin(p.board), pin: p, n: i + 1,
        }))
      : [];
  const all = [...mine, ...pins];

  async function heart(s: Shown) {
    if (s.local) await updatePicture(s.local.id, { mood: !s.mood });
    else if (s.pin) await setPinMark(s.pin.id, !s.mood);
    inspoChanged();
  }

  function setView(v: "wall" | "mood") {
    const next = new URLSearchParams(params);
    if (v === "mood") next.set(INSPO_PARAM, "mood");
    else next.delete(INSPO_PARAM);
    setParams(next, { replace: true });
  }

  const editPic = editing ? pictures.find((p) => p.id === editing) : undefined;

  return (
    <div className="cs-inspo">
      <div
        className={over ? "cs-drop is-over" : "cs-drop"}
        tabIndex={0}
        aria-label={W.dropZone}
        onPaste={(e: ReactClipboardEvent) => e.stopPropagation()}
        onDragOver={(e: DragEvent) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e: DragEvent) => {
          e.preventDefault();
          setOver(false);
          void add([...e.dataTransfer.files]);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            fileInput.current?.click();
          }
        }}
      >
        <b className="cs-droptitle">{W.addInspo}</b>
        <span>{W.addInspoHelp}</span>
        <span className="cs-btnrow">
          <button type="button" className="cs-btn" onClick={() => fileInput.current?.click()}>
            {W.chooseFiles}
          </button>
        </span>
        <input
          ref={fileInput}
          type="file"
          accept="image/*"
          multiple
          className="visually-hidden"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = "";
            void add(files);
          }}
        />
        <span className="cs-quiet">{W.addInspoTips}</span>
        <span className="cs-note">{W.thisDeviceOnly}</span>
      </div>
      {message && (
        <p className="form-message" role="status">
          {message}
        </p>
      )}
      {failed && <p className="form-message">{W.importFailed}</p>}
      <div className="cs-viewrow" role="group" aria-label={W.inspoViews}>
        {(["wall", "mood"] as const).map((v) => (
          <button key={v} type="button" className="cs-pill" aria-pressed={view === v} onClick={() => setView(v)}>
            {W.inspoView[v]}
          </button>
        ))}
      </div>
      <div className="cs-tools">
        <label className="cs-field cs-inline">
          <span className="cs-label">{W.project}</span>
          <select value={project} onChange={(e) => setProject(e.target.value)}>
            <option value="">{W.allProjects}</option>
            {projects.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </label>
        <label className="cs-field cs-inline">
          <span className="cs-label">{W.tag}</span>
          <select value={tag} onChange={(e) => setTag(e.target.value)}>
            <option value="">{W.allTags}</option>
            {tags.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <input type="search" className="cs-search" aria-label={W.searchNotes} placeholder={W.searchNotes} value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      {mac.phase !== "ready" && mac.phase !== "loading" && (
        <div className="content-note">
          {mac.phase === "missing" ? (
            <>
              <p>{W.noMoodboard(mac.root)}</p>
              <button type="button" className="cs-btn" onClick={() => void chooseReelLabFolder().then(reload)}>
                {W.chooseFolder}
              </button>
            </>
          ) : (
            <p>{mac.phase === "old-mac" ? W.olderMac : W.openOnMac}</p>
          )}
        </div>
      )}
      {view === "wall" ? (
        all.length ? (
          <ul className="cs-ingrid" aria-label={W.inspoView.wall}>
            {all.map((s) => (
              <li key={s.key} className={s.mood ? "cs-inc is-mood" : "cs-inc"}>
                {s.local ? (
                  <button type="button" className="cs-incopen" aria-label={W.openPicture(s.what)} onClick={() => setEditing(s.local!.id)}>
                    <img src={s.src} alt="" loading="lazy" />
                  </button>
                ) : s.pin?.link ? (
                  <a className="cs-incopen" href={s.pin.link} target="_blank" rel="noreferrer noopener" aria-label={W.openPin(s.n ?? 0, s.pin.board)}>
                    <img src={s.src} alt="" loading="lazy" />
                  </a>
                ) : (
                  <img src={s.src} alt={s.what} loading="lazy" />
                )}
                <button
                  type="button"
                  className="cs-heart"
                  aria-pressed={s.mood}
                  aria-label={s.mood ? W.heartOn(s.what) : W.heartOff(s.what)}
                  onClick={() => void heart(s)}
                >
                  {s.mood ? "♥" : "♡"}
                </button>
                {(s.note || s.meta) && (
                  <div className="cs-incap">
                    {s.note && <span>{s.note.slice(0, 120)}</span>}
                    <span className="cs-quiet">{s.meta}</span>
                  </div>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="cs-quiet cs-empty">{W.noPictures}</p>
        )
      ) : (
        <section className="cs-moodb" aria-label={W.moodboard}>
          <div className="cs-moodhead">
            <span className="cs-moodname">{style?.name ?? W.moodboard}</span>
            {style?.line && <span className="cs-moodline">{style.line}</span>}
          </div>
          {style && style.palette.length > 0 && (
            <div className="cs-palette" aria-hidden="true">
              {style.palette.map((c, i) => (
                <i key={i} style={c.hex ? { background: c.hex } : undefined} title={c.name} />
              ))}
            </div>
          )}
          {all.some((s) => s.mood) ? (
            <ul className="cs-moodgrid" aria-label={W.moodPins}>
              {all
                .filter((s) => s.mood)
                .map((s, i) => (
                  <li key={s.key} className={i % 7 === 0 ? "cs-mg is-big" : "cs-mg"}>
                    {s.local ? (
                      <button type="button" aria-label={W.openPicture(s.what)} onClick={() => setEditing(s.local!.id)}>
                        <img src={s.src} alt="" />
                      </button>
                    ) : (
                      <img src={s.src} alt={s.what} />
                    )}
                  </li>
                ))}
            </ul>
          ) : (
            <p className="cs-empty">{W.moodEmpty}</p>
          )}
          <div className="cs-moodtype" aria-hidden="true">
            <span className="cs-f-black">{style?.name ?? W.typeSample.black}</span>
            <span className="cs-f-caslon">{style?.line ?? W.typeSample.caslon}</span>
            <span className="cs-f-caps">{W.typeSample.caps}</span>
          </div>
        </section>
      )}
      {editPic && <Editor pic={editPic} src={urlOf(editPic)} projects={projects} onClose={() => setEditing(null)} />}
    </div>
  );
}
