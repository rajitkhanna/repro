"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { db } from "@/lib/db";
import { id, tx } from "@instantdb/react";
import { usePaginatedItems } from "@/lib/use-paginated-items";

async function createItem(userId: string, seq: number) {
  const itemId = id();
  await db.transact([
    tx.items[itemId].update({
      label: `Item #${seq}`,
      createdAt: Date.now(),
    }),
    tx.items[itemId].link({ owner: userId }),
  ]);
  return itemId;
}

function LoginScreen() {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sentTo, setSentTo] = useState("");

  return (
    <div className="flex min-h-screen items-center justify-center">
      <div className="w-full max-w-xs space-y-4">
        <h1 className="text-center text-2xl font-bold">Pagination Bug Repro</h1>
        {!sentTo ? (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              db.auth.sendMagicCode({ email }).catch(console.error);
              setSentTo(email);
            }}
          >
            <input
              type="email"
              placeholder="Email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded border border-gray-600 bg-gray-800 px-3 py-2 text-white"
              required
            />
            <button className="w-full rounded bg-blue-600 px-3 py-2 text-white hover:bg-blue-500">
              Send Code
            </button>
          </form>
        ) : (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              db.auth
                .signInWithMagicCode({ email: sentTo, code })
                .catch(console.error);
            }}
          >
            <p className="text-sm text-gray-400">Code sent to {sentTo}</p>
            <input
              type="text"
              placeholder="Enter code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className="w-full rounded border border-gray-600 bg-gray-800 px-3 py-2 text-white"
              required
            />
            <button className="w-full rounded bg-blue-600 px-3 py-2 text-white hover:bg-blue-500">
              Sign In
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

