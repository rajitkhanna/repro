"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from "react";
import { db } from "@/lib/db";

/**
 * Minimal reproduction of our production pagination hook.
 *
 * Uses db.core.subscribeQuery with cursor-based pagination (first/after)
 * to subscribe to multiple pages independently.
 *
 * BUG: When new items are inserted, page 0's live subscription updates and
 * its endCursor shifts. But page 1+ still use stale cursors, so items that
 * get pushed past page 0's boundary fall into a gap between pages.
 *
 * FIX: Downstream page cursors are kept in sync with each preceding page's
 * live endCursor (see the cursor-sync effect below). When page 0's endCursor
 * shifts, pages 1+ re-subscribe with the updated cursor so the displaced
 * item is picked up by the next page instead of disappearing.
 */

const PAGE_SIZE = 5;

type ItemRow = {
  id: string;
  label?: string;
  createdAt?: number;
  owner?: { id: string }[];
};

type PageInfo = {
  endCursor?: unknown | null;
  hasNextPage?: boolean;
};

/**
 * Value-based comparison for opaque pagination cursors. InstantDB cursors
 * are string tokens, so `===` is sufficient; the JSON fallback keeps this
 * correct if a cursor is ever a plain object.
 */
function sameCursor(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

export function usePaginatedItems(
  userId: string | undefined,
  scrollContainerRef: MutableRefObject<HTMLDivElement | null>,
  sentinelRef: MutableRefObject<HTMLDivElement | null>,
) {
  const [loadedCursors, setLoadedCursors] = useState<(unknown | null)[]>([
    null,
  ]);
  const [pageResults, setPageResults] = useState<Map<number, ItemRow[]>>(
    new Map(),
  );
  const [pageInfos, setPageInfos] = useState<Map<number, PageInfo>>(new Map());
  const [isLoadingMore, setIsLoadingMore] = useState(false);

  const sentinelVisibleRef = useRef(false);

  // Reset when user changes
  useEffect(() => {
    setLoadedCursors([null]);
    setPageResults(new Map());
    setPageInfos(new Map());
    setIsLoadingMore(false);
    sentinelVisibleRef.current = false;
  }, [userId]);

  // Keep each downstream page's cursor aligned with the PREVIOUS page's
  // live endCursor. `subscribeQuery` is live, so when a new item is inserted
  // page 0's endCursor shifts and the item that fell out of page 0 must now
  // be returned by page 1. Without this sync, page 1 keeps querying with the
  // stale cursor captured at loadMore() time and that item vanishes into the
  // gap between pages.
  //
  // The reducer returns the same array reference when nothing changed, so
  // this never triggers redundant renders or re-subscriptions.
  useEffect(() => {
    setLoadedCursors((prev) => {
      if (prev.length <= 1) return prev;
      let changed = false;
      const next = prev.slice();
      for (let i = 0; i < prev.length - 1; i++) {
        const info = pageInfos.get(i);
        const liveCursor = info?.endCursor;
        if (liveCursor == null) continue;
        if (sameCursor(liveCursor, next[i + 1])) continue;
        next[i + 1] = liveCursor;
        changed = true;
      }
      return changed ? next : prev;
    });
  }, [pageInfos]);

  // Subscribe to each loaded page independently
  useEffect(() => {
    if (!userId) return;

    const unsubscribers: (() => void)[] = [];

    loadedCursors.forEach((cursor, pageIndex) => {
      const query = {
        items: {
          owner: {},
          $: {
            first: PAGE_SIZE,
            ...(cursor ? { after: cursor as never } : {}),
            where: { "owner.id": userId },
            order: { createdAt: "desc" as const },
          },
        },
      };

      const unsubscribe = db.core.subscribeQuery(query, (result) => {
        if (result.error) return;

        if (result.data) {
          const items = ((result.data as any)?.items ?? []) as ItemRow[];

          setPageResults((prev) => {
            const updated = new Map(prev);
            updated.set(pageIndex, items);
            return updated;
          });

          if (result.pageInfo) {
            const page = (result.pageInfo as any)?.items as
              | PageInfo
              | undefined;
            if (page) {
              setPageInfos((prev) => {
                const updated = new Map(prev);
                updated.set(pageIndex, page);
                return updated;
              });
            }
          }
        }
      });

      unsubscribers.push(unsubscribe);
    });

    return () => {
      unsubscribers.forEach((unsub) => unsub());
    };
  }, [userId, loadedCursors]);

  // Merge all pages into a single list
  const items = useMemo(() => {
    const all: ItemRow[] = [];
    const seen = new Set<string>();
    for (let i = 0; i < loadedCursors.length; i++) {
      const pageData = pageResults.get(i);
      if (pageData) {
        for (const item of pageData) {
          if (!seen.has(item.id)) {
            seen.add(item.id);
            all.push(item);
          }
        }
      }
    }
    return all;
  }, [pageResults, loadedCursors.length]);

  const hasNextPage = useMemo(() => {
    const lastPageIndex = loadedCursors.length - 1;
    const lastPageInfo = pageInfos.get(lastPageIndex);
    return Boolean(lastPageInfo?.hasNextPage);
  }, [loadedCursors.length, pageInfos]);

  const loadMore = useCallback(() => {
    if (!userId) return;
    if (isLoadingMore) return;

    const lastPageIndex = loadedCursors.length - 1;
    const lastPageInfo = pageInfos.get(lastPageIndex);

    if (!lastPageInfo?.hasNextPage || !lastPageInfo.endCursor) return;

    setIsLoadingMore(true);

    try {
      setLoadedCursors((prev) => [...prev, lastPageInfo.endCursor]);
    } finally {
      setIsLoadingMore(false);
    }
  }, [userId, isLoadingMore, loadedCursors.length, pageInfos]);

  // IntersectionObserver for infinite scroll
  useEffect(() => {
    if (!userId) return;

    const root = scrollContainerRef.current;
    const target = sentinelRef.current;
    if (!root || !target) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const first = entries[0];
        sentinelVisibleRef.current = first?.isIntersecting ?? false;
        if (!first?.isIntersecting) return;
        loadMore();
      },
      { root, rootMargin: "200px", threshold: 0 },
    );

    observer.observe(target);

    return () => {
      observer.disconnect();
      sentinelVisibleRef.current = false;
    };
  }, [loadMore, scrollContainerRef, sentinelRef, userId]);

  // Autofill when viewport isn't scrollable
  useEffect(() => {
    if (!userId || isLoadingMore) return;
    if (!hasNextPage) return;

    const root = scrollContainerRef.current;
    if (!root) return;

    const isScrollable = root.scrollHeight > root.clientHeight;
    if (isScrollable) return;

    if (sentinelVisibleRef.current) {
      loadMore();
    }
  }, [userId, hasNextPage, isLoadingMore, loadMore, items, scrollContainerRef]);

  const isLoaded = pageResults.size > 0;

  return {
    items,
    hasNextPage,
    loadMore,
    isLoadingMore,
    isLoaded,
    PAGE_SIZE,
  };
}
