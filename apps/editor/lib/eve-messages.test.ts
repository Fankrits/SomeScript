import { expect, test } from "bun:test";
import { SessionStore } from "eve/client";
import type { SessionStreamEvent } from "eve/client";
import { filterOrphanedMessages } from "./eve-messages";
import type { EveMessage, EveMessagePart } from "eve/react";

function user(id: string, status?: "submitted" | "failed" | "complete"): EveMessage {
  return { id, role: "user", metadata: status ? { status } : undefined, parts: [] };
}
function assistant(id: string, status: "streaming" | "complete"): EveMessage {
  return { id, role: "assistant", metadata: { status }, parts: [] };
}

test("leaves a normal completed exchange untouched", () => {
  const messages = [user("q1", "complete"), assistant("a1", "complete")];
  expect(filterOrphanedMessages(messages)).toEqual(messages);
});

test("drops the abandoned turn left behind by a stall-then-retry", () => {
  // Turn 1 stalls and is aborted (failed echo + reply frozen mid-stream),
  // then silently resent as turn 2, which completes normally.
  const messages = [
    user("q1", "failed"),
    assistant("a1", "streaming"),
    user("q2", "complete"),
    assistant("a2", "complete"),
  ];
  expect(filterOrphanedMessages(messages)).toEqual([
    user("q2", "complete"),
    assistant("a2", "complete"),
  ]);
});

test("keeps the last failed question and partial reply when every retry stalls", () => {
  // Double stall: nothing ever completes, so the UI must still show what was
  // asked and the partial answer, not an empty thread.
  const messages = [
    user("q1", "failed"),
    assistant("a1", "streaming"),
    user("q2", "failed"),
    assistant("a2", "streaming"),
  ];
  expect(filterOrphanedMessages(messages)).toEqual([
    user("q2", "failed"),
    assistant("a2", "streaming"),
  ]);
});

test("keeps a genuinely in-flight turn's streaming reply", () => {
  const messages = [user("q1", "complete"), assistant("a1", "streaming")];
  expect(filterOrphanedMessages(messages)).toEqual(messages);
});

function text(stepIndex: number, body: string): EveMessagePart {
  return { type: "text", stepIndex, state: "done", text: body };
}

function reasoning(stepIndex: number, body: string): EveMessagePart {
  return { type: "reasoning", stepIndex, state: "done", text: body };
}

/** Three read-file calls at one stepIndex is routine; only runs are deduped. */
function tool(callId: string): EveMessagePart {
  return {
    type: "tool",
    kind: "tool",
    name: "read-file",
    label: "read-file",
    callId,
    stepIndex: 1,
    state: "completed",
    input: {},
    output: "…",
  };
}

function reply(parts: EveMessagePart[]): EveMessage {
  return { id: "a1", role: "assistant", metadata: { status: "complete" }, parts };
}

test("drops the discarded attempt when eve silently re-runs a step", () => {
  // turn_3 from a real diagnostics dump: two step.completed events at
  // stepIndex 1 with identical inputTokens (17972), so the reply rendered
  // twice. Only the retry — the attempt eve keeps — should survive.
  const messages = [
    user("q1", "complete"),
    reply([
      text(0, "Let me look at the rest of the section files"),
      reasoning(1, "first attempt reasoning"),
      text(1, "I've now read the whole project, and I can see exactly why"),
      reasoning(1, "retry reasoning"),
      text(1, "I've now read the whole project. I can see a clear structural problem"),
    ]),
  ];
  expect(filterOrphanedMessages(messages)).toEqual([
    user("q1", "complete"),
    reply([
      text(0, "Let me look at the rest of the section files"),
      reasoning(1, "retry reasoning"),
      text(1, "I've now read the whole project. I can see a clear structural problem"),
    ]),
  ]);
});

test("leaves a healthy multi-step reply untouched", () => {
  // One run per type per step is the normal shape, so this must not filter.
  const messages = [
    user("q1", "complete"),
    reply([
      reasoning(0, "step 0 thinking"),
      text(0, "step 0 reply"),
      text(1, "step 1 reply"),
      text(2, "step 2 reply"),
    ]),
  ];
  expect(filterOrphanedMessages(messages)).toEqual(messages);
});

test("keeps tool parts that repeat within one step", () => {
  const messages = [user("q1", "complete"), reply([tool("c1"), tool("c2"), tool("c3")])];
  expect(filterOrphanedMessages(messages)).toEqual(messages);
});