function PaginationRepro({ userId }: { userId: string }) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  const { items, hasNextPage, isLoadingMore, isLoaded, PAGE_SIZE } =
    usePaginatedItems(userId, scrollContainerRef, sentinelRef);

  const [counter, setCounter] = useState(0);
  const [createdIds, setCreatedIds] = useState<string[]>([]);
  const [isBusy, setIsBusy] = useState(false);

  const allVisibleIds = useMemo(
    () => new Set(items.map((it) => it.id)),
    [items],
  );

  const missingIds = useMemo(
    () => createdIds.filter((cid) => !allVisibleIds.has(cid)),
    [createdIds, allVisibleIds],
  );

  const seqNumbers = useMemo(() => {
    return items
      .map((it) => {
        const m = it.label?.match(/#(\d+)/);
        return m ? parseInt(m[1], 10) : null;
      })
      .filter((n): n is number => n !== null)
      .sort((a, b) => b - a);
  }, [items]);

  const gaps = useMemo(() => {
    if (seqNumbers.length === 0) return [];
    const out: number[] = [];
    for (let i = 0; i < seqNumbers.length - 1; i++) {
      for (let n = seqNumbers[i]! - 1; n > seqNumbers[i + 1]!; n--) {
        out.push(n);
      }
    }
    return out;
  }, [seqNumbers]);

  const handleCreateOne = useCallback(async () => {
    if (isBusy) return;
    setIsBusy(true);
    try {
      const next = counter + 1;
      const itemId = await createItem(userId, next);
      setCounter(next);
      setCreatedIds((prev) => [itemId, ...prev]);
    } finally {
      setIsBusy(false);
    }
  }, [userId, isBusy, counter]);

  const handleFillPage = useCallback(async () => {
    if (isBusy) return;
    setIsBusy(true);
    try {
      const ids: string[] = [];
      for (let i = 0; i < PAGE_SIZE; i++) {
        const next = counter + i + 1;
        const itemId = await createItem(userId, next);
        ids.push(itemId);
      }
      setCounter((prev) => prev + PAGE_SIZE);
      setCreatedIds((prev) => [...ids.reverse(), ...prev]);
    } finally {
      setIsBusy(false);
    }
  }, [userId, isBusy, counter, PAGE_SIZE]);

  const handleDeleteAll = useCallback(async () => {
    if (isBusy) return;
    setIsBusy(true);
    try {
      const txns = items.map((it) => tx.items[it.id].delete());
      if (txns.length > 0) await db.transact(txns);
      setCreatedIds([]);
      setCounter(0);
    } finally {
      setIsBusy(false);
    }
  }, [isBusy, items]);

  return (
    <div className="flex h-screen flex-col gap-4 p-6">
      <div className="shrink-0 space-y-3">
        <h1 className="text-2xl font-bold text-white">
          Cursor Pagination Gap Bug
        </h1>

        <div className="space-y-1 rounded border border-gray-700 bg-gray-800/50 px-4 py-3 text-sm text-gray-300">
          <p className="font-semibold text-white">
            Repro steps (PAGE_SIZE = {PAGE_SIZE}):
          </p>
          <ol className="list-inside list-decimal space-y-0.5 pl-1">
            <li>
              Click &quot;Fill +{PAGE_SIZE}&quot; to create {PAGE_SIZE} items
            </li>
            <li>
              Click &quot;Create +1&quot; to push one item into page 2 overflow
            </li>
            <li>Scroll down so infinite scroll loads page 2</li>
            <li>
              Click &quot;Create +1&quot; again — an item falls into the gap
            </li>
            <li>The red banner shows which items are missing</li>
          </ol>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleCreateOne}
            disabled={isBusy}
            className="rounded border border-gray-600 bg-gray-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-gray-700 disabled:opacity-50"
          >
            {isBusy ? "..." : `Create +1 (#${counter + 1})`}
          </button>
          <button
            onClick={handleFillPage}
            disabled={isBusy}
            className="rounded border border-gray-600 bg-gray-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-gray-700 disabled:opacity-50"
          >
            {isBusy
              ? "..."
              : `Fill +${PAGE_SIZE} (#${counter + 1}-${counter + PAGE_SIZE})`}
          </button>
          <button
            onClick={handleDeleteAll}
            disabled={isBusy || items.length === 0}
            className="rounded border border-red-800 bg-gray-800 px-3 py-1.5 text-sm font-medium text-red-400 hover:bg-red-900/30 disabled:opacity-50"
          >
            Delete All ({items.length})
          </button>
          <button
            onClick={() => window.location.reload()}
            className="rounded border border-gray-600 bg-gray-800 px-3 py-1.5 text-sm font-medium text-yellow-400 hover:bg-gray-700"
          >
            Reload Page
          </button>
        </div>

        <div className="flex flex-wrap gap-4 text-xs text-gray-400">
          <span>
            Visible: <strong className="text-white">{items.length}</strong>
          </span>
          <span>
            Created: <strong className="text-white">{createdIds.length}</strong>
          </span>
          <span>
            PAGE_SIZE: <strong className="text-white">{PAGE_SIZE}</strong>
          </span>
          <span>
            hasNextPage:{" "}
            <strong className="text-white">{String(hasNextPage)}</strong>
          </span>
          <span>
            isLoadingMore:{" "}
            <strong className="text-white">{String(isLoadingMore)}</strong>
          </span>
        </div>

        {gaps.length > 0 && (
          <div className="rounded border border-red-700 bg-red-900/30 px-3 py-2 text-sm font-bold text-red-300">
            BUG: ITEMS MISSING FROM VIEW — #{gaps.join(", #")}
          </div>
        )}
        {missingIds.length > 0 && (
          <div className="rounded border border-red-700 bg-red-900/30 px-3 py-2 text-sm text-red-300">
            MISSING IDS: {missingIds.map((m) => m.slice(0, 8)).join(", ")}
          </div>
        )}
        {gaps.length === 0 && missingIds.length === 0 && items.length > 0 && (
          <div className="rounded border border-green-700 bg-green-900/20 px-3 py-2 text-sm text-green-300">
            All items visible — no gaps detected.
          </div>
        )}
      </div>

      <div
        ref={scrollContainerRef}
        className="flex-1 overflow-y-auto rounded border border-gray-700 bg-gray-900/50"
      >
        {!isLoaded ? (
          <div className="py-8 text-center text-sm text-gray-500">
            Loading...
          </div>
        ) : items.length === 0 ? (
          <div className="py-8 text-center text-sm text-gray-500">
            No items yet. Click buttons above to create test data.
          </div>
        ) : (
          <>
            {items.map((item, i) => {
              const seq = item.label?.match(/#(\d+)/)?.[1];
              const time = item.createdAt
                ? new Date(item.createdAt).toLocaleTimeString("en-US", {
                    hour12: false,
                    hour: "2-digit",
                    minute: "2-digit",
                    second: "2-digit",
                  })
                : "—";

              return (
                <div
                  key={item.id}
                  className="flex items-center gap-3 border-b border-gray-800 px-3 py-2 font-mono text-sm"
                >
                  <span className="w-6 shrink-0 text-right text-gray-600">
                    {i}
                  </span>
                  <span className="min-w-[6ch] shrink-0 font-bold text-blue-400">
                    #{seq ?? "?"}
                  </span>
                  <span className="truncate text-gray-300">
                    {item.label ?? "(no label)"}
                  </span>
                  <span className="ml-auto shrink-0 text-gray-500">{time}</span>
                  <span className="shrink-0 text-gray-600 text-xs">
                    {item.id.slice(0, 8)}
                  </span>
                </div>
              );
            })}
            {isLoadingMore && (
              <div className="py-2 text-center text-xs text-gray-500">
                Loading more...
              </div>
            )}
          </>
        )}
        <div ref={sentinelRef} className="h-px w-full" />
      </div>
    </div>
  );
}

export default function Page() {
  const { isLoading, user } = db.useAuth();

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center text-gray-500">
        Loading...
      </div>
    );
  }

  if (!user) return <LoginScreen />;

  return <PaginationRepro userId={user.id} />;
}
