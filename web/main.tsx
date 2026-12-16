import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClientProvider, useMutation } from "@tanstack/react-query";
import {
  Link,
  Outlet,
  RouterProvider,
  createRootRoute,
  createRoute,
  createRouter,
  useParams,
} from "@tanstack/react-router";
import {
  ArrowRight,
  CircleHelp,
  Layers,
  LayoutGrid,
  LogOut,
} from "lucide-react";
import type { Me } from "../src/contracts";
import { api, queryClient, useMe } from "./api";
import { BoxIllustration } from "./art";
import { Catalog } from "./catalog";
import { SessionDetails, Sessions } from "./sessions";
import { Button, Loading, Modal, Problem } from "./ui";
import "./styles.css";

function Brand() {
  return (
    <Link to="/" className="brand">
      <img src="/mark.svg" width="31" height="33" alt="" />
      Trybox
    </Link>
  );
}

function HowItWorks() {
  return (
    <Modal
      title="How trials work"
      trigger={
        <Button variant="ghost" aria-label="How trials work">
          <CircleHelp />
          <span className="hidden md:inline">How it works</span>
        </Button>
      }
    >
      <div className="grid gap-5 text-sm text-muted leading-relaxed">
        <div>
          <h3>1. Choose an app</h3>
          <p>
            Start with a fresh copy and sample data. You can have up to two
            sessions at a time.
          </p>
        </div>
        <div>
          <h3>2. Make a few edits</h3>
          <p>
            Your trial clock starts when the app is ready. Copy your login and
            open the app in a new tab. You can return from My sessions.
          </p>
        </div>
        <div>
          <h3>3. Let the trial expire or destroy it</h3>
          <p>
            Both delete your edits, even if you close the browser. Each new
            trial starts fresh.
          </p>
        </div>
        <p className="border-t pt-4">
          Trials share a network. Use fictional data and keep personal or
          confidential information out of your trial.
        </p>
      </div>
    </Modal>
  );
}

function SignIn() {
  const login = useMutation({
    mutationFn: (code: string) =>
      api<Me>("login", "POST", { inviteCode: code }),
    onSuccess: (me) => {
      queryClient.removeQueries({
        predicate: (query) => query.queryKey[0] !== "me",
      });
      queryClient.setQueryData(["me"], me);
    },
    gcTime: 0,
  });
  return (
    <>
      <title>Join Trybox</title>
      <header className="shell topbar">
        <Brand />
      </header>
      <main className="shell invite">
        <div>
          <BoxIllustration />
          <h1 className="display">
            Try <em>self-hosted</em> apps.
          </h1>
          <p className="intro">
            Explore an app with sample data and a temporary login. No
            installation needed.
          </p>
        </div>
        <form
          className="panel grid gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            login.mutate(
              String(
                new FormData(event.currentTarget).get("inviteCode"),
              ).trim(),
            );
          }}
        >
          <div>
            <h2>Welcome to Trybox</h2>
            <p className="text-sm text-muted mt-1">
              Enter your invite code to browse the catalog.
            </p>
          </div>
          <label className="grid gap-2 text-sm font-medium">
            Invite code
            <input
              className="input"
              name="inviteCode"
              type="password"
              autoComplete="current-password"
              required
            />
          </label>
          {login.error && <Problem error={login.error} />}
          <Button type="submit" disabled={login.isPending}>
            {login.isPending ? "Signing in…" : "Continue"} <ArrowRight />
          </Button>
        </form>
      </main>
    </>
  );
}

function Shell() {
  const me = useMe();
  const logout = useMutation({
    mutationFn: () => api("logout", "POST", {}),
    onSuccess: () => {
      queryClient.clear();
      location.replace("/");
    },
  });
  if (me.isPending) return <Loading />;
  if (me.error)
    return (
      <main className="shell py-8">
        <Problem error={me.error} retry={me.refetch} />
      </main>
    );
  if (!me.data.authenticated) return <SignIn />;
  return (
    <>
      <div className="border-b">
        <header className="shell topbar">
          <Brand />
          <nav>
            <Link to="/" activeOptions={{ exact: true }}>
              <LayoutGrid size={16} /> Catalog
            </Link>
            <Link to="/sessions">
              <Layers size={16} /> My sessions
            </Link>
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <HowItWorks />
            <Button
              variant="ghost"
              aria-label="Sign out"
              title="Sign out"
              disabled={logout.isPending}
              onClick={() => logout.mutate()}
            >
              <LogOut />
            </Button>
          </div>
        </header>
      </div>
      <main className="shell pb-12">
        {logout.error && <Problem error={logout.error} />}
        <Outlet />
      </main>
    </>
  );
}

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
const router = createRouter({
  routeTree: root.addChildren([catalog, sessions, details]),
  scrollRestoration: true,
});
declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
