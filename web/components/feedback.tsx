import { AlertCircle, LoaderCircle } from "lucide-react";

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
    <div
      role="alert"
      className="flex items-center gap-2 p-3 bg-[#fff3f2] text-[#ac2421] rounded-lg text-sm wrap-anywhere"
    >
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
