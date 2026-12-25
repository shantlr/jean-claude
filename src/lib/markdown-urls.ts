export function sanitizeMarkdownUrl(
  url: string,
  { allowBlob = false }: { allowBlob?: boolean } = {},
): string {
  if (url.startsWith('azure-image-proxy://')) {
    return url;
  }

  if (url.startsWith('azure-devops-mention:')) {
    return url;
  }

  if (url.startsWith('data:image/')) {
    return url;
  }

  if (allowBlob && url.startsWith('blob:')) {
    return url;
  }

  const safeProtocols = ['http:', 'https:', 'mailto:', 'tel:'];

  try {
    const parsed = new URL(url);
    if (safeProtocols.includes(parsed.protocol)) {
      return url;
    }
  } catch {
    if (!url.includes(':')) {
      return url;
    }
  }

  return '';
}

export function decodeAzureProxyParts(
  src: string,
): { providerId: string; imageUrl: string } | null {
  if (!src.startsWith('azure-image-proxy://')) return null;
  try {
    const proxyUrl = new URL(src);
    const encodedUrl = proxyUrl.pathname.slice(1);
    if (!encodedUrl) return null;
    const padded = encodedUrl.padEnd(
      encodedUrl.length + ((4 - (encodedUrl.length % 4)) % 4),
      '=',
    );
    return {
      providerId: proxyUrl.hostname,
      imageUrl: atob(padded.replace(/-/g, '+').replace(/_/g, '/')),
    };
  } catch {
    return null;
  }
}

/**
 * Agents often link local files in markdown, e.g.
 * `[screenshot](/tmp/out.png)`, `[file](src/foo.ts:42)` or
 * `[file](file:///abs/foo.ts#L10-L20)`. Inside Electron those hrefs resolve
 * against the renderer origin and go nowhere, so we detect them and open them
 * through the app instead.
 *
 * Scheme-less links only count as files when their last segment has a file
 * extension, so host-relative web paths (`/Org/Proj/_workitems/edit/42`) and
 * hosts (`127.0.0.1:5199`) are left alone.
 */
export function parseLocalFileLink(
  href: string | undefined,
): { path: string; lineStart?: number; lineEnd?: number } | null {
  if (!href || href.startsWith('#') || href.startsWith('//')) return null;
  if (/^www\./i.test(href)) return null;

  let raw = href;
  const isFileUrl = raw.startsWith('file://');
  if (isFileUrl) {
    try {
      const url = new URL(raw);
      if (url.hostname && url.hostname !== 'localhost') return null;
      // Keep the hash for `#L10` parsing; drop the slash before `C:` on Windows.
      raw = url.pathname.replace(/^\/([a-z]:)/i, '$1') + url.hash;
    } catch {
      return null;
    }
  } else if (
    /^[a-z][a-z\d+.-]*:/i.test(raw) &&
    // `foo.test.ts:42` looks like a scheme but is a bare file + line number
    !/^[\w.-]+\.[a-z][a-z\d]*:\d/i.test(raw)
  ) {
    // Any other scheme (http:, mailto:, azure-devops-mention:, ...)
    return null;
  }

  let lineStart: number | undefined;
  let lineEnd: number | undefined;

  const hashMatch = raw.match(/#L(\d+)(?:-L?(\d+))?$/);
  if (hashMatch) {
    lineStart = Number(hashMatch[1]);
    lineEnd = hashMatch[2] ? Number(hashMatch[2]) : undefined;
    raw = raw.slice(0, hashMatch.index);
  } else {
    raw = raw.replace(/[?#].*$/, '');
    const lineMatch = raw.match(/:(\d+)(?:-(\d+))?(?::\d+)?$/);
    if (lineMatch) {
      lineStart = Number(lineMatch[1]);
      lineEnd = lineMatch[2] ? Number(lineMatch[2]) : undefined;
      raw = raw.slice(0, lineMatch.index);
    }
  }

  let path = raw;
  try {
    path = decodeURIComponent(raw);
  } catch {
    // keep raw
  }

  if (!path || path.endsWith('/')) return null;
  // `file:////host/share` is a Windows network path: even checking that it
  // exists contacts the remote host.
  if (/^[\\/]{2}/.test(path)) return null;

  const fileName = path.split('/').pop() ?? '';
  if (!isFileUrl && !/\.[a-z][a-z\d]*$/i.test(fileName)) return null;

  return { path, lineStart, lineEnd };
}

/** Absolute paths the main process can open without knowing the worktree. */
export function isAbsoluteLocalPath(path: string): boolean {
  return path.startsWith('/') || /^[a-z]:[\\/]/i.test(path);
}
