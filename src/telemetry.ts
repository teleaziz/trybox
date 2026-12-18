import type { Row, State, Step } from "./db";
import type { ProviderError, RequestDiagnostic } from "./provider";
import type { Decision } from "./store";

export type StepDiagnostic = Partial<RequestDiagnostic> & {
  errorKind: ProviderError["kind"] | "unexpected" | "deadline";
};

type TrialEvent =
  | ({
      event: "trial.step";
      step: Step;
      durationMs: number;
      outcome: Decision["kind"] | "stale";
    } & Partial<StepDiagnostic>)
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
  const failed = event.event === "trial.step" && event.outcome === "fail";
  const line = JSON.stringify({
    message: event.event,
    level: failed ? "error" : undefined,
    sessionId: id,
    template: state.templateId,
    ...event,
  });
  if (failed) console.error(line);
  else console.log(line);
}
