import React from 'react';

// Small stroke icon set (24 x 24). No external icon font: the CSP only allows files from this server.
const PATHS = {
  home: 'M3 11.5 12 4l9 7.5M5.5 10v9.5h4.5V14h4v5.5h4.5V10',
  folder:
    'M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2.5h8.5A1.5 1.5 0 0 1 21 10v8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18z',
  sparkle:
    'M12 3.5 13.9 9l5.6 1.9-5.6 1.9L12 18.5l-1.9-5.7L4.5 10.9 10.1 9zM18.5 3v3M20 4.5h-3M5.5 17v3M7 18.5H4',
  library: 'M5 4.5v15M9.5 4.5v15M14 6.2l4.2 13 1.6-.5-4.2-13z',
  chip: 'M8 8h8v8H8zM9.5 3.5v3M14.5 3.5v3M9.5 17.5v3M14.5 17.5v3M3.5 9.5h3M3.5 14.5h3M17.5 9.5h3M17.5 14.5h3',
  plus: 'M12 5v14M5 12h14',
  box: 'M12 3 4 7.2v9.6L12 21l8-4.2V7.2zM4 7.2l8 4.3 8-4.3M12 11.5V21',
  upload:
    'M12 15V4M7.5 8.5 12 4l4.5 4.5M4.5 15v3.5a1.5 1.5 0 0 0 1.5 1.5h12a1.5 1.5 0 0 0 1.5-1.5V15',
  download:
    'M12 4v11M7.5 10.5 12 15l4.5-4.5M4.5 17v1.5A1.5 1.5 0 0 0 6 20h12a1.5 1.5 0 0 0 1.5-1.5V17',
  send: 'M20.5 3.5 10 14M20.5 3.5l-6.5 17-3.5-6.5L4 10.5z',
  search: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM20 20l-4.8-4.8',
  trash: 'M5 7h14M9.5 7V4.5h5V7M7 7l.8 12h8.4L17 7M10 10.5v5.5M14 10.5v5.5',
  edit: 'M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17zM14.5 7.5l3 3',
  check: 'm5 12.5 4.5 4.5L19 7.5',
  close: 'M6 6l12 12M18 6 6 18',
  ruler: 'M3.5 16 16 3.5l4.5 4.5L8 20.5zM7.5 12.5l2 2M10.5 9.5l2 2M13.5 6.5l2 2',
  layers: 'm12 3.5 9 4.7-9 4.7-9-4.7zM3 12.3l9 4.7 9-4.7M3 16.3l9 4.7 9-4.7',
  scissors:
    'M8.5 8.5 20 18M8.5 15.5 20 6M7 10a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5zM7 19a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5z',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5.5l3.5 2',
  save: 'M5 4.5h11l3.5 3.5V19a.5.5 0 0 1-.5.5H5a.5.5 0 0 1-.5-.5V5a.5.5 0 0 1 .5-.5zM8 4.5v5h7v-5M8 19.5v-6h8v6',
  image:
    'M4.5 5h15a.5.5 0 0 1 .5.5v13a.5.5 0 0 1-.5.5h-15a.5.5 0 0 1-.5-.5v-13A.5.5 0 0 1 4.5 5zM4 16l5-5 4 4 2.5-2.5L20 17M9 9.2a.2.2 0 1 0 .4 0 .2.2 0 0 0-.4 0',
  file: 'M6 3.5h8l4.5 4.5v11.5a.5.5 0 0 1-.5.5H6a.5.5 0 0 1-.5-.5v-15A.5.5 0 0 1 6 3.5zM14 3.5V8h4.5',
  cube3d: 'M12 3 4 7.2v9.6L12 21l8-4.2V7.2zM12 12 4 7.2M12 12l8-4.8M12 12v9',
  signout:
    'M9.5 4.5H6a1.5 1.5 0 0 0-1.5 1.5v12A1.5 1.5 0 0 0 6 19.5h3.5M15 8l4 4-4 4M19 12H9.5',
  refresh: 'M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v4h-4',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5.5M12 7.6v.2',
  shield: 'M12 3.5 5 6v5.5c0 4.3 2.8 7.6 7 9 4.2-1.4 7-4.7 7-9V6z',
  wand: 'm5 19 10-10M14 4.5l.8 1.7 1.7.8-1.7.8-.8 1.7-.8-1.7-1.7-.8 1.7-.8zM19 11l.6 1.2 1.2.6-1.2.6L19 14.6l-.6-1.2-1.2-.6 1.2-.6z',
  dim: 'M4 7v10M20 7v10M4 12h16M7 9.5 4 12l3 2.5M17 9.5l3 2.5-3 2.5',
  grid: 'M4.5 4.5h6v6h-6zM13.5 4.5h6v6h-6zM4.5 13.5h6v6h-6zM13.5 13.5h6v6h-6z',
  copy: 'M9 9h10.5v10.5H9zM15 9V4.5H4.5V15H9',
};

export function Icon({ name, size = 18, stroke = 1.7, className = '' }) {
  const d = PATHS[name];
  return (
    <svg
      className={`icon ${className}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {d ? <path d={d} /> : null}
    </svg>
  );
}

// Decorative blueprint lines for the sign-in screen and the home banner.
export function BlueprintArt({ className = '' }) {
  return (
    <svg
      className={className}
      viewBox="0 0 640 480"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      preserveAspectRatio="xMidYMid slice"
    >
      <g strokeWidth="1.2" opacity="0.55" color="#e3b866">
        <path d="M120 300 320 190l200 110-200 110z" />
        <path d="M120 300v-90l200-110 200 110v90" />
        <path d="M320 190v220M320 100v90" />
        <path d="M220 245l200 110M420 245 220 355" strokeDasharray="6 6" opacity=".6" />
        <circle cx="320" cy="300" r="46" />
        <circle cx="320" cy="300" r="14" />
      </g>
      <g strokeWidth="0.9" opacity="0.38" color="#f0e6d0">
        <path d="M80 400h480M80 392v16M560 392v16" />
        <path d="M600 120v300M592 120h16M592 420h16" />
        <path d="M300 300h40M320 280v40" strokeDasharray="10 3 2 3" />
        <path d="M40 60h60M70 30v60" />
      </g>
      <g
        fill="#f0e6d0"
        opacity="0.5"
        fontFamily="ui-monospace, monospace"
        fontSize="11"
        stroke="none"
      >
        <text x="300" y="428">
          240.00
        </text>
        <text x="612" y="278" transform="rotate(90 612 278)">
          120.00
        </text>
      </g>
    </svg>
  );
}
