/**
 * Resolves a path written inside `fromFile` the way a markdown host would:
 * relative to that file's folder, with `.` and `..` collapsed.
 */
export function resolvePathFromFile({
  fromFile,
  path,
}: {
  fromFile: string;
  path: string;
}): string | null {
  if (path.startsWith('/') || /^[a-z]:[\\/]/i.test(path)) return path;
  if (path.startsWith('~')) return null;

  const segments = fromFile.split('/').slice(0, -1);
  for (const segment of path.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      // The first segment is the filesystem root.
      if (segments.length <= 1) return null;
      segments.pop();
    } else {
      segments.push(segment);
    }
  }
  return segments.join('/');
}
