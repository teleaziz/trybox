import { useState } from "react";
import { ArrowRight, Clock3, Maximize2 } from "lucide-react";
import { Button } from "../../components/button";
import { Modal } from "../../components/modal";
import { Problem } from "../../components/feedback";
import { useLaunch } from "../sessions/mutations";
import { AppIcon } from "./app-icon";
import type { Template } from "./queries";

export function TemplateCard({ app, full }: { app: Template; full: boolean }) {
  const [hasPreview, setHasPreview] = useState(true);
  const launch = useLaunch(app.id);

  const preview = (
    <img
      src={`/${app.id}.png`}
      alt={`${app.name} interface`}
      onError={() => setHasPreview(false)}
    />
  );
  return (
    <article className="surface overflow-hidden flex flex-col">
      {!hasPreview ? (
        <div className={`preview-fallback theme-${app.theme}`} aria-hidden>
          <AppIcon app={app} />
        </div>
      ) : (
        <Modal
          title={`${app.name} preview`}
          wide
          trigger={
            <button
              className={`preview theme-${app.theme}`}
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
      <div className="app-content flex flex-1 flex-col gap-3">
        <h3 className="flex items-center gap-3">
          <AppIcon app={app} />
          {app.name}
        </h3>
        <p className="text-sm leading-[1.55] text-muted text-balance">
          {app.description}
        </p>
        {launch.error && <Problem error={launch.error} />}
        <div className="app-actions mt-auto flex items-center justify-between gap-2.5 border-t border-[#ebe9e7] pt-4 max-[391px]:flex-wrap">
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
