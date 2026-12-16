export const tasks = [
  "Write release notes",
  "Test mobile checkout",
  "Invite beta testers",
  "Review landing page",
  "Polish onboarding",
  "Ship the preview",
];
export const panels = [
  [
    "Requests per second",
    "reqps",
    "green",
    [
      128, 142, 165, 191, 214, 289, 563, 865, 940, 881, 653, 456, 317, 295, 206,
      180,
    ],
  ],
  [
    "Checkout latency · p95",
    "ms",
    "orange",
    [56, 62, 65, 60, 78, 81, 114, 272, 692, 925, 811, 535, 210, 106, 88, 72],
  ],
  [
    "Checkout errors",
    "percent",
    "red",
    [0, 0.1, 0, 0.2, 0.1, 0, 0.2, 0.5, 3.4, 7.2, 6.4, 2.9, 1, 0.3, 0.1, 0],
  ],
  [
    "Queue depth",
    "short",
    "purple",
    [3, 5, 2, 3, 9, 12, 18, 65, 105, 121, 89, 60, 38, 12, 7, 4],
  ],
] as const;
