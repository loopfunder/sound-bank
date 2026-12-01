// Local adapter for the same judgement used by the workflow's sound step.
import { join, basename } from 'node:path';
import { runSound } from './sound.mjs';

export async function runTemplateCheck({ text, itemId, path, root, publication = false }) {
  return runSound({
    text, itemId, specs: join(root, 'desk/items'), existing: join(root, 'sounds'), skipName: basename(path), publication,
  });
}
