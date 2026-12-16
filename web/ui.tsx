import { AlertCircle, LoaderCircle, X } from "lucide-react";
import { Dialog, Slot } from "radix-ui";
import type { ComponentProps, ReactNode } from "react";
import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";

type ButtonProps = ComponentProps<"button"> & {
  variant?: "primary" | "secondary" | "ghost" | "danger" | "destructive";
  asChild?: boolean;
};

export function Button({
  asChild,
  className,
  variant = "primary",
  ...props
}: ButtonProps) {
  const Component = asChild ? Slot.Root : "button";
  return (
    <Component
      className={twMerge(clsx("btn", variant, className))}
      {...props}
    />
  );
}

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

export function Loading() {
  return (
    <div
      role="status"
      className="flex justify-center gap-2 py-20 text-sm text-muted"
    >
      <LoaderCircle className="animate-spin" size={18} /> Loading…
    </div>
  );
}

export function Problem({
  error,
  retry,
}: {
  error: Error;
  retry?: () => void;
}) {
  return (
    <div role="alert" className="problem">
      <AlertCircle size={17} className="shrink-0" />
      <span>{error.message}</span>
      {retry && (
        <button className="ml-auto shrink-0 underline" onClick={() => retry()}>
          Retry
        </button>
      )}
    </div>
  );
}
