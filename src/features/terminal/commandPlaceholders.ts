import { tr } from '../../lib/i18n';

const fieldKeys = {
  filename: 'terminal.placeholder.filename',
  program: 'terminal.placeholder.program',
  searchTerm: 'terminal.placeholder.searchTerm',
  excludedTerm: 'terminal.placeholder.excludedTerm',
  pattern1: 'terminal.placeholder.pattern1',
  pattern2: 'terminal.placeholder.pattern2',
  path: 'terminal.placeholder.path',
  source: 'terminal.placeholder.source',
  destination: 'terminal.placeholder.destination',
  host: 'terminal.placeholder.host',
} as const;

/** Localize only the editable fields of a shell example. Quotes and flags are executable syntax. */
export function exampleCommand(template: string) {
  return template.replace(/\{(\w+)\}/g, (match, field: string) =>
    Object.hasOwn(fieldKeys, field) ? tr(fieldKeys[field as keyof typeof fieldKeys]) : match,
  );
}
