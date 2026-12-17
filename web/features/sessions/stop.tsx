import { Trash2 } from "lucide-react";
import { Dialog } from "radix-ui";
import { Button } from "../../components/button";
import { Modal } from "../../components/modal";
import { Problem } from "../../components/feedback";
import { useDestroy } from "./mutations";

type StopProps = { id: string } & (
  { action: "cancel" } | { action: "destroy"; name: string }
);

export function Stop(props: StopProps) {
  const stop = useDestroy(props.id);
  return (
    <>
      {props.action === "destroy" ? (
        <Modal
          title="Destroy this session?"
          trigger={
            <Button variant="danger" disabled={stop.isPending}>
              <Trash2 /> Destroy
            </Button>
          }
        >
          <p className="text-sm text-muted">
            This permanently deletes your {props.name} trial and all your edits.
            Your login will stop working.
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
