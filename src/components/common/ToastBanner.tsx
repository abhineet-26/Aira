import React from 'react';
import { MaterialIcon } from './MaterialIcon';

interface ToastBannerProps {
  message: string | null;
  onDismiss: () => void;
}

export const ToastBanner: React.FC<ToastBannerProps> = ({ message, onDismiss }) => {
  if (!message) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-20 lg:bottom-6 left-1/2 -translate-x-1/2 z-[60] max-w-[92vw]"
    >
      <div className="px-4 py-2.5 rounded-full bg-primary text-on-primary shadow-xl flex items-center gap-2.5">
        <MaterialIcon name="eco" className="text-secondary-fixed text-[18px]" filled />
        <span className="font-label-md text-label-md whitespace-nowrap truncate max-w-[70vw]">
          {message}
        </span>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss notification"
          className="text-primary-fixed hover:text-white transition-colors ml-1 flex items-center"
        >
          <MaterialIcon name="close" className="text-[16px]" />
        </button>
      </div>
    </div>
  );
};
