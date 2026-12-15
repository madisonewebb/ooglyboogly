import { motion } from 'motion/react';
import { useId } from 'react';
import { SPRING } from './theme/motion';

/** Segmented buttons; the chosen one wears a pill that slides between them. */
export function Choice<T extends string | number | boolean>(props: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  disabled?: boolean;
  onChange: (v: T) => void;
}) {
  const id = useId();
  return (
    <fieldset className="choice" disabled={props.disabled}>
      <legend>{props.label}</legend>
      <div className="segmented">
        {props.options.map((o) => {
          const on = props.value === o.value;
          return (
            <button
              key={String(o.value)}
              type="button"
              aria-pressed={on}
              onClick={() => props.onChange(o.value)}
            >
              {on && (
                <motion.span
                  layoutId={`seg-${id}`}
                  className="seg-pill"
                  transition={SPRING.snappy}
                  aria-hidden="true"
                />
              )}
              <span className="seg-label">{o.label}</span>
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
