import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';

const src = path.resolve('src');
const files = readdirSync(src, { recursive: true, encoding: 'utf8' })
  .filter((f) => f.endsWith('.ts'))
  .map((f) => path.join(src, f));

/** The files a file loads at run time. `import type` is gone by then and cannot make a cycle. */
const importsOf = new Map(
  files.map((file) => [
    file,
    [...readFileSync(file, 'utf8').matchAll(/^(?:import|export)(?! type)[^;]*?from '(\.[^']+)'/gm)]
      .filter(([, target]) => target!.endsWith('.ts'))
      .map(([, target]) => path.resolve(path.dirname(file), target!)),
  ]),
);

function findCycle(): string[] | null {
  const done = new Set<string>();
  const visit = (file: string, trail: string[]): string[] | null => {
    if (trail.includes(file)) return [...trail.slice(trail.indexOf(file)), file];
    if (done.has(file)) return null;
    for (const next of importsOf.get(file) ?? []) {
      const cycle = visit(next, [...trail, file]);
      if (cycle) return cycle;
    }
    done.add(file);
    return null;
  };
  for (const file of files) {
    const cycle = visit(file, []);
    if (cycle) return cycle.map((f) => path.relative(src, f));
  }
  return null;
}

it('no file imports itself through others', () => {
  const edges = [...importsOf.values()].flat();
  expect(edges.length).toBeGreaterThan(300); // the pattern above still finds the imports
  expect(edges.filter((f) => !importsOf.has(f))).toEqual([]);
  expect(findCycle()).toBeNull();
});
