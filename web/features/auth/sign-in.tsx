import { ArrowRight } from "lucide-react";
import { Brand } from "../../components/brand";
import { Button } from "../../components/button";
import { Problem } from "../../components/feedback";
import { BoxIllustration } from "../../components/illustration";
import { useLogin } from "./queries";

export function SignIn() {
  const login = useLogin();
  return (
    <>
      <title>Join Trybox</title>
      <header className="shell topbar">
        <Brand />
      </header>
      <main className="shell grid grid-cols-1 items-center gap-6 pt-[4vh] pb-[8vh] md:grid-cols-[1.25fr_1fr] md:gap-[10%] md:pt-[8vh]">
        <div>
          <BoxIllustration className="mx-auto mb-3.5 block w-[205px] md:mb-5 md:ml-[-34px] md:w-[min(100%,340px)]" />
          <h1 className="display md:text-[clamp(34px,3.5vw,48px)]">
            Try <em>self-hosted</em> apps.
          </h1>
          <p className="intro">
            Explore an app with sample data and a temporary login. No
            installation needed.
          </p>
        </div>
        <form
          className="surface grid gap-5 p-6 md:p-[34px] min-w-0"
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
