import { type ChangeEvent, type FC, useId } from 'react';

interface ImportSectionProps {
  value: string;
  onChange: (value: string) => void;
  onPreview: () => void;
  onClear: () => void;
  loading?: boolean;
  error?: string | null;
  // The error refuses the code itself: only then is the field marked invalid and described by it. A
  // valid code whose import then fails (Chrome refuses the site, the save fails) is not refused
  codeRefused?: boolean;
  // Information about the code, which says nothing against it (an export the clipboard refused)
  notice?: string | null;
}

const ImportSection: FC<ImportSectionProps> = ({
  value,
  onChange,
  onPreview,
  onClear,
  loading = false,
  error = null,
  codeRefused = false,
  notice = null
}) => {
  const errorId = useId();
  const refused = Boolean(error) && codeRefused;
  const handleChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    onChange(event.target.value);
  };

  return (
    <div className="space-y-4">
      {/* Configuration Code Card */}
      <div className="bg-card border border-default rounded-lg p-4">
        <div className="flex items-center justify-between mb-3">
          <h5 className="text-xs font-semibold text-secondary uppercase tracking-wide">Configuration Code</h5>
          {value && (
            <button
              type="button"
              onClick={onClear}
              disabled={loading}
              className="text-xs font-medium text-tertiary hover:text-primary disabled:text-faint transition-colors focus-interactive"
            >
              Clear
            </button>
          )}
        </div>

        <textarea
          value={value}
          onChange={handleChange}
          placeholder="Paste your configuration code here..."
          rows={4}
          className="w-full resize-y min-h-[120px] px-3 py-2 text-sm border border-input rounded-lg bg-subtle text-primary placeholder:text-tertiary font-mono focus-input"
          aria-label="Encoded configuration string"
          aria-invalid={refused ? true : undefined}
          aria-describedby={refused ? errorId : undefined}
        />

        {/* An alert, which a screen reader reads as it enters the page: each Preview clears the error
            before it decodes (START_DECODE in SiteIntegrationSection), so each refusal is a new one
            (My-Prompt-Manager-b5qn). The failed import of a valid code is an alert too, which marks
            nothing */}
        {error && (
          <div id={errorId} role="alert" className="mt-3 p-3 bg-danger-subtle border border-danger rounded-lg">
            <p className="text-sm text-danger">{error}</p>
          </div>
        )}

        {/* Information, read when the screen reader is idle: never an alert, and the field neither
            invalid nor described by it */}
        {notice && (
          <div role="status" aria-live="polite" className="mt-3 p-3 bg-accent-subtle border border-accent rounded-lg">
            <p className="text-sm text-accent">{notice}</p>
          </div>
        )}

        <p className="mt-3 text-xs text-tertiary">
          Configuration codes are validated and sanitized before import to ensure security.
        </p>
      </div>

      {/* Action Buttons */}
      <div className="flex flex-col gap-3">
        <button
          type="button"
          onClick={onPreview}
          disabled={loading || !value.trim()}
          className="w-full px-4 py-2.5 bg-accent text-on-accent text-sm font-medium rounded-lg hover:bg-accent-hover transition-colors focus-primary disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {loading ? 'Validating...' : 'Preview Configuration'}
        </button>
        <button
          type="button"
          onClick={onClear}
          disabled={loading}
          className="text-sm text-secondary hover:text-primary underline transition-colors focus-interactive"
        >
          Cancel
        </button>
      </div>
    </div>
  );
};

export default ImportSection;
