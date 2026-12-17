import { Link, Outlet } from "@tanstack/react-router";
import { CircleHelp, Layers, LayoutGrid, LogOut } from "lucide-react";
import { Brand } from "./components/brand";
import { Button } from "./components/button";
import { Loading, Problem } from "./components/feedback";
import { Modal } from "./components/modal";
import { useMe, useLogout } from "./features/auth/queries";
import { SignIn } from "./features/auth/sign-in";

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

export function Shell() {
  const me = useMe();
  const logout = useLogout();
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
