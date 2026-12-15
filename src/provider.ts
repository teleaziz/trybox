import type { TemplateId } from "./contracts";

export interface Target {
  projectId: string;
  environmentId: string;
  name: string; // trybox- followed by 24 lowercase hex chars, unique random per session
}
export interface Service extends Target {
  serviceId: string;
}
export interface Domain {
  id: string;
  hostname: string;
}
export interface Provider {
  inventory(): Promise<{ id: string; name: string }[]>;
  imageAccessible(image: string): Promise<boolean>;
  // When an ID is known, a renamed service or reused name is a conflict.
  find(target: Target | Service): Promise<string | null>;
  create(target: Target, marker: string): Promise<string>;
  matchesCreation(service: Service, marker: string): Promise<boolean>;
  limits(service: Service): Promise<void>;
  domain(service: Service, port: number): Promise<Domain>;
  variables(service: Service, env: Record<string, string>): Promise<void>;
  attach(service: Service, image: string): Promise<void>;
  deployment(service: Service, trigger: boolean): Promise<string | null>;
  status(
    service: Service,
    deploymentId: string,
  ): Promise<"pending" | "success" | "failed">;
  probe(hostname: string, id: TemplateId): Promise<boolean>;
  destroy(service: Service): Promise<void>; // check identity, idempotent, caller verifies find
}
export class ProviderError extends Error {
  constructor(
    readonly kind: "retry" | "denied" | "conflict" | "invalid",
    message = kind as string,
  ) {
    super(message);
  }
}

// A local refusal or failed preflight can prove the write was never sent.
export class RequestNotSent extends ProviderError {
  constructor() {
    super("retry");
  }
}
