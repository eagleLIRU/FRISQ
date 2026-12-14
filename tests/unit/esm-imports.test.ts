import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The Vercel Function runs api/, worker/ and shared/ as native ES modules ("type": "module"). Node cannot resolve a
// relative import without its file extension there, so one missing ".js" makes every /api request fail at load time.
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []));

describe('server modules are loadable as native ES modules', () => {
  it('every relative import in api/, worker/ and shared/ names its .js file', () => {
    const bad: string[] = [];
    for (const f of ['api', 'worker', 'shared'].flatMap(files)) {
      for (const m of readFileSync(f, 'utf8').matchAll(/(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g)) {
        if (!m[1]!.endsWith('.js')) bad.push(`${f}: ${m[1]}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
