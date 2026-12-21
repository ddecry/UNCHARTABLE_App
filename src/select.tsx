import { Check, ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

export type SelectOption<T extends string> = { value: T; label: string };

type Props<T extends string> = {
  icon?: ReactNode;
  label: string;
  onChange: (value: T) => void;
  options: SelectOption<T>[];
  value: T;
};

/**
 * A themed replacement for the native <select>, whose popup cannot be styled in
 * the system webview. Supports mouse and keyboard (arrows, Enter, Escape).
 */
export function Select<T extends string>({ icon, label, onChange, options, value }: Props<T>) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const listId = useId();
  const selected = options.find((option) => option.value === value) ?? options[0];

  useEffect(() => {
    if (!open) return;
    setActive(Math.max(0, options.findIndex((option) => option.value === value)));
    const closeOutside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open, options, value]);

  const choose = (next: T) => {
    onChange(next);
    setOpen(false);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") {
      setOpen(false);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((current) => (current + step + options.length) % options.length);
    } else if ((event.key === "Enter" || event.key === " ") && open) {
      event.preventDefault();
      choose(options[active].value);
    }
  };

  return (
    <div className="select" ref={root}>
      <button
        aria-controls={listId}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-label={label}
        className="select-trigger"
        onClick={() => setOpen((current) => !current)}
        onKeyDown={onKeyDown}
        type="button"
      >
        {icon}
        <span>{selected.label}</span>
        <ChevronDown className="select-chevron" />
      </button>
      {open ? (
        <ul className="select-menu" id={listId} role="listbox">
          {options.map((option, index) => (
            <li
              aria-selected={option.value === value}
              className={index === active ? "select-option select-option-active" : "select-option"}
              key={option.value || "all"}
              onClick={() => choose(option.value)}
              onPointerEnter={() => setActive(index)}
              role="option"
            >
              <span>{option.label}</span>
              {option.value === value ? <Check /> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
