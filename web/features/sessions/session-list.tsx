import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Box, ChevronRight } from "lucide-react";
import { occupiesSlot, type Session } from "../../../src/contracts";
import { Button } from "../../components/button";
import { Loading, Problem } from "../../components/feedback";
import { duration, time, useNow } from "../../lib/time";
import { AppIcon } from "../catalog/app-icon";
import { type AppInfo, appInfo, templatesQuery } from "../catalog/queries";
import { sessionQueries } from "./queries";
import { Status } from "./status";

function TimeLeft({ expires }: { expires: string }) {
  const now = useNow();
  return (
    <span className="time-left">
      {duration(Date.parse(expires) - now)} left
    </span>
  );
}

function SessionRow({ session, app }: { session: Session; app: AppInfo }) {
  const expires =
    (session.phase === "ready" || session.phase === "unavailable") &&
    session.expiresAt;
  return (
    <li>
      <Link
        className="session-row flex items-center gap-2.5 px-3 py-4 md:gap-4 md:px-6 md:py-[18px] rounded-[10px] hover:bg-[#f9f7fd] max-[391px]:flex-wrap"
        to="/sessions/$id"
        params={{ id: session.id }}
      >
        <AppIcon app={app} />
        <div>
          <div className="font-semibold">{app.name}</div>
          <div className="mt-1 text-xs text-muted">
            {new Date(session.createdAt).toLocaleDateString(undefined, {
              month: "short",
              day: "numeric",
            })}{" "}
            · {time(session.createdAt)}
          </div>
        </div>
        {expires && <TimeLeft expires={expires} />}
        <Status phase={session.phase} />
        <ChevronRight size={17} className="text-muted" />
      </Link>
    </li>
  );
}

export function Sessions() {
  const sessions = useQuery(sessionQueries.list);
  const templates = useQuery(templatesQuery);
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
      <div className="flex items-center justify-between gap-2.5 mb-4 md:mb-5">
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
        <div className="surface panel flex flex-col items-center text-center gap-4 py-16">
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
                <ul className="surface session-list">
                  {items.map((item) => (
                    <SessionRow
                      key={item.id}
                      session={item}
                      app={appInfo(templates.data, item.templateId)}
                    />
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
