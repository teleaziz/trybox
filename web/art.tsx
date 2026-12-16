import {
  Box,
  ChartNoAxesCombined,
  Columns3,
  Database,
  NotebookPen,
} from "lucide-react";
import type { TemplateId } from "../src/contracts";

import type { TemplateUI } from "../src/catalog";

declare const __TEMPLATE_UI__: Record<
  TemplateId,
  TemplateUI & { capture: boolean }
>;
export const ui = __TEMPLATE_UI__;
const icons = {
  box: Box,
  notebook: NotebookPen,
  database: Database,
  columns: Columns3,
  chart: ChartNoAxesCombined,
};

export function AppIcon({ id }: { id: TemplateId }) {
  const Icon = icons[ui[id].icon];
  return (
    <span className={`app-icon theme-${ui[id].theme}`}>
      <Icon aria-hidden />
    </span>
  );
}

export function BoxIllustration() {
  return (
    <svg
      className="box-art"
      viewBox="0 0 440 240"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <pattern
          id="graph"
          width="32"
          height="18"
          patternUnits="userSpaceOnUse"
        >
          <path
            d="M0 0 32 18M32 0 0 18"
            stroke="#493864"
            strokeWidth=".6"
            opacity=".27"
          />
        </pattern>
        <radialGradient id="fade">
          <stop offset=".35" stopColor="white" />
          <stop offset="1" stopColor="black" />
        </radialGradient>
        <mask id="ground">
          <ellipse cx="220" cy="155" rx="225" ry="90" fill="url(#fade)" />
        </mask>
        <pattern
          id="hatch"
          width="3"
          height="3"
          patternTransform="rotate(32)"
          patternUnits="userSpaceOnUse"
        >
          <path d="M1 0V3" stroke="currentColor" strokeWidth=".9" />
        </pattern>
        <path id="glint" d="M0-10Q1-1 9 0Q1 1 0 10Q-1 1-9 0Q-1-1 0-10" />
        <g
          id="node"
          stroke="currentColor"
          strokeLinejoin="round"
          strokeWidth="1.3"
        >
          <path d="M0-12 11-6V6L0 12-11 6V-6Z" fill="#fcfbf8" />
          <path d="M0 0 11-6V6L0 12Z" fill="url(#hatch)" />
          <path d="M-11-6 0 0V12" />
        </g>
      </defs>
      <rect width="440" height="240" fill="url(#graph)" mask="url(#ground)" />
      <g stroke="#7751c5" strokeDasharray="4 4" strokeWidth="1.2">
        <path d="m56 134 79 44 74-42M273 155l60 34 56-32V94M314 106l42-24V49M122 126 84 105V64" />
      </g>
      <use href="#node" x="84" y="63" />
      <use href="#node" x="356" y="48" />
      <g fill="#7852d5">
        <circle cx="56" cy="134" r="3.5" />
        <circle cx="389" cy="94" r="3.5" />
        <use href="#glint" x="141" y="39" />
        <use href="#glint" x="317" y="151" />
      </g>
      <g fill="currentColor">
        <use href="#glint" x="288" y="32" />
        <use href="#glint" x="108" y="144" />
        <path
          d="m151 184 71 40 118-65-75-38Z"
          fill="url(#hatch)"
          opacity=".55"
        />
      </g>
      <g
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
        strokeLinecap="round"
      >
        {/* Back flaps and interior */}
        <path
          d="m220 71-25-24-74 41 25 24m74-41 25-24 74 41-25 24"
          fill="#fffef9"
        />
        <path d="m146 112 74-41 74 41-74 41Z" fill="currentColor" />
        <path d="m220 71 74 41-74 41Z" fill="#534c64" />
        {/* Carton, shipping label and folded edges */}
        <path d="m146 112 74 41 74-41v66l-74 41-74-41Z" fill="#fffef9" />
        <path d="m220 153 74-41v66l-74 41Z" fill="url(#hatch)" />
        <path
          d="m146 112 74 41 74-41v37l-74 41-74-41Z"
          fill="currentColor"
          stroke="none"
        />
        <path d="m146 112 74 41-27 26-74-41Z" fill="#fffef9" />
        <path d="m220 153 74-41 27 26-74 41Z" fill="#f1efeb" />
        <path d="m156 163 19 10m-19-4 11 6" />
        <path d="m186 180 24 13v13l-24-13Z" fill="currentColor" stroke="none" />
        <path
          d="M189 184v8m3-6v8m5-5v8m3-6v8m2-7v8m5-6v8"
          stroke="white"
          strokeWidth="1"
        />
        {/* Floating app */}
        <path d="M179 39 220 16 261 39V84L220 107 179 84Z" fill="#986df0" />
        <path d="m220 62 41-23v45l-41 23Z" fill="#6440c6" />
        <path d="m179 39 41-23 41 23-41 23Z" fill="#d8c5ff" />
      </g>
      <path d="m206 39 14-8 14 8-14 8Z" stroke="#422387" strokeWidth="2" />
      <path
        d="M181 91v22m78-22v22m-39 1v27"
        stroke="white"
        strokeDasharray="3 4"
        strokeWidth="1.5"
      />
    </svg>
  );
}
