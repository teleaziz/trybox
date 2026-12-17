import {
  Link,
  createRootRoute,
  createRoute,
  createRouter,
  useParams,
} from "@tanstack/react-router";
import { Shell } from "./shell";
import { Catalog } from "./features/catalog/catalog";
import { Sessions } from "./features/sessions/session-list";
import { SessionDetails } from "./features/sessions/session-details";

const root = createRootRoute({
  component: Shell,
  notFoundComponent: () => (
    <div className="py-16">
      <h1>Page not found</h1>
      <Link className="underline" to="/">
        Back to catalog
      </Link>
    </div>
  ),
});
const catalog = createRoute({
  getParentRoute: () => root,
  path: "/",
  component: Catalog,
});
const sessions = createRoute({
  getParentRoute: () => root,
  path: "/sessions",
  component: Sessions,
});
const details = createRoute({
  getParentRoute: () => root,
  path: "/sessions/$id",
  component: function SessionRoute() {
    const { id } = useParams({ from: "/sessions/$id" });
    return <SessionDetails key={id} id={id} />;
  },
});
export const router = createRouter({
  routeTree: root.addChildren([catalog, sessions, details]),
  scrollRestoration: true,
});
declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
