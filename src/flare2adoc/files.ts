/**
 * Walking a Flare content folder: topics and media files.
 */
import { readdirSync, statSync, type Stats } from 'fs';
import { join } from 'path';
import { isTopicFile } from './preprocess';
import { nfc } from './util';

/** Directory entries; unreadable folders (permissions, broken links) count as empty. */
function entries(dir: string): [string, string, Stats][] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const out: [string, string, Stats][] = [];
  for (const name of names) {
    if (name.startsWith('.')) continue;
    const p = join(dir, name);
    try {
      out.push([name, p, statSync(p)]);
    } catch {
      /* vanished or unreadable */
    }
  }
  return out;
}

/** Topic files (.htm/.html) below `dir`, sorted; top-level folders in `skip` are left out. */
export function walkTopics(dir: string, skip: Set<string>, root: string, out: string[] = []): string[] {
  for (const [name, p, st] of entries(dir)) {
    if (st.isDirectory()) {
      if (dir === root && skip.has(name)) continue;
      walkTopics(p, skip, root, out);
    } else if (isTopicFile(p)) out.push(nfc(p));
  }
  return out.sort((a, b) => a.localeCompare(b));
}

export const MEDIA_RX = /\.(png|jpe?g|gif|svgz?|webp|bmp|tiff?|ico|mp4|webm|ogg|ogv|mov|m4v|mp3|wav)$/i;

/** All image/media files below `dir`; top-level folders in `skip` other than Resources are left out. */
export function walkMedia(dir: string, skip: Set<string>, root: string, out: string[] = []): string[] {
  for (const [name, p, st] of entries(dir)) {
    if (st.isDirectory()) {
      if (dir === root && skip.has(name) && name !== 'Resources') continue;
      walkMedia(p, skip, root, out);
    } else if (MEDIA_RX.test(name)) out.push(p);
  }
  return out;
}

