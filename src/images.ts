export function parseImage(image: string) {
  const match =
    /^ghcr\.io\/([a-z0-9-]+\/trybox-([a-z0-9-]+))@(sha256:[a-f0-9]{64})$/.exec(
      image,
    );
  if (!match) return null;
  return { repo: match[1], id: match[2], digest: match[3] };
}
