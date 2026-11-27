import React from 'react';

interface AiraLogoProps {
  className?: string;
}

export const AiraLogo: React.FC<AiraLogoProps> = ({ className = 'h-8 w-8' }) => {
  return (
    <div
      className={`rounded-xl bg-primary-container text-primary-fixed flex items-center justify-center shrink-0 shadow-xs ${className}`}
      aria-hidden="true"
    >
      <svg viewBox="0 0 32 32" className="w-5 h-5" fill="none">
        <path
          d="M24 7C14 7 7 14 6 25C17 24 24 17 24 7Z"
          fill="currentColor"
          fillOpacity="0.92"
        />
        <path
          d="M6 25C11 19 16.5 13.5 24 7"
          stroke="#163d32"
          strokeWidth="1.75"
          strokeLinecap="round"
        />
        <path
          d="M4 11C7 9.5 10 9.5 13 11"
          stroke="#b7efd4"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </svg>
    </div>
  );
};
