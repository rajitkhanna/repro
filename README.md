# Cursor Pagination Gap Bug — Repro

Demonstrates that items can disappear when using `db.core.subscribeQuery` with cursor-based pagination (`first`/`after`) across multiple independently-subscribed pages.

## The Bug

When multiple pages are loaded via `subscribeQuery` with `first`/`after` cursors, inserting a new item causes **page 0's live subscription** to update (shifting its `endCursor`), but **page 1+ still use stale cursors**. Items that get pushed past page 0's boundary fall into a gap between pages and become invisible.

They reappear on full page reload (fresh cursors).

## Setup

```bash
bun install
bun run dev
```

Sign in with email (magic code), then follow the on-screen repro steps.

## Repro Steps (PAGE_SIZE = 5)

1. Click **"Fill +5"** to create 5 items (fills page 1 exactly)
2. Click **"Create +1"** to push one item into page 2 overflow
3. Scroll down so infinite scroll loads page 2 (should show that 1 overflow item)
4. Click **"Create +1"** again — the oldest item on page 1 falls into the gap
5. The red banner shows which items are missing
6. Click **"Reload Page"** — all items reappear (fresh cursors)

## How the Hook Works

See `src/lib/use-paginated-items.ts`:

1. Maintains an array of cursors `[null, cursor_1, cursor_2, ...]`
2. For each cursor, creates an independent `db.core.subscribeQuery` with `{ first: 5, after: cursor }`
3. Each subscription is live — fires when data changes
4. Merges all page results into a single deduplicated list

## Why Items Disappear

```
Initial state (PAGE_SIZE = 5):
  Page 0 (cursor: null)     → [#6, #5, #4, #3, #2]  endCursor = cursor_for_#2
  Page 1 (cursor: cursor_#2) → [#1]

User creates #7:
  Page 0 subscription fires → [#7, #6, #5, #4, #3]  endCursor = cursor_for_#3
  Page 1 (cursor: cursor_#2) → [#1]  ← still using OLD cursor

  #2 is now in NEITHER page. It's gone from the view.
  #2.createdAt is between page 0's new end (#3) and page 1's start (after #2, exclusive).

On reload:
  Page 0 (cursor: null)     → [#7, #6, #5, #4, #3]  endCursor = cursor_for_#3
  Page 1 (cursor: cursor_#3) → [#2, #1]  ← fresh cursor, #2 is back!
```

## Key Question for Instant Team

When page 0's `endCursor` changes due to a live subscription update, should `subscribeQuery` for page 1 automatically re-evaluate with the new cursor? Or is there a recommended pattern for keeping multi-page cursor subscriptions in sync?
