import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { occupiesSlot } from "../../../src/contracts";
import { Loading, Problem } from "../../components/feedback";
import { BoxIllustration } from "../../components/illustration";
import { sessionQueries } from "../sessions/queries";
import { templatesQuery } from "./queries";
import { TemplateCard } from "./template-card";

export function Catalog() {
  const templates = useQuery(templatesQuery);
  const sessions = useQuery(sessionQueries.list);
  const count = sessions.data?.filter(occupiesSlot).length ?? 0;
  const full = count >= 2;
  return (
    <>
      <title>App catalog · Trybox</title>
      <section className="hero flex items-center justify-between gap-5">
        <div>
          <h1 className="display">
            Try <em>self-hosted</em> apps.
          </h1>
          <p className="intro">
            Launch an app with sample data and a temporary login. Your edits
            disappear when the trial ends.
          </p>
        </div>
        <BoxIllustration />
      </section>
      <section aria-labelledby="apps-heading">
        <div className="catalog-heading flex items-center justify-between gap-2.5 mb-4 md:gap-[18px] md:mb-5">
          <h2 id="apps-heading">App catalog</h2>
          {sessions.data && (
            <Link className="text-link capacity" to="/sessions">
              <span className="slots" aria-hidden="true">
                <i className={count > 0 ? "filled" : undefined} />
                <i className={full ? "filled" : undefined} />
              </span>
              {count} of 2 sessions active
              <ArrowRight size={15} />
            </Link>
          )}
        </div>
        {sessions.error && (
          <Problem error={sessions.error} retry={sessions.refetch} />
        )}
        {full && (
          <p className="mb-5 rounded-lg bg-[#f2ecfe] text-[#593695] px-4 py-3 text-sm">
            {sessions.data?.some((s) => s.phase === "cleanup_failed")
              ? "Both slots are in use. A failed cleanup holds its slot until removal is confirmed. Check My sessions for details."
              : "You’ve used both slots. Destroy a session or wait for one to expire before starting another."}
          </p>
        )}
        {templates.isPending ? (
          <Loading />
        ) : templates.error ? (
          <Problem error={templates.error} retry={templates.refetch} />
        ) : (
          <div className="grid gap-5 md:grid-cols-2">
            {templates.data.map((app) => (
              <TemplateCard key={app.id} app={app} full={full} />
            ))}
          </div>
        )}
      </section>
    </>
  );
}
