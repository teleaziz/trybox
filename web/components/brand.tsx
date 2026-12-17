import { Link } from "@tanstack/react-router";

export function Brand() {
  return (
    <Link to="/" className="brand">
      <img src="/mark.svg" width="31" height="33" alt="" />
      Trybox
    </Link>
  );
}
