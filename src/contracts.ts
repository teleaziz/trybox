export type TemplateId = keyof typeof import("./templates.json");
export type Phase =
  | "queued"
  | "creating"
  | "configuring"
  | "deploying"
  | "checking"
  | "ready"
  | "unavailable"
  | "destroying"
  | "destroyed"
  | "expired"
  | "failed"
  | "cleanup_failed";
export const releasedPhases: readonly Phase[] = [
  "expired",
  "destroyed",
  "failed",
];
export function occupiesSlot({ phase }: Pick<Session, "phase">) {
  return !releasedPhases.includes(phase);
}
export interface Session {
  id: string;
  templateId: TemplateId;
  phase: Phase;
  createdAt: string;
  readyAt: string | null;
  expiresAt: string | null;
  url: string | null;
  credentials: { username: string; password: string } | null;
  error: string | null;
  cleanupError: string | null;
}
export interface SessionEvent {
  id: number;
  phase: Phase;
  message: string;
  at: string;
}
