import React, { type ReactNode, useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { useI18n } from "@/i18n";
import {
  deleteCustomCaptionStyle,
  loadCustomCaptionStyles,
  saveCustomCaptionStyle,
  type CaptionTypographyStyle,
  type CustomCaptionStyle,
} from "@/features/subtitles/customCaptionStyles";

interface CustomCaptionStylesProps {
  typography: CaptionTypographyStyle;
  children?: ReactNode;
  onApply: (style: CaptionTypographyStyle) => void;
  onSaved: () => void;
}

export const CustomCaptionStyles: React.FC<CustomCaptionStylesProps> = ({
  typography,
  children,
  onApply,
  onSaved,
}) => {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [styles, setStyles] = useState<CustomCaptionStyle[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;
    void loadCustomCaptionStyles()
      .then((savedStyles) => {
        if (isMounted) setStyles(savedStyles);
      })
      .finally(() => {
        if (isMounted) setIsLoading(false);
      });
    return () => {
      isMounted = false;
    };
  }, []);

  const handleSave = async () => {
    if (!name.trim()) {
      setError(t("captions.design.nameRequired"));
      setStatus(null);
      return;
    }
    try {
      setStyles(await saveCustomCaptionStyle(name, typography));
      setName("");
      setError(null);
      setStatus(t("captions.design.savedStatus"));
      onSaved();
    } catch {
      setError(t("captions.design.saveFailed"));
      setStatus(null);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      setStyles(await deleteCustomCaptionStyle(id));
      setError(null);
      setStatus(null);
    } catch {
      setError(t("captions.design.deleteFailed"));
      setStatus(null);
    }
  };

  return (
    <section className="space-y-3">
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void handleSave();
        }}
      >
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          aria-label={t("captions.design.nameLabel")}
          placeholder={t("captions.design.namePlaceholder")}
          maxLength={80}
          className="min-w-0 flex-1 rounded-md border border-border-default bg-background px-2 py-1.5 text-xs text-text-primary placeholder:text-text-muted"
        />
        <button
          type="submit"
          disabled={!name.trim()}
          className="shrink-0 rounded-md bg-accent-primary px-3 py-1.5 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
        >
          {t("captions.design.save")}
        </button>
      </form>

      {error && (
        <p role="alert" className="text-[11px] text-status-error">
          {error}
        </p>
      )}
      {status && (
        <p role="status" className="text-[11px] text-text-muted">
          {status}
        </p>
      )}

      {children}

      <div>
        <h3 className="text-sm font-semibold text-text-primary">
          {t("captions.design.savedTitle")}
        </h3>
        <p className="mt-1 text-[11px] text-text-muted">
          {t("captions.design.localOnly")}
        </p>
      </div>

      {isLoading ? null : styles.length === 0 ? (
        <div className="rounded-md border border-dashed border-border-default px-3 py-5 text-center text-xs text-text-muted">
          {t("captions.design.empty")}
        </div>
      ) : (
        <ul className="space-y-1.5">
          {styles.map((style) => (
            <li
              key={style.id}
              className="flex items-center gap-2 rounded-md border border-border-default bg-background/50 px-2 py-1.5"
            >
              <span className="min-w-0 flex-1 truncate text-xs font-medium text-text-primary">
                {style.name}
              </span>
              <button
                type="button"
                onClick={() => onApply(style.typography)}
                className="rounded border border-accent-primary/50 px-2 py-1 text-[11px] font-semibold text-accent-primary hover:bg-accent-primary/10"
              >
                {t("captions.design.apply")}
              </button>
              <button
                type="button"
                onClick={() => void handleDelete(style.id)}
                aria-label={t("captions.design.deleteLabel", { name: style.name })}
                className="rounded p-1 text-text-muted hover:bg-surface-hover hover:text-destructive"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};
