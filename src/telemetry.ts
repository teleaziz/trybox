import type { Row, State, Step } from "./db";
import type { Decision } from "./store";

type TrialEvent =
  | {
      event: "trial.step";
      step: Step;
      durationMs: number;
      outcome: Decision["kind"] | "stale";
    }
  | { event: "trial.ready"; durationMs: number }
  | {
      event: "trial.finished";
      outcome: NonNullable<State["outcome"]>;
      lifetimeMs: number;
    };

// Never serialize the session, provider response or credentials.
export function track(
  { id, state }: Pick<Row, "id" | "state">,
  event: TrialEvent,
) {
  console.log(
    JSON.stringify({
      message: event.event,
      sessionId: id,
      template: state.templateId,
      ...event,
    }),
  );
}
