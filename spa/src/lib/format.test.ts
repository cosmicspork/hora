import { describe, expect, test } from 'bun:test';
import { dayLabel } from './time';
import { actionWord, fieldLabel, show, showField, who } from './format';

describe('field names and values', () => {
  test('fieldLabel names entry fields as the screens do', () => {
    expect(fieldLabel('minutes')).toBe('Duration');
    expect(fieldLabel('started_at')).toBe('Start');
    expect(fieldLabel('ended_at')).toBe('End');
    expect(fieldLabel('billable')).toBe('Billable');
    expect(fieldLabel('something_else')).toBe('something_else');
  });

  test('showField writes durations, clock times, days, yes/no and lists', () => {
    expect(showField('minutes', 120)).toBe('2h');
    expect(showField('minutes', 105)).toBe('1h 45m');
    expect(showField('ended_at', '2026-12-15T15:45:00+05:30')).toBe('15:45');
    expect(showField('date', '2026-12-15')).toBe(dayLabel('2026-12-15'));
    expect(showField('billable', true)).toBe('yes');
    expect(showField('billable', false)).toBe('no');
    expect(showField('refs', ['pr:repo#12', 'jira:KEY-1'])).toBe('pr:repo#12, jira:KEY-1');
    expect(showField('minutes', null)).toBe('none');
    expect(showField('description', '')).toBe('none');
    expect(showField('refs', [])).toBe('none');
    expect(showField('description', 'Review')).toBe(show('Review'));
  });

  test('who names the operator as you and strips agent:', () => {
    expect(who('operator')).toBe('you');
    expect(who('agent:claude-code')).toBe('claude-code');
  });

  test('actionWord turns history actions into words', () => {
    expect(actionWord('update')).toBe('Edited');
    expect(actionWord('confirm')).toBe('Confirmed');
    expect(actionWord('create')).toBe('Logged');
  });
});
