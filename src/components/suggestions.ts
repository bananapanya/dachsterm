export type Suggestion = { value: string; hint?: string };

/** The choices containing what was typed. Nothing when the only one left is already typed. */
export function matchSuggestions(
  options: readonly (string | Suggestion)[],
  typed: string,
): Suggestion[] {
  const query = typed.trim().toLowerCase();
  const found = options
    .map((option) => (typeof option === 'string' ? { value: option } : option))
    .filter(
      ({ value, hint }) =>
        value.toLowerCase().includes(query) || hint?.toLowerCase().includes(query),
    );
  return found.length === 1 && found[0].value === typed ? [] : found;
}
