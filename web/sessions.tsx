import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  ArrowLeft,
  ArrowRight,
  Box,
  Check,
  ChevronRight,
  Clock3,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  LoaderCircle,
  Trash2,
} from "lucide-react";
import { Dialog } from "radix-ui";
import {
  occupiesSlot,
  type Phase,
  type Session,
  type SessionEvent,
} from "../src/contracts";
import {
  api,
  duration,
  isFinished,
  queryClient,
  time,
  useNow,
  useSession,
  useSessions,
} from "./api";
import { ui, AppIcon } from "./art";
import { Button, Loading, Modal, Problem } from "./ui";

const labels: Record<Phase, string> = {
  queued: "Queued",
  creating: "Creating",
  configuring: "Configuring",
  deploying: "Deploying",
  checking: "Checking",
  ready: "Ready",
  unavailable: "Unavailable",
  destroying: "Destroying",
  destroyed: "Destroyed",
  expired: "Expired",
  failed: "Failed",
  cleanup_failed: "Cleanup failed",
};

function Status({ phase }: { phase: Phase }) {
  return <span className={`badge ${phase}`}>{labels[phase]}</span>;
}

function SessionRow({ session, now }: { session: Session; now: number }) {
  const expires =
    (session.phase === "ready" || session.phase === "unavailable") &&
    session.expiresAt;
  return (
    <li>
      <Link
        className="session-row"
        to="/sessions/$id"
        params={{ id: session.id }}
      >
        <AppIcon id={session.templateId} />
        <div>
          <div className="font-semibold">{ui[session.templateId].name}</div>
          <div className="mt-1 text-xs text-muted">
            {new Date(session.createdAt).toLocaleDateString(undefined, {
              month: "short",
              day: "numeric",
            })}{" "}
            · {time(session.createdAt)}
          </div>
        </div>
        {expires && (
          <span className="time-left">
            {duration(Date.parse(expires) - now)} left
          </span>
        )}
        <Status phase={session.phase} />
        <ChevronRight size={17} className="text-muted" />
      </Link>
    </li>
  );
}

export function Sessions() {
  const sessions = useSessions();
  const now = useNow();
  const groups = [
    {
      title: "Active",
      items: sessions.data?.filter(occupiesSlot) ?? [],
    },
    {
      title: "History",
      items: sessions.data?.filter((s) => !occupiesSlot(s)) ?? [],
    },
  ];
  return (
    <div className="narrow">
      <title>My sessions · Trybox</title>
      <div className="section-title">
        <h1>My sessions</h1>
        <Link className="text-link" to="/">
          Catalog <ArrowRight size={15} />
        </Link>
      </div>
      {sessions.isPending ? (
        <Loading />
      ) : sessions.error ? (
        <Problem error={sessions.error} retry={sessions.refetch} />
      ) : !sessions.data.length ? (
        <div className="panel flex flex-col items-center text-center gap-4 py-16">
          <Box className="text-accent" size={35} />
          <h2>No sessions yet</h2>
          <p className="text-muted">Choose an app to start your first trial.</p>
          <Button asChild>
            <Link to="/">
              Browse apps <ArrowRight />
            </Link>
          </Button>
        </div>
      ) : (
        <>
          {groups.map(({ title, items }) =>
            items.length > 0 ? (
              <section key={title} className="mt-9">
                <h2 className="mb-3">{title}</h2>
                <ul className="session-list">
                  {items.map((item) => (
                    <SessionRow key={item.id} session={item} now={now} />
                  ))}
                </ul>
              </section>
            ) : null,
          )}
        </>
      )}
    </div>
  );
}

function Credential({
  label,
  value,
  secret,
}: {
  label: string;
  value: string;
  secret?: boolean;
}) {
  const [reveal, setReveal] = useState(false);
  const [feedback, setFeedback] = useState("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setFeedback("Copied");
    } catch {
      setFeedback("Select the field and copy manually.");
      setReveal(true);
    }
    window.setTimeout(() => setFeedback(""), 2500);
  };
  return (
    <div>
      <label htmlFor={label} className="text-sm font-medium">
        {label}
      </label>
      <div className="credential mt-2">
        <input
          readOnly
          id={label}
          type={secret && !reveal ? "password" : "text"}
          value={value}
          onFocus={(event) => event.currentTarget.select()}
        />
        {secret && (
          <Button
            variant="ghost"
            aria-label={reveal ? "Hide password" : "Show password"}
            onClick={() => setReveal(!reveal)}
          >
            {reveal ? <EyeOff /> : <Eye />}
          </Button>
        )}
        <Button
          variant="ghost"
          aria-label={`Copy ${label.toLowerCase()}`}
          onClick={copy}
        >
          {feedback === "Copied" ? <Check /> : <Copy />}
        </Button>
      </div>
      <span role="status" className="text-xs text-muted">
        {feedback}
      </span>
    </div>
  );
}

