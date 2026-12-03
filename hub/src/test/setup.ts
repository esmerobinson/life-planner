import "fake-indexeddb/auto";
import "@testing-library/jest-dom/vitest";
import { afterEach } from "vitest";
import { ADD_DRAFT_KEY } from "../ui/addDraft";

// The full Add form's draft is kept on the device (ui/addDraft.ts): one test's half-typed form
// must not open in the next test's app.
afterEach(() => {
  try {
    globalThis.localStorage?.removeItem(ADD_DRAFT_KEY);
  } catch {
    // no storage in this environment
  }
});
