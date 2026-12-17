import { useState } from "react";
import { Check, Copy, Eye, EyeOff } from "lucide-react";
import { Button } from "../../components/button";

export function Credential({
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