function Activity({ events }: { events: SessionEvent[] }) {
  return (
    <section className="panel">
      <h2>Session activity</h2>
      <ol className="events">
        {events.map((event) => (
          <li key={event.id}>
            <time dateTime={event.at}>
              {new Date(event.at).toLocaleTimeString()}
            </time>
            <span>{event.message}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Stop({ session }: { session: Session }) {
  const stop = useMutation({
    mutationFn: () =>
      api<Session>(`sessions/${encodeURIComponent(session.id)}`, "DELETE"),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["sessions"] }),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: ["session", session.id] }),
  });
  return (
    <>
      {session.phase === "ready" || session.phase === "unavailable" ? (
        <Modal
          title="Destroy this session?"
          trigger={
            <Button variant="danger" disabled={stop.isPending}>
              <Trash2 /> Destroy
            </Button>
          }
        >
          <p className="text-sm text-muted">
            This permanently deletes your {ui[session.templateId].name} trial
            and all your edits. Your login will stop working.
          </p>
          <div className="flex justify-end gap-3">
            <Dialog.Close asChild>
              <Button variant="secondary">Keep session</Button>
            </Dialog.Close>
            <Dialog.Close asChild>
              <Button variant="destructive" onClick={() => stop.mutate()}>
                Destroy session
              </Button>
            </Dialog.Close>
          </div>
        </Modal>
      ) : (
        <Button
          variant="secondary"
          disabled={stop.isPending}
          onClick={() => stop.mutate()}
        >
          Cancel launch
        </Button>
      )}
      {stop.error && <Problem error={stop.error} />}
    </>
  );
}

function SessionPanel({ session }: { session: Session }) {
  const now = useNow();
  const expires = session.expiresAt && Date.parse(session.expiresAt);
  const expired = !!expires && expires <= now;
  const ready = session.phase === "ready";
  const stopping = session.phase === "destroying";
  const finished = isFinished(session);
  const name = ui[session.templateId].name;
  return (
    <section className="panel grid gap-5">
      {session.error && <Problem error={new Error(session.error)} />}
      {session.cleanupError && (
        <Problem error={new Error(session.cleanupError)} />
      )}
      {ready && !expired && session.credentials && session.url ? (
        <>
          <div className="flex flex-wrap justify-between items-center gap-2">
            <h2>Temporary login</h2>
            {expires && (
              <span className="countdown">
                <Clock3 size={15} />
                {duration(expires - now)} left
              </span>
            )}
          </div>
          <Credential
            label={
              ui[session.templateId].login === "email" ? "Email" : "Username"
            }
            value={session.credentials.username}
          />
          <Credential
            label="Password"
            value={session.credentials.password}
            secret
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild>
              <a href={session.url} target="_blank" rel="noopener noreferrer">
                Open app <ExternalLink />
              </a>
            </Button>
            <Stop session={session} />
          </div>
          <p className="text-sm text-muted leading-relaxed">
            Your edits are deleted when you destroy this session or it expires
            {session.expiresAt && (
              <>
                {" "}
                at <b>{time(session.expiresAt)}</b>
              </>
            )}
            . Use sample data only.
          </p>
        </>
      ) : session.phase === "unavailable" ? (
        <>
          <div className="flex flex-wrap justify-between items-center gap-2">
            <h2>Trial unavailable</h2>
            {expires && (
              <span className="countdown">
                <Clock3 size={15} />
                {duration(expires - now)} left
              </span>
            )}
          </div>
          <p className="text-sm text-muted">
            Trybox couldn't verify that the app is running. We'll check again
            automatically. The original expiry time still applies.
          </p>
          <div>
            <Stop session={session} />
          </div>
        </>
      ) : finished ? (
        <>
          <h2>
            {session.phase === "cleanup_failed"
              ? "Cleanup needs attention"
              : session.phase === "expired"
                ? "Session expired"
                : session.phase === "failed"
                  ? "Launch failed"
                  : "Session destroyed"}
          </h2>
          <p className="text-sm text-muted">
            {session.phase === "cleanup_failed"
              ? "Trybox couldn’t confirm deletion. The service may still be running even if the link has stopped working. If this persists, ask the person who invited you to check this session."
              : "This trial has ended. A new trial starts with fresh sample data."}
          </p>
          <Button asChild className="justify-self-start">
            <Link to="/">
              Back to catalog <ArrowRight />
            </Link>
          </Button>
        </>
      ) : (
        <>
          <h2 className="flex items-center gap-2">
            <LoaderCircle size={20} className="animate-spin text-accent" />
            {stopping
              ? "Destroying session"
              : ready
                ? "Waiting for expiry"
                : `Starting ${name}`}
          </h2>
          <p className="text-sm text-muted leading-relaxed">
            {stopping ? (
              "Trybox is checking that the app has been removed."
            ) : ready ? (
              "Your trial time has ended. Cleanup runs automatically."
            ) : (
              <>
                Elapsed{" "}
                <span className="font-mono">
                  {duration(now - Date.parse(session.createdAt))}
                </span>
                . Your trial starts when the app is ready. You can leave and
                return from My sessions.
              </>
            )}
          </p>
          {!stopping && !ready && (
            <div>
              <Stop session={session} />
            </div>
          )}
        </>
      )}
    </section>
  );
}

export function SessionDetails({ id }: { id: string }) {
  const query = useSession(id);
  const session = query.data;
  return (
    <div className="narrow">
      <Link to="/sessions" className="text-link mb-7">
        <ArrowLeft size={15} /> My sessions
      </Link>
      {query.isPending ? (
        <Loading />
      ) : query.error ? (
        <Problem error={query.error} retry={query.refetch} />
      ) : (
        session && (
          <>
            <title>{`${ui[session.templateId].name} · ${labels[session.phase]} · Trybox`}</title>
            <div className="session-heading">
              <AppIcon id={session.templateId} />
              <h1>{ui[session.templateId].name}</h1>
              <span role="status">
                <Status phase={session.phase} />
              </span>
            </div>
            <div className="detail-grid">
              <SessionPanel session={session} />
              <Activity events={session.events} />
            </div>
          </>
        )
      )}
    </div>
  );
}
