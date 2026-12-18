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
// Only metadata derived from local operations and fixed categories may cross
// the adapter boundary. Never attach a request, response or raw error here.
export interface RequestDiagnostic {
  operation: string;
  errorSource:
    | "http"
    | "graphql"
    | "missing_data"
    | "transport"
    | "timeout"
    | "invalid_json"
    | "cooldown"
    | "unconfirmed";
  httpStatus?: number;
  graphqlCode?: string;
}

export class ProviderError extends Error {
  readonly diagnostic?: RequestDiagnostic;

  constructor(
    readonly kind: "retry" | "denied" | "conflict" | "invalid",
    detail: string | RequestDiagnostic = kind,
  ) {
    super(typeof detail === "string" ? detail : kind);
    if (typeof detail !== "string") {
      const { operation, errorSource, httpStatus, graphqlCode } = detail;
      this.diagnostic = { operation, errorSource, httpStatus, graphqlCode };
    }
  }
}

// A local refusal or failed preflight can prove the write was never sent.
export class RequestNotSent extends ProviderError {
  constructor(diagnostic?: RequestDiagnostic) {
    super("retry", diagnostic);
  }
}
