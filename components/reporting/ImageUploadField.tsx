"use client";

import React, { useEffect, useId, useMemo, useRef } from "react";

export const MAX_REPORT_IMAGE_BYTES = 6 * 1024 * 1024; // 6 MB
export const ALLOWED_REPORT_IMAGE_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

interface ImageUploadFieldProps {
  file: File | null;
  onChange: (file: File | null, validationError: string | null) => void;
  error?: string | null;
  disabled?: boolean;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function validateReportImageFile(file: File): string | null {
  if (file.size === 0) {
    return "Selected image file is empty.";
  }

  if (file.size > MAX_REPORT_IMAGE_BYTES) {
    return "Image exceeds the 6 MB maximum file size.";
  }

  const mime = file.type.trim().toLowerCase();
  if (
    !(ALLOWED_REPORT_IMAGE_TYPES as readonly string[]).includes(mime)
  ) {
    return "Unsupported image format. Please choose a JPEG, PNG, or WEBP image.";
  }

  return null;
}

export function ImageUploadField({
  file,
  onChange,
  error,
  disabled = false,
}: ImageUploadFieldProps) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);

  const previewUrl = useMemo(() => {
    if (!file) {
      return null;
    }
    return URL.createObjectURL(file);
  }, [file]);

  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  const handleFileSelected = (event: React.ChangeEvent<HTMLInputElement>) => {
    const selected = event.target.files?.[0] ?? null;
    // Allow re-selecting the same file after removing it.
    event.target.value = "";

    if (!selected) {
      return;
    }

    const validationError = validateReportImageFile(selected);
    if (validationError) {
      onChange(null, validationError);
      return;
    }

    onChange(selected, null);
  };

  const handleRemove = () => {
    onChange(null, null);
  };

  const handleReplace = () => {
    inputRef.current?.click();
  };

  return (
    <div className="space-y-1.5">
      <label
        htmlFor={inputId}
        className="block text-xs font-semibold text-slate-700"
      >
        Item Photo <span className="text-rose-500">*</span>
      </label>

      <input
        ref={inputRef}
        id={inputId}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        disabled={disabled}
        onChange={handleFileSelected}
        className="sr-only"
      />

      {!file || !previewUrl ? (
        <label
          htmlFor={inputId}
          className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed px-4 py-6 text-center transition-colors ${
            disabled
              ? "cursor-not-allowed border-slate-200 bg-slate-50 opacity-60"
              : error
                ? "border-rose-300 bg-rose-50/40 hover:border-rose-400"
                : "border-slate-300 bg-slate-50/70 hover:border-[#5EB5F7] hover:bg-[#F3F9FF]"
          }`}
        >
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#EAF5FE] text-[#5EB5F7]">
            <svg
              className="h-5 w-5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="17 8 12 3 7 8" />
              <line x1="12" y1="3" x2="12" y2="15" />
            </svg>
          </div>
          <span className="mt-2 text-xs font-semibold text-slate-700">
            Click to upload item photo
          </span>
          <span className="mt-0.5 text-[11px] text-slate-500">
            JPEG, PNG, or WEBP • Max 6 MB (stored privately; blurred preview
            generated)
          </span>
        </label>
      ) : (
        <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <img
              src={previewUrl}
              alt="Selected item preview"
              className="h-16 w-16 shrink-0 rounded-lg border border-slate-200 bg-white object-cover"
            />
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-slate-800">
                {file.name}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500">
                {formatFileSize(file.size)} • {file.type}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              disabled={disabled}
              onClick={handleReplace}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-60"
            >
              Replace
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={handleRemove}
              className="rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-600 transition-colors hover:bg-rose-50 disabled:opacity-60"
            >
              Remove
            </button>
          </div>
        </div>
      )}

      {error && (
        <p className="text-xs font-medium text-rose-600">{error}</p>
      )}
    </div>
  );
}
