import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { Loading, Problem } from "../../components/feedback";
import { AppIcon } from "../catalog/app-icon";
import { appInfo, templatesQuery } from "../catalog/queries";
import { Activity } from "./activity";
import { SessionPanel } from "./session-panel";
import { labels } from "./session-state";
import { Status } from "./status";
import { useSession } from "./use-session-events";

export function SessionDetails({ id }: { id: string }) {
  const query = useSession(id);
  const session = query.data;
  const templates = useQuery(templatesQuery);
  const app = session && appInfo(templates.data, session.templateId);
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
        session &&
        app && (
          <>
            <title>{`${app.name} · ${labels[session.phase]} · Trybox`}</title>
            <div className="flex flex-wrap items-center gap-[9px] md:gap-3.5 mb-[25px]">
              <AppIcon app={app} />
              <h1>{app.name}</h1>
              <span role="status">
                <Status phase={session.phase} />
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-[1.03fr_1fr] items-start gap-6">
              <SessionPanel app={app} session={session} />
              <Activity events={session.events} />
            </div>
          </>
        )
      )}
    </div>
  );
}
