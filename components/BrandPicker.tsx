"use client";

import { useId, useMemo, useRef, useState } from "react";
import type { Brand } from "@/lib/overlap";
import { fmt } from "@/lib/overlap";

type Props = {
  brands: Brand[];
  value: Brand | undefined;
  exclude?: string;
  side: "a" | "b";
  label: string;
  onChange: (slug: string) => void;
  /** Shows an × that empties the box. */
  onClear?: () => void;
  /** Slugs to list first, before the person types. */
  suggested?: string[];
};

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");

export default function BrandPicker({ brands, value, exclude, side, label, onChange, onClear, suggested }: Props) {
  const [query, setQuery] = useState("");
  // Until the person types, the box shows the chosen chain's name (selected,
  // so typing replaces it) and the list isn't filtered by it.
  const [typed, setTyped] = useState(false);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  const options = useMemo(() => {
    const q = typed ? norm(query) : "";
    const pool = brands.filter((b) => b.slug !== exclude);
    if (!q) {
      const top = (suggested ?? []).flatMap((s) => pool.find((b) => b.slug === s) ?? []);
      return [...top, ...pool.filter((b) => !top.includes(b))];
    }
    const starts: Brand[] = [];
    const contains: Brand[] = [];
    for (const b of pool) {
      const n = norm(b.name);
      if (n.startsWith(q)) starts.push(b);
      else if (n.includes(q)) contains.push(b);
    }
    return [...starts, ...contains];
  }, [brands, query, typed, exclude, suggested]);
  const topCount = typed && query ? 0 : (suggested?.length ?? 0);
  const topLabel = topCount === 1 ? "Closest match" : "Closest matches";

  const close = () => {
    setQuery("");
    setTyped(false);
    setOpen(false);
  };

  const pick = (b: Brand) => {
    onChange(b.slug);
    close();
    inputRef.current?.blur();
  };

  const color = side === "a" ? "bg-ca" : "bg-cb";

  return (
    <div className="relative min-w-0">
      <label htmlFor={`${listId}-input`} className="sr-only">
        {label}
      </label>
      <div
        className={`flex items-center gap-1 rounded-lg border-2 bg-white px-2 py-1.5 lg:gap-3 lg:px-3 lg:py-1.5 ${
          side === "a" ? "border-ca/70" : "border-cb/70"
        } ${value ? "" : "border-dashed"} focus-within:border-ink`}
      >
        <span aria-hidden className={`hidden size-4 shrink-0 rounded-full lg:block ${color}`} />
        <input
          ref={inputRef}
          size={1}
          id={`${listId}-input`}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && options[active] ? `${listId}-${active}` : undefined}
          autoComplete="off"
          spellCheck={false}
          className="min-w-0 flex-1 bg-transparent text-base font-extrabold tracking-tight outline-none placeholder:font-semibold placeholder:text-muted lg:text-lg"
          placeholder={open ? "Search chains" : "Compare with…"}
          value={open ? query : (value?.name ?? "")}
          onFocus={(e) => {
            setQuery(value?.name ?? "");
            setTyped(false);
            setOpen(true);
            setActive(0);
            const el = e.currentTarget;
            requestAnimationFrame(() => el.select());
          }}
          onBlur={() => setTimeout(close, 120)}
          onChange={(e) => {
            setQuery(e.target.value);
            setTyped(true);
            setActive(0);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((i) => Math.min(i + 1, options.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((i) => Math.max(i - 1, 0));
            } else if (e.key === "Enter" && options[active]) {
              e.preventDefault();
              pick(options[active]);
            } else if (e.key === "Escape") {
              close();
              inputRef.current?.blur();
            }
          }}
        />
        {value && !open && (
          <span className="hidden shrink-0 text-sm text-muted lg:inline">{fmt(value.count)} locations</span>
        )}
        {value && !open && onClear && (
          <button
            type="button"
            onClick={onClear}
            aria-label={`Remove ${value.name}`}
            className="-mr-1 grid size-6 lg:-mr-1.5 lg:size-7 shrink-0 place-items-center rounded text-muted hover:bg-paper hover:text-ink"
          >
            <svg width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
              <path d="M2 2l8 8M10 2l-8 8" />
            </svg>
          </button>
        )}
      </div>
      {open && (
        <ul
          id={listId}
          role="listbox"
          className={`absolute top-full z-30 mt-1 max-h-80 w-[min(22rem,calc(100vw-2rem))] lg:inset-x-0 lg:w-auto ${side === "a" ? "left-0" : "right-0"} overflow-y-auto rounded-lg border border-rule bg-white py-1 shadow-lg`}
        >
          {options.length > 0 && (
            <li aria-hidden className="flex justify-between px-3 pt-1 pb-0.5 text-xs text-muted">
              <span>{topCount ? topLabel : "Chain"}</span>
              <span>Locations</span>
            </li>
          )}
          {options.length === 0 && (
            <li className="px-3 py-2 text-muted">
              No chain matches “{query}”. ChainVenn only includes well-known regional chains, so national chains and very small ones aren’t listed.
            </li>
          )}
          {options.map((b, i) => (
            <li
              key={b.slug}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(b);
              }}
              onMouseEnter={() => setActive(i)}
              className={`flex cursor-pointer items-baseline justify-between gap-3 px-3 py-1.5 ${
                i === active ? "bg-paper" : ""
              } ${topCount && i === topCount ? "mt-1 border-t border-rule" : ""}`}
            >
              <span className="min-w-0 truncate font-semibold">{b.name}</span>
              <span className="shrink-0 text-sm text-muted tabular-nums">{fmt(b.count)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
