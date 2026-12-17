import { Link } from "@tanstack/react-router";
import { ArrowRight, Clock3, ExternalLink, LoaderCircle } from "lucide-react";
import type { Session } from "../../../src/contracts";
import { Button } from "../../components/button";
import { Loading, Problem } from "../../components/feedback";
import { duration, time, useNow } from "../../lib/time";
import type { AppInfo } from "../catalog/queries";
import { Credential } from "./credential";
import { sessionView } from "./session-state";
import { Stop } from "./stop";

type View = ReturnType<typeof sessionView>;
type PanelProps = { session: Session; app: AppInfo };

function Countdown({ remaining }: { remaining: number }) {
  return (
    <span className="countdown flex items-center gap-1.5">
      <Clock3 size={15} />
      {duration(remaining)} left
    </span>
  );
}

function ReadyPanel({
  id,
  app,
  view,
  now,
}: {
  id: string;
  app: AppInfo;
  view: Extract<View, { kind: "ready" }>;
  now: number;
}) {
  const { credentials, url, expires } = view;
  return (
    <>
      <div className="flex flex-wrap justify-between items-center gap-2">
        <h2>Temporary login</h2>
        {expires && <Countdown remaining={expires - now} />}
      </div>
      <Credential
        label={app.login === "email" ? "Email" : "Username"}
        value={credentials.username}
      />
      <Credential label="Password" value={credentials.password} secret />
      <div className="flex flex-wrap items-center gap-2">
        <Button asChild>
          <a href={url} target="_blank" rel="noopener noreferrer">
            Open app <ExternalLink />
          </a>
        </Button>
        <Stop id={id} action="destroy" name={app.name} />
      </div>
      <p className="text-sm text-muted leading-relaxed">
        Your edits are deleted when you destroy this session or it expires
        {expires && (
          <>
            {" "}
            at <b>{time(expires)}</b>
          </>
        )}
        . Use sample data only.
      </p>
    </>
  );
}

const outcomes = {
  cleanup_failed: "Cleanup needs attention",
  expired: "Session expired",
  failed: "Launch failed",
  destroyed: "Session destroyed",
};

function FinishedPanel({ phase }: { phase: keyof typeof outcomes }) {
  return (
    <>
      <h2>{outcomes[phase]}</h2>
      <p className="text-sm text-muted">
        {phase === "cleanup_failed"
          ? "Trybox couldn’t confirm deletion. The service may still be running even if the link has stopped working. If this persists, ask the person who invited you to check this session."
          : "This trial has ended. A new trial starts with fresh sample data."}
      </p>
      <Button asChild className="justify-self-start">
        <Link to="/">
          Back to catalog <ArrowRight />
        </Link>
      </Button>
    </>
  );
}

function Progress({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <>
      <h2 className="flex items-center gap-2">
        <LoaderCircle size={20} className="animate-spin text-accent" />
        {title}
      </h2>
      <p className="text-sm text-muted leading-relaxed">{children}</p>
    </>
  );
}

function PanelContent({ session, app }: PanelProps) {
  const now = useNow();
  const view = sessionView(session, now);
  switch (view.kind) {
    case "ready":
      return <ReadyPanel id={session.id} app={app} view={view} now={now} />;
    case "refreshing":
      return <Loading />;
    case "unavailable":
      return (
        <>
          <div className="flex flex-wrap justify-between items-center gap-2">
            <h2>Trial unavailable</h2>
            {view.expires && <Countdown remaining={view.expires - now} />}
          </div>
          <p className="text-sm text-muted">
            Trybox couldn't verify that the app is running. We'll check again
            automatically. The original expiry time still applies.
          </p>
          <div>
            <Stop id={session.id} action="destroy" name={app.name} />
          </div>
        </>
      );
    case "finished":
      return <FinishedPanel phase={view.phase} />;
    case "destroying":
      return (
        <Progress title="Destroying session">
          Trybox is checking that the app has been removed.
        </Progress>
      );
    case "expiring":
      return (
        <Progress title="Waiting for expiry">
          Your trial time has ended. Cleanup runs automatically.
        </Progress>
      );
    case "launching":
      return (
        <>
          <Progress title={`Starting ${app.name}`}>
            Elapsed <span className="font-mono">{duration(view.elapsed)}</span>.
            Your trial starts when the app is ready. You can leave and return
            from My sessions.
          </Progress>
          <div>
            <Stop id={session.id} action="cancel" />
          </div>
        </>
      );
  }
}

export function SessionPanel(props: PanelProps) {
  const { error, cleanupError } = props.session;
  return (
    <section className="surface panel grid gap-5">
      {error && <Problem error={new Error(error)} />}
      {cleanupError && <Problem error={new Error(cleanupError)} />}
      <PanelContent {...props} />
    </section>
  );
}
