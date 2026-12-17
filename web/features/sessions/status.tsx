import type { Phase } from "../../../src/contracts";
import { labels } from "./session-state";

export function Status({ phase }: { phase: Phase }) {
  return <span className={`badge ${phase}`}>{labels[phase]}</span>;
}
