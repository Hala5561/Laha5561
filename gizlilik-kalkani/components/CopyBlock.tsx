"use client";

import { useState } from "react";

type Props = {
  title: string;
  value: string;
  filename?: string;
  testId?: string;
  downloadLabel?: string;
};

export function downloadText(filename: string, value: string) {
  const blob = new Blob([value], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function CopyBlock({
  title,
  value,
  filename,
  testId,
  downloadLabel = "İndir",
}: Props) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }

  return (
    <section className="card p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-bold">{title}</h3>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-secondary" onClick={copy}>
            {copied ? "Kopyalandı" : "Kopyala"}
          </button>
          {filename ? (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => downloadText(filename, value)}
            >
              {downloadLabel}
            </button>
          ) : null}
        </div>
      </div>
      <pre className="pre" data-testid={testId}>
        {value}
      </pre>
    </section>
  );
}
