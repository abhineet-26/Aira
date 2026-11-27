import React, { useState } from 'react';

interface BotanicalImageProps {
  src: string;
  alt: string;
  className?: string;
  fallbackLabel?: string;
}

export const BotanicalImage: React.FC<BotanicalImageProps> = ({
  src,
  alt,
  className = '',
  fallbackLabel,
}) => {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div
        role="img"
        aria-label={alt}
        className={`bg-gradient-to-br from-secondary-container/70 via-surface-container-low to-primary-fixed/60 flex flex-col items-center justify-center gap-2 text-primary p-4 ${className}`}
      >
        <svg viewBox="0 0 24 24" className="w-8 h-8 fill-current text-secondary opacity-70" aria-hidden="true">
          <path d="M17 8C8 10 5.9 16.17 3.82 21.34l1.89.66.95-2.3c.48.17.98.3 1.34.3C19 20 22 3 22 3c-1 2-8 2.25-13 3.25S2 11.5 2 13.5s1.75 3.75 1.75 3.75C7 8 17 8 17 8z" />
        </svg>
        {fallbackLabel && (
          <span className="font-label-sm text-label-sm text-on-secondary-fixed-variant text-center">
            {fallbackLabel}
          </span>
        )}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
};
