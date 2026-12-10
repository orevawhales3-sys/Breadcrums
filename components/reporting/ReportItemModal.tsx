"use client";

import React, { useState } from "react";
import { HUBS, HUB_LIST } from "../../lib/hubs";
import type { HubId, ItemKind } from "../../lib/types";
import {
  ImageUploadField,
  validateReportImageFile,
} from "./ImageUploadField";

interface ReportItemModalProps {
  initialKind: ItemKind;
  initialHubId: HubId;
  sessionReady: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

interface ReportSuccessPayload {
  item_id: string;
  kind: ItemKind;
  status: string;
  public_description: string;
  preview_url: string | null;
}

const CATEGORY_OPTIONS = [
  "Electronics",
  "Accessories",
  "Bag / Backpack",
  "Wallet / ID",
  "Keys",
  "Bottle / Flask",
  "Clothing",
  "Others",
] as const;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function toLocalDateTimeInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate()
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function ReportItemModal({
  initialKind,
  initialHubId,
  sessionReady,
  onClose,
  onSuccess,
}: ReportItemModalProps) {
  const [kind, setKind] = useState<ItemKind>(initialKind);
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState<string>(CATEGORY_OPTIONS[0]);
  const [description, setDescription] = useState("");
  const [brand, setBrand] = useState("");
  const [color, setColor] = useState("");
  const [contactName, setContactName] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [hubId, setHubId] = useState<HubId>(initialHubId);
  const [zoneId, setZoneId] = useState<string>(
    HUBS[initialHubId].zones[0]?.id ?? ""
  );
  const [occurredAt, setOccurredAt] = useState<string>(() =>
    toLocalDateTimeInputValue(new Date())
  );
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [successResult, setSuccessResult] =
    useState<ReportSuccessPayload | null>(null);

  const availableZones = HUBS[hubId].zones;

  const handleHubChange = (nextHubId: HubId) => {
    setHubId(nextHubId);
    setZoneId(HUBS[nextHubId].zones[0]?.id ?? "");
  };

  const resetForAnother = () => {
    setTitle("");
    setDescription("");
    setBrand("");
    setColor("");
    setImageFile(null);
    setImageError(null);
    setSubmitError(null);
    setSuccessResult(null);
    setOccurredAt(toLocalDateTimeInputValue(new Date()));
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) {
      return;
    }

    setSubmitError(null);

    const trimmedTitle = title.trim();
    const trimmedCategory = category.trim();
    const trimmedDescription = description.trim();
    const trimmedBrand = brand.trim();
    const trimmedColor = color.trim();
    const trimmedContactName = contactName.trim();
    const trimmedContactEmail = contactEmail.trim();

    if (!trimmedTitle || trimmedTitle.length > 160) {
      setSubmitError("Item title is required (maximum 160 characters).");
      return;
    }

    if (!trimmedCategory || trimmedCategory.length > 80) {
      setSubmitError("Category is required (maximum 80 characters).");
      return;
    }

    if (!trimmedDescription || trimmedDescription.length > 2000) {
      setSubmitError("Description is required (maximum 2000 characters).");
      return;
    }

    if (trimmedBrand.length > 80) {
      setSubmitError("Brand must be at most 80 characters.");
      return;
    }

    if (trimmedColor.length > 80) {
      setSubmitError("Color must be at most 80 characters.");
      return;
    }

    if (!trimmedContactName || trimmedContactName.length > 120) {
      setSubmitError("Your name is required (maximum 120 characters).");
      return;
    }

    if (
      !trimmedContactEmail ||
      trimmedContactEmail.length > 254 ||
      !EMAIL_PATTERN.test(trimmedContactEmail)
    ) {
      setSubmitError("Please enter a valid contact email address.");
      return;
    }

    if (!zoneId) {
      setSubmitError("Please select a zone within the chosen hub.");
      return;
    }

    const parsedDate = new Date(occurredAt);
    if (!Number.isFinite(parsedDate.getTime())) {
      setSubmitError("Please provide a valid date and time.");
      return;
    }

    if (parsedDate.getTime() > Date.now() + 5 * 60 * 1000) {
      setSubmitError("Date and time cannot be in the future.");
      return;
    }

    if (!imageFile) {
      setImageError("Please upload an item photograph (JPEG, PNG, or WEBP).");
      return;
    }

    const fileValidationError = validateReportImageFile(imageFile);
    if (fileValidationError) {
      setImageError(fileValidationError);
      return;
    }

    setSubmitting(true);

    try {
      const formData = new FormData();
      formData.append("kind", kind);
      formData.append("title", trimmedTitle);
      formData.append("description", trimmedDescription);
      formData.append("category", trimmedCategory);
      formData.append("hub_id", hubId);
      formData.append("zone_id", zoneId);
      formData.append("occurred_at", parsedDate.toISOString());
      formData.append("contact_name", trimmedContactName);
      formData.append("contact_email", trimmedContactEmail);
      if (trimmedBrand) {
        formData.append("brand", trimmedBrand);
      }
      if (trimmedColor) {
        formData.append("color", trimmedColor);
      }
      formData.append("image", imageFile);

      const response = await fetch("/api/items/report", {
        method: "POST",
        credentials: "same-origin",
        body: formData,
      });

      const payload = (await response.json().catch(() => null)) as
        | {
            success?: boolean;
            item_id?: string;
            kind?: ItemKind;
            status?: string;
            public_description?: string;
            preview_url?: string | null;
            error?: { code?: string; message?: string };
          }
        | null;

      if (!response.ok || !payload?.success || !payload.item_id) {
        const message =
          payload?.error?.message ??
          `Failed to submit report (HTTP ${response.status}).`;
        setSubmitError(message);
        setSubmitting(false);
        return;
      }

      setSuccessResult({
        item_id: payload.item_id,
        kind: payload.kind ?? kind,
        status: payload.status ?? "active",
        public_description: payload.public_description ?? trimmedDescription,
        preview_url: payload.preview_url ?? null,
      });
      onSuccess();
    } catch {
      setSubmitError(
        "Network error while submitting your report. Please try again."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="report-item-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[1px]"
    >
      <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-xl">
        {/* Modal Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-100 bg-white px-6 py-4">
          <div>
            <h2
              id="report-item-modal-title"
              className="text-lg font-bold text-slate-900"
            >
              {kind === "found" ? "Report Found Item" : "Report Lost Item"}
            </h2>
            <p className="text-xs text-slate-500">
              Submit item details and a photo. Private originals and contact
              details are never exposed publicly.
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close reporting modal"
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 disabled:opacity-50"
          >
            <svg
              className="h-5 w-5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        {successResult ? (
          <div className="space-y-4 p-6">
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4">
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                  <svg
                    className="h-5 w-5"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                  >
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="text-sm font-bold text-emerald-900">
                    Report Submitted Successfully
                  </h3>
                  <p className="mt-0.5 text-xs text-emerald-800">
                    Your {successResult.kind} item report is now{" "}
                    <span className="font-semibold">{successResult.status}</span>{" "}
                    and visible in your dashboard.
                  </p>
                  <div className="mt-3 rounded-xl border border-emerald-200/80 bg-white px-3 py-2 text-xs text-slate-700">
                    <span className="font-semibold text-slate-500">
                      Item ID:{" "}
                    </span>
                    <code className="font-mono font-semibold text-slate-900">
                      {successResult.item_id}
                    </code>
                  </div>
                </div>
              </div>
            </div>

            {successResult.preview_url && (
              <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                <img
                  src={successResult.preview_url}
                  alt="Blurred public preview"
                  className="h-14 w-14 rounded-lg border border-slate-200 bg-white object-cover"
                />
                <div className="text-xs text-slate-600">
                  <div className="font-semibold text-slate-800">
                    Public Blurred Preview Generated
                  </div>
                  <div className="mt-0.5">
                    The original photo is stored securely in private storage.
                  </div>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-slate-100 pt-4">
              <button
                type="button"
                onClick={resetForAnother}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Report Another
              </button>
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl bg-[#5EB5F7] px-4 py-2 text-xs font-semibold text-white hover:bg-[#49A7F0]"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4 p-6">
            {submitError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700">
                {submitError}
              </div>
            )}

            {/* Kind Switcher */}
            <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-100/80 p-1">
              {(["found", "lost"] as const).map((option) => {
                const active = kind === option;
                return (
                  <button
                    key={option}
                    type="button"
                    disabled={submitting}
                    onClick={() => setKind(option)}
                    className={`rounded-lg py-2 text-xs font-semibold transition-colors ${
                      active
                        ? "bg-[#5EB5F7] text-white shadow-xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    {option === "found"
                      ? "I Found Something"
                      : "I Lost Something"}
                  </button>
                );
              })}
            </div>

            {/* Title & Category */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="report-title"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Item Title <span className="text-rose-500">*</span>
                </label>
                <input
                  id="report-title"
                  type="text"
                  required
                  maxLength={160}
                  disabled={submitting}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g., Black Wireless Headphones"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#5EB5F7] focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="report-category"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Category <span className="text-rose-500">*</span>
                </label>
                <select
                  id="report-category"
                  disabled={submitting}
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#5EB5F7] focus:outline-none"
                >
                  {CATEGORY_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Description */}
            <div className="space-y-1.5">
              <label
                htmlFor="report-description"
                className="block text-xs font-semibold text-slate-700"
              >
                Public Description <span className="text-rose-500">*</span>
              </label>
              <textarea
                id="report-description"
                required
                rows={3}
                maxLength={2000}
                disabled={submitting}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Describe the item generally without revealing secret identifying marks."
                className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#5EB5F7] focus:outline-none"
              />
            </div>

            {/* Optional Brand & Color */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="report-brand"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Brand{" "}
                  <span className="font-normal text-slate-400">(optional)</span>
                </label>
                <input
                  id="report-brand"
                  type="text"
                  maxLength={80}
                  disabled={submitting}
                  value={brand}
                  onChange={(e) => setBrand(e.target.value)}
                  placeholder="e.g., Sony, Apple"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#5EB5F7] focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="report-color"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Color{" "}
                  <span className="font-normal text-slate-400">(optional)</span>
                </label>
                <input
                  id="report-color"
                  type="text"
                  maxLength={80}
                  disabled={submitting}
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                  placeholder="e.g., Matte Black, Navy"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#5EB5F7] focus:outline-none"
                />
              </div>
            </div>

            {/* Private Contact Details */}
            <div className="grid grid-cols-1 gap-4 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="report-contact-name"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Your Name <span className="text-rose-500">*</span>
                </label>
                <input
                  id="report-contact-name"
                  type="text"
                  required
                  maxLength={120}
                  disabled={submitting}
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  placeholder="Stored privately for handover"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#5EB5F7] focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="report-contact-email"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Contact Email <span className="text-rose-500">*</span>
                </label>
                <input
                  id="report-contact-email"
                  type="email"
                  required
                  maxLength={254}
                  disabled={submitting}
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                  placeholder="name@example.com (never public)"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#5EB5F7] focus:outline-none"
                />
              </div>
            </div>

            {/* Hub, Zone & Date/Time */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="report-hub"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Hub <span className="text-rose-500">*</span>
                </label>
                <select
                  id="report-hub"
                  disabled={submitting}
                  value={hubId}
                  onChange={(e) => handleHubChange(e.target.value as HubId)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#5EB5F7] focus:outline-none"
                >
                  {HUB_LIST.map((hub) => (
                    <option key={hub.id} value={hub.id}>
                      {hub.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="report-zone"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Zone <span className="text-rose-500">*</span>
                </label>
                <select
                  id="report-zone"
                  disabled={submitting}
                  value={zoneId}
                  onChange={(e) => setZoneId(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#5EB5F7] focus:outline-none"
                >
                  {availableZones.map((zone) => (
                    <option key={zone.id} value={zone.id}>
                      {zone.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="report-occurred-at"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Date &amp; Time <span className="text-rose-500">*</span>
                </label>
                <input
                  id="report-occurred-at"
                  type="datetime-local"
                  required
                  disabled={submitting}
                  value={occurredAt}
                  onChange={(e) => setOccurredAt(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#5EB5F7] focus:outline-none"
                />
              </div>
            </div>

            {/* Image Upload */}
            <ImageUploadField
              file={imageFile}
              error={imageError}
              disabled={submitting}
              onChange={(file, err) => {
                setImageFile(file);
                setImageError(err);
              }}
            />

            {/* Footer Actions */}
            <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-slate-100 pt-4">
              <button
                type="button"
                disabled={submitting}
                onClick={onClose}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || !sessionReady}
                className="inline-flex items-center gap-2 rounded-xl bg-[#5EB5F7] px-5 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#49A7F0] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {!sessionReady
                  ? "Initializing guest session..."
                  : submitting
                    ? "Submitting Report..."
                    : "Submit Report"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
