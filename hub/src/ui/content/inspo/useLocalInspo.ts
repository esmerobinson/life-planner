import { useCallback, useEffect, useRef, useState } from "react";
import { listMarks, listPictures, type LocalPicture } from "./localInspo";

/** Pictures changed here: every open view reads them again. */
const listeners = new Set<() => void>();
export const inspoChanged = () => listeners.forEach((f) => f());

/**
 * Her own inspo pictures and the hearts on Mac pins (this device only), with a picture URL for each
 * (made once per picture, let go when the view closes).
 */
export function useLocalInspo(): {
  pictures: LocalPicture[];
  marks: Map<string, boolean>;
  loaded: boolean;
  failed: boolean;
  urlOf: (p: LocalPicture) => string;
} {
  const [state, setState] = useState<{ pictures: LocalPicture[]; marks: Map<string, boolean>; loaded: boolean; failed: boolean }>({
    pictures: [], marks: new Map(), loaded: false, failed: false,
  });
  const urls = useRef(new Map<string, string>());

  const read = useCallback(() => {
    Promise.all([listPictures(), listMarks()]).then(
      ([pictures, marks]) => {
        // A picture gone: its URL let go.
        const ids = new Set(pictures.map((p) => p.id));
        for (const [id, url] of urls.current) {
          if (!ids.has(id)) {
            URL.revokeObjectURL?.(url);
            urls.current.delete(id);
          }
        }
        setState({ pictures, marks, loaded: true, failed: false });
      },
      () => setState((s) => ({ ...s, loaded: true, failed: true })),
    );
  }, []);

  useEffect(() => {
    let live = true;
    const on = () => live && read();
    listeners.add(on);
    read();
    const held = urls.current;
    return () => {
      live = false;
      listeners.delete(on);
      for (const url of held.values()) URL.revokeObjectURL?.(url);
      held.clear();
    };
  }, [read]);

  const urlOf = useCallback((p: LocalPicture) => {
    let url = urls.current.get(p.id);
    if (!url) {
      url = typeof URL.createObjectURL === "function" ? URL.createObjectURL(new Blob([p.data], { type: p.type })) : `blob:${p.id}`;
      urls.current.set(p.id, url);
    }
    return url;
  }, []);

  return { ...state, urlOf };
}
