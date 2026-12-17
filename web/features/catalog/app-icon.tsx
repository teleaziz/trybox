import {
  Box,
  ChartNoAxesCombined,
  Columns3,
  Database,
  NotebookPen,
} from "lucide-react";
import type { AppInfo } from "./queries";

const icons = {
  box: Box,
  notebook: NotebookPen,
  database: Database,
  columns: Columns3,
  chart: ChartNoAxesCombined,
};

export function AppIcon({ app }: { app: AppInfo }) {
  const Icon = icons[app.icon] ?? Box;
  return (
    <span className={`app-icon theme-${app.theme}`}>
      <Icon aria-hidden />
    </span>
  );
}
