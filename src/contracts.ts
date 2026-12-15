export type TemplateId = keyof typeof import("./templates.json");
export interface Template {
  id: TemplateId;
  name: string;
  description: string;
  enabled: true;
  trialMinutes: number;
}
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
export interface Me {
  authenticated: boolean;
}
// GET /api/me => Me. POST /api/login {inviteCode:string} => Me. POST /api/logout => 204
// GET /api/templates => Template[]. GET /api/sessions => Session[] (credentials always null on list)
// POST /api/sessions {templateId,idempotencyKey:uuid} => Session
// GET /api/sessions/:id => Session & {events:SessionEvent[]}. DELETE => Session
// GET /api/sessions/:id/events => SSE default message JSON SessionEvent
// errors {error:string}. All POSTs Content-Type application/json.
