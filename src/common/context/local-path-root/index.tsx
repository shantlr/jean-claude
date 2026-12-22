import { createContext, useContext } from 'react';

/**
 * Directory that relative local paths in agent-written markdown resolve
 * against (the task worktree). Published once by the message stream so every
 * nested markdown block opens relative image/PDF links, without each entry
 * component having to forward the root.
 */
const LocalPathRootContext = createContext<string | null>(null);

export const LocalPathRootProvider = LocalPathRootContext.Provider;

export function useLocalPathRoot(): string | null {
  return useContext(LocalPathRootContext);
}
