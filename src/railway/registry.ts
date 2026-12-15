import { parseImage } from "../images";
import { isTemplateId } from "../catalog";
import { ProviderError } from "../provider";

// Use the same anonymous access the trial deployment will have. Never send
// Railway credentials or a developer's local Docker credentials to GHCR.
export async function imageAccessible(image: string): Promise<boolean> {
  const match = parseImage(image);
  if (!match || !isTemplateId(match.id)) return false;
  const { repo, digest } = match;
  const options = {
    signal: AbortSignal.timeout(8000),
    redirect: "error" as const,
  };
  try {
    const auth = await fetch(
      "https://ghcr.io/token?service=ghcr.io&scope=repository:" +
        repo +
        ":pull",
      options,
    );
    if (!auth.ok) return unavailable(auth);
    const { token } = await auth.json();
    if (typeof token !== "string" || !token) return false;
    const manifest = await fetch(
      "https://ghcr.io/v2/" + repo + "/manifests/" + digest,
      {
        ...options,
        method: "HEAD",
        headers: {
          Authorization: "Bearer " + token,
          Accept: [
            "application/vnd.oci.image.index.v1+json",
            "application/vnd.oci.image.manifest.v1+json",
            "application/vnd.docker.distribution.manifest.list.v2+json",
            "application/vnd.docker.distribution.manifest.v2+json",
          ].join(", "),
        },
      },
    );
    if (!manifest.ok) return unavailable(manifest);
    return manifest.headers.get("docker-content-digest") === digest;
  } catch {
    throw new ProviderError("retry");
  }
}

function unavailable(response: Response): false {
  if ([401, 403, 404].includes(response.status)) return false;
  throw new ProviderError("retry");
}
