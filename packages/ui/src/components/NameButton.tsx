import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';

/** A name that opens something: for a link, and what `NameButton` wears. */
export const nameActionClass = 'cursor-pointer text-left hover:text-accent hover:underline';

export interface NameButtonProps {
  /** What the Edit button of the same row does. */
  onClick: () => void;
  /** When the Edit button is off, or not there, the name is plain text. */
  disabled?: boolean;
  title?: string;
  className?: string;
  /** Inside a card that is dragged: Firefox starts no drag from a `<button>`. */
  inDragged?: boolean;
  /** For a name that opens a part of the page under it: is it open? */
  expanded?: boolean;
  children: ReactNode;
}

/**
 * The name of an object that can be edited (ruling 1879): a click on it opens what its Edit button
 * opens, so nobody has to guess which of the two holds a setting.
 */
export function NameButton({
  onClick,
  disabled = false,
  title,
  className = '',
  inDragged = false,
  expanded,
  children,
}: NameButtonProps) {
  if (disabled) {
    return (
      <span title={title} className={className}>
        {children}
      </span>
    );
  }
  const shared = {
    title,
    'aria-expanded': expanded,
    className: `${nameActionClass} ${className}`.trim(),
  };
  if (!inDragged) {
    return (
      <button type="button" onClick={onClick} {...shared}>
        {children}
      </button>
    );
  }
  const press = (event: MouseEvent | KeyboardEvent) => {
    event.preventDefault();
    event.stopPropagation();
    onClick();
  };
  return (
    <span
      role="button"
      tabIndex={0}
      onClick={press}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') press(event);
      }}
      {...shared}
    >
      {children}
    </span>
  );
}
