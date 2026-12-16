import { useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowRight, Clock3, Maximize2 } from "lucide-react";
import type { Template, Session } from "../src/contracts";
import { occupiesSlot } from "../src/contracts";
import { api, ApiError, queryClient, useSessions } from "./api";
import { AppIcon, BoxIllustration, ui } from "./art";
import { Button, Loading, Modal, Problem } from "./ui";

function TemplateCard({ app, full }: { app: Template; full: boolean }) {
  const { capture, theme } = ui[app.id];
  const [hasPreview, setHasPreview] = useState(capture);
  const navigate = useNavigate();
  const storageKey = "trybox:launch:" + app.id;
  const pending = useRef<string | null>(null);
  function remember(key: string | null) {
    pending.current = key;
    try {
      if (key) sessionStorage.setItem(storageKey, key);
      else sessionStorage.removeItem(storageKey);
    } catch {
      // Storage can be disabled. Keep retries idempotent within this page.
    }
  }
  const launch = useMutation({
    mutationFn: () => {
      if (!pending.current) {
        try {
          pending.current = sessionStorage.getItem(storageKey);
        } catch {
          // The in-memory fallback still works when storage is unavailable.
        }
        remember(pending.current ?? crypto.randomUUID());
      }
      return api<Session>("sessions", "POST", {
        templateId: app.id,
        idempotencyKey: pending.current,
      });
    },
    onSuccess: async (session) => {
      remember(null);
      void queryClient.invalidateQueries({ queryKey: ["sessions"] });
      await navigate({ to: "/sessions/$id", params: { id: session.id } });
    },
    onError: (error) => {
      // Preserve intent on an ambiguous response, even for an explicit retry.
      if (
        error instanceof ApiError &&
        error.status >= 400 &&
        error.status < 500
      )
        remember(null);
    },
  });

  const preview = (
    <img
      src={`/${app.id}.png`}
      alt={`${app.name} interface`}
      onError={() => setHasPreview(false)}
    />
  );
  return (
    <article className="app-card">
      {!hasPreview ? (
        <div className={`preview-fallback theme-${theme}`} aria-hidden>
          <AppIcon id={app.id} />
        </div>
      ) : (
        <Modal
          title={`${app.name} preview`}
          wide
          trigger={
            <button
              className={`preview theme-${theme}`}
              aria-label={`Preview ${app.name}`}
            >
              {preview}
              <span>
                <Maximize2 size={15} />
              </span>
            </button>
          }
        >
          {preview}
        </Modal>
      )}
      <div className="app-content">
        <h3 className="flex items-center gap-3">
          <AppIcon id={app.id} />
          {app.name}
        </h3>
        <p className="description">{app.description}</p>
        {launch.error && <Problem error={launch.error} />}
        <div className="app-actions">
          <span className="flex items-center gap-2 text-sm text-muted">
            <Clock3 size={16} />
            {app.trialMinutes} min trial
          </span>
          <Button
            disabled={launch.isPending || full}
            onClick={() => launch.mutate()}
          >
            {launch.isPending ? (
              "Launching…"
            ) : (
              <>
                Try {app.name}
                <ArrowRight />
              </>
            )}
          </Button>
        </div>
      </div>
    </article>
  );
}

export function Catalog() {
  const templates = useQuery({
    queryKey: ["templates"],
    queryFn: () => api<Template[]>("templates"),
  });
  const sessions = useSessions();
  const count = sessions.data?.filter(occupiesSlot).length ?? 0;
  const full = count >= 2;
  return (
    <>
      <title>App catalog · Trybox</title>
      <section className="hero">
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
        <div className="section-title catalog-heading">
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
        {full && (
          <p className="callout mb-5 text-sm">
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
