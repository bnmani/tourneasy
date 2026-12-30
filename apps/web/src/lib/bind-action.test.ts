import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { bindAction } from './bind-action';

const action = (locale: string, id: string | null | undefined, value: number) =>
  `${locale}/${id}/${value}`;

describe('bindAction', () => {
  it('binds the arguments and returns the same function for the same arguments', () => {
    expect(bindAction(action, 'nl', 'a')(3)).toBe('nl/a/3');
    expect(bindAction(action, 'nl', 'a')).toBe(bindAction(action, 'nl', 'a'));
  });

  it('keeps different arguments and actions apart', () => {
    expect(bindAction(action, 'en', 'a')).not.toBe(bindAction(action, 'nl', 'a'));
    expect(bindAction(action, 'nl', null)(1)).toBe('nl/null/1');
    expect(bindAction(action, 'nl', undefined)(1)).toBe('nl/undefined/1');
    expect(bindAction(action, 'nl', 'null')).not.toBe(bindAction(action, 'nl', null));
    const other = (locale: string) => locale;
    expect(bindAction(other, 'nl')()).toBe('nl');
  });

  it('does not keep growing', () => {
    const first = bindAction(action, 'nl', 'first');
    for (let i = 0; i < 500; i++) bindAction(action, 'nl', `id-${i}`);
    expect(bindAction(action, 'nl', 'first')).not.toBe(first);
  });
});

// A plain .bind there freezes the whole server when the form is sent without JavaScript.
it('no component passes a plain .bind to useActionState', () => {
  const src = path.join(__dirname, '..');
  const offenders = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.tsx'))
    .filter((file) =>
      /useActionState\b[^;]*?\.bind\(/.test(readFileSync(path.join(src, file), 'utf8')),
    );
  expect(offenders).toEqual([]);
});
