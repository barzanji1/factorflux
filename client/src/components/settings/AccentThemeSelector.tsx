import { useRef } from "react";
import type { KeyboardEvent } from "react";
import { Check, CircleAlert, LoaderCircle } from "lucide-react";
import { accentThemes, type AccentTheme } from "@shared/accent-theme";
import { useAccentTheme } from "@/hooks/useAccentTheme";

export function AccentThemeSelector() {
  const { accentTheme, selectAccentTheme, status, error } = useAccentTheme();
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex: number | undefined;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") nextIndex = (index + 1) % accentThemes.length;
    if (event.key === "ArrowLeft" || event.key === "ArrowUp") nextIndex = (index - 1 + accentThemes.length) % accentThemes.length;
    if (nextIndex === undefined) return;
    event.preventDefault();
    buttons.current[nextIndex]?.focus();
    selectAccentTheme(accentThemes[nextIndex].id as AccentTheme);
  };

  return (
    <section className="ff-accent-setting" aria-labelledby="staff-accent-heading">
      <div className="ff-accent-setting__heading">
        <div>
          <h3 id="staff-accent-heading">Staff accent</h3>
          <p>Choose the accent used across your operational workspace.</p>
        </div>
        <div className="ff-accent-setting__feedback" aria-live="polite" aria-atomic="true">
          {status === "saving" && <><LoaderCircle aria-hidden="true" /> Saving</>}
          {status === "saved" && <><Check aria-hidden="true" /> Saved</>}
          {status === "error" && <><CircleAlert aria-hidden="true" /> {error || "Could not save"}</>}
        </div>
      </div>

      <div className="ff-accent-options" role="radiogroup" aria-labelledby="staff-accent-heading">
        {accentThemes.map((theme, index) => {
          const selected = accentTheme === theme.id;
          return (
            <button
              key={theme.id}
              ref={(element) => { buttons.current[index] = element; }}
              type="button"
              role="radio"
              aria-checked={selected}
              tabIndex={selected ? 0 : -1}
              className="ff-accent-option"
              data-accent-theme={theme.id}
              onClick={() => selectAccentTheme(theme.id as AccentTheme)}
              onKeyDown={(event) => handleKeyDown(event, index)}
            >
              <span className="ff-accent-option__preview" aria-hidden="true">
                <span className="ff-accent-option__rail"><i /></span>
                <span className="ff-accent-option__canvas">
                  <span className="ff-accent-option__topline" />
                  <span className="ff-accent-option__metric"><i /><i /><i /></span>
                  <span className="ff-accent-option__chart"><i /><i /><i /><i /></span>
                </span>
                <span className="ff-accent-option__swatch" />
              </span>
              <span className="ff-accent-option__label">
                <span>{theme.label}</span>
                <span className="ff-accent-option__selection">
                  {selected ? <><Check aria-hidden="true" /> Selected</> : "Select"}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