/**
 * The real eve reducer, driven with the events a HITL question actually
 * produces, so what this pins is eve's projection and not our idea of it.
 *
 * The shape that matters: eve *completes* the parked turn (every session parks
 * after a turn since eve 0.67 removed run modes) — `emitTurnEpilogue` in
 * harness/tool-loop.js emits turn.completed then session.waiting at the park —
 * so answering starts a *new* turn with its own assistant message, and the
 * answered one is no longer the last.
 */
function projectHitlExchange() {
  const parked = [
    {
      meta: { at: "2026-01-01T00:00:00.000Z", position: { line: 0, index: 0 } },
      type: "session.started",
      data: {},
    },
    {
      meta: { at: "2026-01-01T00:00:00.001Z", position: { line: 1, index: 0 } },
      type: "delivery.consumed",
      data: {
        deliveryId: "del_0",
        turnId: "turn_0",
        parts: [{ type: "text", text: "make the intro shorter" }],
      },
    },
    {
      meta: { at: "2026-01-01T00:00:00.002Z", position: { line: 2, index: 0 } },
      type: "turn.started",
      data: { turnId: "turn_0", cause: { deliveryId: "del_0" }, follows: null },
    },
    {
      meta: { at: "2026-01-01T00:00:00.003Z", position: { line: 3, index: 0 } },
      type: "model.requested",
      data: { runId: "run_0", owner: { turnId: "turn_0" } },
    },
    {
      meta: { at: "2026-01-01T00:00:00.004Z", position: { line: 4, index: 0 } },
      type: "content.completed",
      data: {
        partId: "part_0",
        runId: "run_0",
        kind: "text",
        value: "I can trim it two ways.",
        phase: "reply",
      },
    },
    {
      meta: { at: "2026-01-01T00:00:00.005Z", position: { line: 5, index: 0 } },
      type: "call.requested",
      data: {
        callId: "call_1",
        owner: { runId: "run_0" },
        capability: { kind: "tool", name: "ask_question" },
        input: { prompt: "Which one?" },
      },
    },
    {
      meta: { at: "2026-01-01T00:00:00.006Z", position: { line: 6, index: 0 } },
      type: "interaction.opened",
      data: {
        interactionId: "req_1",
        subject: { callId: "call_1" },
        request: {
          kind: "question",
          prompt: "Which one?",
          options: [
            { id: "a", label: "Tighten" },
            { id: "b", label: "Rewrite" },
          ],
        },
      },
    },
    {
      meta: { at: "2026-01-01T00:00:00.007Z", position: { line: 7, index: 0 } },
      type: "turn.paused",
      data: { turnId: "turn_0", awaiting: [{ interactionId: "req_1" }] },
    },
    {
      meta: { at: "2026-01-01T00:00:00.008Z", position: { line: 8, index: 0 } },
      type: "interaction.settled",
      data: {
        interactionId: "req_1",
        outcome: "answered",
        answer: { interactionId: "req_1", optionId: "a" },
      },
    },
    {
      meta: { at: "2026-01-01T00:00:00.009Z", position: { line: 9, index: 0 } },
      type: "turn.settled",
      data: { turnId: "turn_0", outcome: "completed" },
    },
    {
      meta: { at: "2026-01-01T00:00:00.010Z", position: { line: 10, index: 0 } },
      type: "turn.started",
      data: { turnId: "turn_1", cause: { deliveryId: "del_1" }, follows: "turn_0" },
    },
    {
      meta: { at: "2026-01-01T00:00:00.011Z", position: { line: 11, index: 0 } },
      type: "model.requested",
      data: { runId: "run_1", owner: { turnId: "turn_1" } },
    },
    {
      meta: { at: "2026-01-01T00:00:00.012Z", position: { line: 12, index: 0 } },
      type: "content.completed",
      data: {
        partId: "part_1",
        runId: "run_1",
        kind: "text",
        value: "Tightening it now.",
        phase: "reply",
      },
    },
  ] as unknown as SessionStreamEvent[];

  const store = new SessionStore({ initialEvents: parked });
  return { events: store.snapshot.events, messages: store.snapshot.messages as EveMessage[] };
}

test("keeps the answered turn's reply when a HITL question resumes into a new turn", () => {
  const { events, messages } = projectHitlExchange();

  expect(filterOrphanedMessages(messages, events).map((m) => m.id)).toEqual([
    "turn_0:assistant",
    "turn_1:assistant",
  ]);
});
