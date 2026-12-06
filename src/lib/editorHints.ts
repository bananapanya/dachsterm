/** UTF-16 offsets match the positions used by browser text editors. */
export type EditorHints = {
  text: string;
  ranges: { start: number; end: number; detail: string; invalid: boolean }[];
  suggestions: { label: string; detail: string }[];
};
