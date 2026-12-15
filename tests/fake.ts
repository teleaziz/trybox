import {
  ProviderError,
  type Provider,
  type Service,
  type Target,
} from "../src/provider";

export class FakeProvider implements Provider {
  readonly services = new Map<string, string>();
  private readonly markers = new Map<string, string>();
  readonly calls: (keyof Provider)[] = [];
  readonly hooks: Partial<Record<keyof Provider, () => Promise<void>>> = {};
  private async record(method: keyof Provider) {
    this.calls.push(method);
    await this.hooks[method]?.();
  }
  async inventory() {
    await this.record("inventory");
    return [...this.services].map(([name, id]) => ({ id, name }));
  }
  async imageAccessible() {
    await this.record("imageAccessible");
    return true;
  }
  async find(target: Target | Service) {
    await this.record("find");
    const found = this.services.get(target.name);
    if ("serviceId" in target) {
      const renamed = [...this.services].some(
        ([name, id]) => id === target.serviceId && name !== target.name,
      );
      if (renamed || (found && found !== target.serviceId))
        throw new ProviderError("conflict");
    }
    return found ?? null;
  }
  async create(target: Target, marker: string) {
    if (this.services.has(target.name)) throw new ProviderError("conflict");
    const id = "service-" + target.name;
    this.services.set(target.name, id);
    this.markers.set(id, marker);
    await this.record("create");
    return id;
  }
  async matchesCreation(service: Service, marker: string) {
    await this.record("matchesCreation");
    return this.markers.get(service.serviceId) === marker;
  }
  async limits() {
    await this.record("limits");
  }
  async domain(s: Service) {
    await this.record("domain");
    return { id: "domain-" + s.name, hostname: s.name + ".invalid" };
  }
  async variables() {
    await this.record("variables");
  }
  async attach() {
    await this.record("attach");
  }
  async deployment(s: Service) {
    await this.record("deployment");
    return "deploy-" + s.name;
  }
  async status() {
    await this.record("status");
    return "success" as const;
  }
  async probe() {
    await this.record("probe");
    return true;
  }
  async destroy(s: Service) {
    if (this.services.has(s.name) && this.services.get(s.name) !== s.serviceId)
      throw new ProviderError("conflict");
    await this.record("destroy");
    this.services.delete(s.name);
  }
}
