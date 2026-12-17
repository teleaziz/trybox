import { Dialog } from "radix-ui";
import type { ReactNode } from "react";
import { X } from "lucide-react";
import { clsx } from "clsx";
import { Button } from "./button";

export function Modal({
  trigger,
  title,
  children,
  wide = false,
}: {
  trigger: ReactNode;
  title: string;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <Dialog.Root>
      <Dialog.Trigger asChild>{trigger}</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content
          aria-describedby={undefined}
          className={clsx("modal", wide && "modal-wide")}
        >
          <div className="flex items-center justify-between gap-3">
            <Dialog.Title>{title}</Dialog.Title>
            <Dialog.Close asChild>
              <Button variant="ghost" aria-label="Close">
                <X />
              </Button>
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
