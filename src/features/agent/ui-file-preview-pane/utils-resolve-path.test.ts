import { expect, it } from 'vitest';

import { resolvePathFromFile } from './utils-resolve-path';

it.each([
  ['./arch.png', '/repo/docs/arch.png'],
  ['img/arch.png', '/repo/docs/img/arch.png'],
  ['../assets/logo.png', '/repo/assets/logo.png'],
  ['/tmp/x.png', '/tmp/x.png'],
  ['~/x.png', null],
  ['../../../x.png', null],
])('resolves %s from /repo/docs/readme.md to %s', (path, expected) => {
  expect(resolvePathFromFile({ fromFile: '/repo/docs/readme.md', path })).toBe(
    expected,
  );
});
