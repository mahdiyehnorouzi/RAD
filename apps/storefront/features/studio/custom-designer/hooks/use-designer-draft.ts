import { useCallback, useEffect, useRef, useState } from "react";
import {
  DESIGNER_STEPS,
  FORM_OPTIONS,
  LEGACY_FORM_IDS,
  TIMELINE_OPTIONS,
  USE_OPTIONS,
} from "../const";
import {
  legacyExactDimensions,
  migrateBudgetId,
  migrateSizeId,
  splitLegacyColorTokens,
} from "../const/preference-migrate";
import { FLOW_SCREENS } from "../const/flow-screens";
import type { DesignerDraft } from "../type";

const storageKey = "rad-studio-draft-v1";
const SAVE_DELAY_MS = 400;

const emptyDesignerDraft: DesignerDraft = {
  flowScreen: "choose",
  step: "idea",
  reached: "idea",
  prompt: "",
  uploads: [],
  sketch: "",
  hasVoice: false,
  form: "",
  uses: [],
  size: "",
  length: "",
  width: "",
  height: "",
  customDimensions: "",
  colors: [],
  colorNote: "",
  finish: "",
  pattern: "",
  freedom: 50,
  budget: "",
  timeline: "",
  needBy: "",
};

function hasContent(draft: DesignerDraft) {
  return Boolean(
    draft.prompt.trim() ||
    draft.uploads.length ||
    draft.sketch ||
    draft.hasVoice ||
    draft.form ||
    draft.uses.length ||
    draft.size ||
    draft.length.trim() ||
    draft.width.trim() ||
    draft.height.trim() ||
    draft.customDimensions.trim() ||
    draft.colors.length ||
    draft.colorNote.trim() ||
    draft.finish ||
    draft.pattern ||
    draft.budget ||
    draft.timeline,
  );
}

/** Drafts saved before the single-category studio kept `forms[]` and a five-stop `sizeIndex`. */
function legacyForm(value: unknown) {
  for (const id of strings(value)) {
    const mapped = LEGACY_FORM_IDS[id] ?? id;
    if (FORM_OPTIONS.some((option) => option.id === mapped)) return mapped;
  }
  return "";
}

function strings(value: unknown) {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function known(value: unknown, options: Array<{ id: string }>) {
  return options.some((option) => option.id === value) ? String(value) : "";
}

function readDraft(): DesignerDraft | null {
  try {
    const parsed = JSON.parse(
      window.localStorage.getItem(storageKey) ?? "null",
    ) as
      | (Partial<DesignerDraft> & { forms?: unknown; sizeIndex?: unknown })
      | null;
    if (!parsed || typeof parsed !== "object") return null;
    const step = DESIGNER_STEPS.includes(parsed.step as never)
      ? parsed.step!
      : "idea";
    const reached = DESIGNER_STEPS.includes(parsed.reached as never)
      ? parsed.reached!
      : step;
    const length = String(parsed.length ?? "");
    const width = String(parsed.width ?? "");
    const height = String(parsed.height ?? "");
    const split = splitLegacyColorTokens(
      strings(parsed.colors),
      typeof parsed.finish === "string" ? parsed.finish : "",
      typeof parsed.pattern === "string" ? parsed.pattern : "",
    );
    const draft: DesignerDraft = {
      flowScreen: FLOW_SCREENS.includes(parsed.flowScreen as never)
        ? parsed.flowScreen
        : "choose",
      step,
      reached,
      prompt: String(parsed.prompt ?? ""),
      uploads: strings(parsed.uploads),
      sketch: String(parsed.sketch ?? ""),
      hasVoice: Boolean(parsed.voice),
      voice: typeof parsed.voice === "string" ? parsed.voice : "",
      form: known(parsed.form, FORM_OPTIONS) || legacyForm(parsed.forms),
      uses: strings(parsed.uses).filter((id) =>
        USE_OPTIONS.some((option) => option.id === id),
      ),
      size: migrateSizeId(parsed.size, parsed.sizeIndex, length, width, height),
      length,
      width,
      height,
      customDimensions: legacyExactDimensions(
        parsed.customDimensions,
        length,
        width,
        height,
      ),
      colors: split.colors,
      colorNote: String(parsed.colorNote ?? ""),
      finish: split.finish,
      pattern: split.pattern,
      freedom: typeof parsed.freedom === "number" ? parsed.freedom : 70,
      budget: migrateBudgetId(parsed.budget),
      timeline: known(parsed.timeline, TIMELINE_OPTIONS),
      needBy: String(parsed.needBy ?? ""),
    };
    return hasContent(draft) ? draft : null;
  } catch {
    return null;
  }
}

function removeDraft() {
  try {
    window.localStorage.removeItem(storageKey);
  } catch {
    /* storage unavailable */
  }
}

function writeDraft(draft: DesignerDraft) {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(draft));
    return true;
  } catch {
    // Never silently delete user attachments to fit the quota. The caller
    // surfaces a warning so the user can remove an attachment deliberately.
    return false;
  }
}

/**
 * Autosaves the studio on this device so a sign-in redirect, lost connection
 * or failed submit never throws the visitor's idea away.
 */
export function useDesignerDraft(
  draft: DesignerDraft,
  restore: (draft: DesignerDraft) => void,
) {
  const [restored, setRestored] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [storageWarning, setStorageWarning] = useState(false);
  const hydratedRef = useRef(false);

  useEffect(() => {
    const saved = readDraft();
    if (saved) {
      restore(saved);
      setRestored(true);
    }
    hydratedRef.current = true;
    setHydrated(true);
  }, [restore]);

  useEffect(() => {
    if (!hydratedRef.current) return undefined;
    const timer = window.setTimeout(() => {
      if (hasContent(draft)) setStorageWarning(!writeDraft(draft));
      else {
        removeDraft();
        setStorageWarning(false);
      }
    }, SAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [draft]);

  /** After a successful submit: forget the draft and stop saving. */
  const clear = useCallback(() => {
    hydratedRef.current = false;
    removeDraft();
    setRestored(false);
  }, []);

  /** "Start over": wipe the restored draft and keep autosaving the fresh one. */
  const discard = useCallback(() => {
    removeDraft();
    setRestored(false);
    restore(emptyDesignerDraft);
  }, [restore]);

  /** After a sent idea, begin a new one and resume autosaving. */
  const reset = useCallback(() => {
    restore(emptyDesignerDraft);
    hydratedRef.current = true;
  }, [restore]);

  return { restored, hydrated, storageWarning, clear, discard, reset };
}
