import * as React from 'react';

/**
 * FormField — light-mode form input wrapper for admin.myclash.fr.
 *
 * Tournament Manual aesthetic:
 *   • Label in small caps eyebrow style (text-[11px] uppercase tracking-[0.14em] slate-500).
 *   • Input with `border-slate-300` resting, red-800 focus ring at 30% opacity.
 *   • Optional hint in slate-500 below.
 *   • Optional error in red-700 (visually replaces hint when set).
 *
 * The label/eyebrow pairing makes form fields read like a tournament program
 * entry rather than a generic admin form. The label is the smallest text on
 * screen; the input value is the loudest.
 *
 * Three rendering modes:
 *   • Default → renders an `<input>` from props.
 *   • `multiline` → renders a `<textarea>`.
 *   • `children` set → a function that draws the caller's control (e.g. a `<select>`) and spreads
 *     the `FormFieldControl` it is handed on it, so the label points at it and its hint or error
 *     describes it (finding G4: the label pointed at an id no element carried). The control must be
 *     one a label can name: a native `input`, `select` or `textarea`.
 *
 * The shown hint or error describes the control (`aria-describedby`); an error is announced when it
 * appears (`role="alert"`) and marks the control invalid. `required` reaches the control.
 */
type BaseProps = {
  label: React.ReactNode;
  hint?: React.ReactNode;
  error?: React.ReactNode;
  required?: boolean;
  className?: string;
};

/** What a wrapped control spreads on itself. */
export interface FormFieldControl {
  id: string;
  'aria-describedby'?: string;
  'aria-invalid'?: true;
  required?: boolean;
}

/** The field owns its control's id (the label points at it) and its invalid state (the error). */
type OwnedByField = 'className' | 'id' | 'aria-invalid';

type InputProps = BaseProps &
  Omit<React.InputHTMLAttributes<HTMLInputElement>, OwnedByField> & {
    multiline?: false;
    children?: undefined;
  };

type TextareaProps = BaseProps &
  Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, OwnedByField> & {
    multiline: true;
    children?: undefined;
  };

type WrappedProps = BaseProps & {
  children: (control: FormFieldControl) => React.ReactNode;
  multiline?: undefined;
};

export type FormFieldProps = InputProps | TextareaProps | WrappedProps;

const controlClasses = [
  'mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900',
  'placeholder:text-slate-400',
  'focus:outline-none focus:border-red-800 focus:ring-2 focus:ring-red-800/20',
  'disabled:bg-slate-50 disabled:text-slate-500',
].join(' ');

function isWrappedProps(props: FormFieldProps): props is WrappedProps {
  return typeof props.children === 'function';
}

function isTextareaProps(props: FormFieldProps): props is TextareaProps {
  return (props as TextareaProps).multiline === true;
}

/** The ids a control is described by: the caller's own first, then the shown hint or error. */
const joinIds = (...ids: (string | undefined)[]): string | undefined =>
  ids.filter(Boolean).join(' ') || undefined;

export const FormField: React.FC<FormFieldProps> = (props) => {
  const { label, hint, error, required, className = '' } = props;
  const fieldId = React.useId();
  const noteId = `${fieldId}-note`;
  const control: FormFieldControl = {
    id: fieldId,
    'aria-describedby': error || hint ? noteId : undefined,
    'aria-invalid': error ? true : undefined,
    required,
  };

  return (
    <div className={['block', className].join(' ')}>
      <label
        htmlFor={fieldId}
        className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-500"
      >
        {label}
        {required ? <span className="ml-1 text-red-800">*</span> : null}
      </label>
      {isWrappedProps(props) ? (
        // Caller-provided control (e.g. <select>, custom widget)
        <div className="mt-1">{props.children(control)}</div>
      ) : isTextareaProps(props) ? (
        (() => {
          const {
            label: _l,
            hint: _h,
            error: _e,
            required: _r,
            className: _c,
            multiline: _m,
            ...rest
          } = props;
          return (
            <textarea
              {...rest}
              {...control}
              aria-describedby={joinIds(rest['aria-describedby'], control['aria-describedby'])}
              className={[controlClasses, 'min-h-[80px] resize-y'].join(' ')}
            />
          );
        })()
      ) : (
        (() => {
          const {
            label: _l,
            hint: _h,
            error: _e,
            required: _r,
            className: _c,
            multiline: _m,
            ...rest
          } = props as InputProps;
          return (
            <input
              {...rest}
              {...control}
              aria-describedby={joinIds(rest['aria-describedby'], control['aria-describedby'])}
              className={controlClasses}
            />
          );
        })()
      )}
      {/* Keyed apart: an error that replaces the hint is a new node, which a screen reader
          announces; a hint node gaining `role="alert"` is not reliably announced. */}
      {error ? (
        <p key="error" id={noteId} role="alert" className="mt-1 text-xs text-red-700">
          {error}
        </p>
      ) : hint ? (
        <p key="hint" id={noteId} className="mt-1 text-xs text-slate-500">
          {hint}
        </p>
      ) : null}
    </div>
  );
};
