import { clock, dayLabel, formatMinutes } from './time';

/** A short, readable form of a revision or proposal value. */
export function show(value: unknown): string {
  if (value === null || value === undefined) return '∅';
  if (Array.isArray(value)) return value.length ? value.join(', ') : '∅';
  const text = String(value);
  return text.length > 60 ? `${text.slice(0, 57)}…` : text;
}

/** `agent:claude-code` → `claude-code`; the operator is `you`. */
export function who(actor: string): string {
  return actor === 'operator' ? 'you' : actor.replace(/^agent:/, '');
}

const LABELS: Record<string, string> = {
  project: 'Project', date: 'Date', started_at: 'Start', ended_at: 'End',
  minutes: 'Duration', description: 'Description', billable: 'Billable', refs: 'Refs'
};

/** An entry field's name as the rest of hora writes it; unknown names stay as they are. */
export function fieldLabel(field: string): string {
  return LABELS[field] ?? field;
}

/** A field's value in the form the rest of hora shows it: durations, clock times, days. */
export function showField(field: string, value: unknown): string {
  if (value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length)) return 'none';
  switch (field) {
    case 'minutes': return typeof value === 'number' ? formatMinutes(value) : show(value);
    case 'started_at':
    case 'ended_at': return typeof value === 'string' ? clock(value) : show(value);
    case 'date': return typeof value === 'string' ? dayLabel(value) : show(value);
    case 'billable': return value === true ? 'yes' : value === false ? 'no' : show(value);
    case 'refs': return Array.isArray(value) ? value.join(', ') : show(value);
    default: return show(value);
  }
}

const ACTIONS: Record<string, string> = {
  create: 'Logged', start: 'Started', stop: 'Stopped', update: 'Edited', confirm: 'Confirmed', delete: 'Deleted'
};

/** A history action as a word: `update` → `Edited`. */
export function actionWord(action: string): string {
  return ACTIONS[action] ?? action;
}
