import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { exportUrl } from './api';

const root = join(import.meta.dir, '..', '..');

test('the page calls only operations the Worker has', () => {
  const known = JSON.parse(readFileSync(join(root, '../worker/src/ops.json'), 'utf8')).map((op: { name: string }) => op.name);
  const used = [...readFileSync(join(root, 'src/lib/api.ts'), 'utf8').matchAll(/\bop<.+>\('(\w+)'/g)].map((m) => m[1]!);
  expect(used.length).toBeGreaterThan(10);
  expect(used.filter((name) => !known.includes(name))).toEqual([]);
});

test('an export link carries its dates, format and project', () => {
  expect(exportUrl('csv', '2026-11-01', '2026-11-30', 'acme')).toBe('api/export?format=csv&from=2026-11-01&to=2026-11-30&project=acme');
});

// The Worker's Content-Security-Policy would block one.
test('index.html has no inline script', () => {
  const html = readFileSync(join(root, 'index.html'), 'utf8');
  expect(html.match(/<script(?![^>]*\bsrc=)[^>]*>/g)).toBeNull();
});
