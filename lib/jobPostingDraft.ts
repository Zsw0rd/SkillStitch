export const JOB_POSTING_LIMIT = 16000;
export const JOB_POSTING_DRAFT_KEY = "skillstitch-job-posting-v1";
type Draft = { ownerId: string; text: string; analyzed: boolean };
type BrowserStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function readJobPostingDraft(storage: BrowserStorage, ownerId: string): Draft | null {
  try {
    const stored = storage.getItem(JOB_POSTING_DRAFT_KEY);
    if (!stored) return null;
    const draft = JSON.parse(stored) as Draft | null;
    if (draft?.ownerId === ownerId && typeof draft.text === "string" && draft.text.length <= JOB_POSTING_LIMIT && typeof draft.analyzed === "boolean") {
      return draft;
    }
    storage.removeItem(JOB_POSTING_DRAFT_KEY);
  } catch { /* A tab without storage can still analyze a posting. */ }
  return null;
}

export function storeJobPostingDraft(storage: BrowserStorage, draft: Draft | null) {
  try {
    if (draft) storage.setItem(JOB_POSTING_DRAFT_KEY, JSON.stringify(draft));
    else storage.removeItem(JOB_POSTING_DRAFT_KEY);
    return true;
  } catch { return false; }
}
