import clsx from 'clsx';
import { useHorizontalResize } from '@/hooks/use-horizontal-resize';
import { FeedList } from '@/features/feed/ui-feed-list';
import { useSidebarWidth } from '@/stores/navigation';

export const MAIN_SIDEBAR_HEADER_HEIGHT = 48;

export function MainSidebar() {
  const { width, setWidth, minWidth, maxWidth } = useSidebarWidth();
  const { handleMouseDown, isDragging } = useHorizontalResize({
    initialWidth: width,
    minWidth,
    maxWidth,
    maxWidthFraction: 1,
    onWidthChange: setWidth,
  });

  return (
    <aside
      className={clsx(
        'bg-glass-subtle border-glass-border relative flex h-full shrink-0 flex-col border-r backdrop-blur-xl backdrop-saturate-[130%]',
        isDragging && 'select-none',
      )}
      style={{ width }}
    >
      <FeedList />

      {/* Resize handle */}
      <div
        onMouseDown={handleMouseDown}
        className={clsx(
          'hover:bg-acc/50 absolute top-0 right-0 h-full w-0.5 cursor-col-resize transition-all duration-150 hover:w-1',
          isDragging && 'bg-acc/50 w-1',
        )}
      />
    </aside>
  );
}
