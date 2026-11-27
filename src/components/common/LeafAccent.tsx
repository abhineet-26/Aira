import React from 'react';

export const LeafWatermark: React.FC<{ className?: string }> = ({
  className = 'w-24 h-24',
}) => (
  <svg
    className={`fill-current pointer-events-none ${className}`}
    viewBox="0 0 24 24"
    aria-hidden="true"
  >
    <path d="M17 8C8 10 5.9 16.17 3.82 21.34l1.89.66.95-2.3c.48.17.98.3 1.34.3C19 20 22 3 22 3c-1 2-8 2.25-13 3.25S2 11.5 2 13.5s1.75 3.75 1.75 3.75C7 8 17 8 17 8z" />
  </svg>
);

export const BreezeLines: React.FC<{ className?: string }> = ({
  className = 'w-56 h-20',
}) => (
  <svg
    className={`animate-gentle-breeze pointer-events-none ${className}`}
    fill="none"
    stroke="currentColor"
    strokeLinecap="round"
    strokeWidth="1.5"
    viewBox="0 0 200 60"
    aria-hidden="true"
  >
    <path d="M10 20 Q 50 5 90 20 T 170 20" />
    <path d="M30 38 Q 70 24 110 38 T 190 38" />
    <path d="M20 54 Q 60 42 100 54 T 180 54" />
  </svg>
);
