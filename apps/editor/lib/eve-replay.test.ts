import { expect, test } from "bun:test";
import { SessionStore } from "eve/client";
import type { SessionStreamEvent } from "eve/client";

/**
 * Pins the two halves of eve's rehydration contract that use-eve-runtime.ts is
 * built on. They pull in opposite directions, which is the whole point.
 *
 * `useEveAgent({ initialEvents })` does not start empty and fill up: the store
 * admits the whole saved log in its constructor, so the very first snapshot
 * already carries every event and every message of the restored thread.
 * Anything reading a *snapshot* as "what just happened" therefore replays the
 * entire thread on mount — which re-opened the last file Eve had written and
 * pushed a stale Tectonic log into the terminal on every reload, thread switch
 * and mode switch. Hence `toolsHydrated`.
 *
 * `onEvent`, by contrast, is attached after construction and only ever fires
 * for events eve has not already admitted. That makes it exactly-once for new
 * events with no bookkeeping, which is why credit billing lives there instead
 * of scanning `agent.events`.
 */

const TURN_ID = "turn_1";
const RUN_ID = "run_1";

const savedEvents = [
  {
    meta: { at: "2026-08-09T09:15:00.588Z", position: { line: 0, index: 0 } },
    type: "session.started",
    data: {},
  },
  {
    meta: { at: "2026-08-09T09:15:00.589Z", position: { line: 1, index: 0 } },
    type: "turn.started",
    data: { turnId: TURN_ID, cause: { deliveryId: "del_1" }, follows: null },
  },
  {
    meta: { at: "2026-08-09T09:15:00.589Z", position: { line: 2, index: 0 } },
    type: "model.requested",
    data: { runId: RUN_ID, owner: { turnId: TURN_ID } },
  },
  {
    meta: { at: "2026-08-09T09:15:00.590Z", position: { line: 3, index: 0 } },
    type: "content.completed",
    data: {
      partId: "part_1",
      runId: RUN_ID,
      kind: "text",
      value: "an answer from a turn that finished before this mount",
      phase: "reply",
    },
  },
  {
    meta: { at: "2026-08-09T09:15:00.591Z", position: { line: 4, index: 0 } },
    type: "turn.settled",
    data: { turnId: TURN_ID, outcome: "completed" },
  },
] as unknown as SessionStreamEvent[];

test("eve seeds the first snapshot with the entire replayed history", () => {
  const store = new SessionStore({
    initialEvents: savedEvents,
  });

  expect(store.snapshot.events).toHaveLength(savedEvents.length);
  expect(store.snapshot.messages.length).toBeGreaterThan(0);
  expect(store.snapshot.status).toBe("idle");
});

test("onEvent stays silent for the replayed history", () => {
  const store = new SessionStore({
    initialEvents: savedEvents,
  });

  const seen: string[] = [];
  store.setCallbacks({ onEvent: (event) => seen.push(event.type) });

  expect(seen).toEqual([]);
  expect(store.snapshot.events).toHaveLength(savedEvents.length);
});

test("a saved log that overlaps the replayed prefix is admitted once", () => {
  const store = new SessionStore({
    initialEvents: [...savedEvents, ...savedEvents],
  });

  expect(store.snapshot.events).toHaveLength(savedEvents.length);
});
