import type { ReactNode } from 'react';

interface PageContainerProps {
  children: ReactNode;
  className?: string;
}

/**
 * Shared full-width fluid page container used across Aira views.
 * Expands naturally with available viewport width inside AppShell's main column
 * instead of locking large monitors to a narrow centered strip.
 */
export function PageContainer({ children, className = '' }: PageContainerProps) {
  return <div className={`w-full min-w-0 flex flex-col ${className}`}>{children}</div>;
}

interface AutoGridProps {
  children: ReactNode;
  variant?: 'sm' | 'md' | 'lg';
  className?: string;
}

const VARIANT_CLASSES: Record<NonNullable<AutoGridProps['variant']>, string> = {
  sm: 'grid-auto-cards-sm',
  md: 'grid-auto-cards',
  lg: 'grid-auto-cards-lg',
};

/**
 * Responsive auto-fit card grid using CSS Grid minmax(min(100%, ...), 1fr)
 * so card counts scale naturally across mobile, tablet, laptop, and ultrawide screens.
 */
export function AutoGrid({ children, variant = 'md', className = '' }: AutoGridProps) {
  return <div className={`${VARIANT_CLASSES[variant]} ${className}`}>{children}</div>;
}
