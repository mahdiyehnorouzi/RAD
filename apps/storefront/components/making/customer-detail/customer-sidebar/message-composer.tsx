"use client";

import { useEffect, useRef, useState } from "react";
import type { LocaleCopy } from "@/types/locale";
import { asCopy } from "@/lib/making";
import { useLocale } from "@/components/i18n";
import type { MakingCommission } from "@/components/making/type";
import {
  linkCommissionAttachments,
  uploadCommissionAttachment,
} from "@/lib/api/commissions";
import { FileInput, TextArea } from "@rad/ui";
import "./customer-sidebar.css";

export function MessageComposer({
  onSend,
  internal = false,
  commissionId,
  onRefresh,
}: {
  onSend: (
    body: LocaleCopy,
    operationId: string,
  ) => void | MakingCommission | Promise<void | MakingCommission>;
  internal?: boolean;
  commissionId?: string;
  onRefresh?: (id: string) => Promise<void>;
}) {
  const { locale } = useLocale();
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<string | null>(null);
  const inFlight = useRef(false);
  const [files, setFiles] = useState<File[]>([]);
  const [progress, setProgress] = useState<number | null>(null);
  const [recording, setRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [recordingError, setRecordingError] = useState("");
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const abort = useRef<AbortController | null>(null);
  const uploadedIds = useRef<string[]>([]);
  const [previewUrls, setPreviewUrls] = useState<string[]>([]);
  useEffect(() => {
    const urls = files.map((file) => URL.createObjectURL(file));
    setPreviewUrls(urls);
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, [files]);
  useEffect(() => {
    if (!recording) return;
    const timer = window.setInterval(
      () => setRecordingSeconds((seconds) => seconds + 1),
      1000,
    );
    return () => window.clearInterval(timer);
  }, [recording]);
  useEffect(
    () => () => {
      abort.current?.abort();
      stream.current?.getTracks().forEach((track) => track.stop());
    },
    [],
  );
  const startRecording = async () => {
    setRecordingError("");
    if (
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      setRecordingError(
        locale === "fa"
          ? "ضبط صدا در این مرورگر پشتیبانی نمی‌شود؛ فایل صوتی را انتخاب کنید."
          : "Recording is not supported here. Choose an audio file instead.",
      );
      return;
    }
    try {
      const media = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.current = media;
      const mimeType = ["audio/webm", "audio/mp4", "audio/ogg"].find((type) =>
        MediaRecorder.isTypeSupported(type),
      );
      const active = new MediaRecorder(
        media,
        mimeType ? { mimeType } : undefined,
      );
      const chunks: BlobPart[] = [];
      active.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data);
      };
      active.onstop = () => {
        const type = (active.mimeType || "audio/webm").split(";")[0]!;
        setFiles((items) => [
          ...items,
          new File(
            [new Blob(chunks, { type })],
            `voice-${Date.now()}.${type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm"}`,
            { type },
          ),
        ]);
        media.getTracks().forEach((track) => track.stop());
        stream.current = null;
        recorder.current = null;
      };
      recorder.current = active;
      active.start();
      setRecordingSeconds(0);
      setRecording(true);
    } catch {
      setRecordingError(
        locale === "fa"
          ? "دسترسی میکروفون داده نشد. مجوز مرورگر را بررسی کنید یا فایل صوتی انتخاب کنید."
          : "Microphone permission was denied. Check browser permissions or choose an audio file.",
      );
    }
  };
  return (
    <form
      className="making-compose"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (inFlight.current) return;
        const form = event.currentTarget;
        const data = new FormData(form);
        const text = String(data.get("body") ?? "").trim();
        if (!text && files.length === 0) return;
        const operationId = pending.current ?? crypto.randomUUID();
        pending.current = operationId;
        inFlight.current = true;
        setSending(true);
        setError("");
        // Only clear the draft once the server has accepted the message -
        // a failed send must leave the typed text in place, not wipe it.
        abort.current = new AbortController();
        void Promise.resolve()
          .then(async () => {
            const uploaded = [...uploadedIds.current];
            if (files.length && commissionId && !internal) {
              for (let index = 0; index < files.length; index += 1) {
                if (uploaded[index]) continue;
                const file = files[index]!;
                uploaded[index] = await uploadCommissionAttachment(
                  commissionId,
                  file,
                  (value) =>
                    setProgress(
                      Math.round(((index + value / 100) / files.length) * 100),
                    ),
                  abort.current?.signal,
                );
                uploadedIds.current = uploaded;
              }
            }
            const result = await onSend(
              asCopy(text || (locale === "fa" ? "فایل پیوست" : "Attachment")),
              operationId,
            );
            if (uploaded.length && commissionId) {
              const returned = result as MakingCommission | undefined;
              const message =
                returned?.messages.find((item) =>
                  item.id.includes(operationId),
                ) ?? returned?.messages.at(-1);
              if (!message)
                throw new Error(
                  locale === "fa"
                    ? "شناسه پیام پیدا نشد؛ برای ارسال دوباره تلاش کنید."
                    : "Message was not returned; retry the send.",
                );
              await linkCommissionAttachments(
                commissionId,
                message.id,
                uploaded,
              );
              await onRefresh?.(commissionId);
            }
          })
          .then(() => {
            pending.current = null;
            uploadedIds.current = [];
            setFiles([]);
            form.reset();
          })
          .catch((err) =>
            setError(
              err instanceof Error && err.message
                ? err.message
                : locale === "fa"
                  ? "ارسال پیام ناموفق بود. متن پیام حفظ شده است."
                  : "Sending failed. Your message was kept.",
            ),
          )
          .finally(() => {
            inFlight.current = false;
            abort.current = null;
            setProgress(null);
            setSending(false);
          });
      }}
    >
      <label htmlFor={internal ? "internal-note" : "stage-message"}>
        {internal
          ? locale === "fa"
            ? "یادداشت داخلی (برای مشتری دیده نمی‌شود)"
            : "Internal note (invisible to the customer)"
          : locale === "fa"
            ? "پیام این مرحله"
            : "Message for this stage"}
      </label>
      <TextArea
        id={internal ? "internal-note" : "stage-message"}
        name="body"
        onChange={() => {
          pending.current = null;
        }}
        className="resize-none"
        disabled={sending}
      />
      {!internal ? (
        <div className="making-compose-media">
          {files.length ? (
            <ul>
              {files.map((file, index) => (
                <li key={`${file.name}-${index}`}>
                  {file.type.startsWith("image/") ? (
                    <span
                      role="img"
                      aria-label={file.name}
                      style={{
                        backgroundImage: `url("${previewUrls[index] ?? ""}")`,
                      }}
                    />
                  ) : null}
                  {file.type.startsWith("audio/") ? (
                    <audio controls src={previewUrls[index]} />
                  ) : null}
                  <span>
                    {file.name} · {Math.ceil(file.size / 1024)} KB
                  </span>
                  <button
                    type="button"
                    disabled={sending}
                    onClick={() => {
                      uploadedIds.current = [];
                      setFiles((items) =>
                        items.filter((_, current) => current !== index),
                      );
                    }}
                  >
                    {locale === "fa" ? "حذف" : "Remove"}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <FileInput
            label={
              locale === "fa" ? "افزودن تصویر یا فایل" : "Add image or file"
            }
            accept="image/jpeg,image/png,image/webp,audio/webm,audio/wav,audio/mpeg,audio/mp4,audio/ogg,application/pdf,text/plain"
            multiple
            disabled={sending}
            files={files}
            onClearFile={(index) => {
              uploadedIds.current = [];
              setFiles((items) =>
                items.filter((_, current) => current !== index),
              );
            }}
            onChange={(event) => {
              const selected = Array.from(event.currentTarget.files ?? []);
              uploadedIds.current = [];
              setFiles((items) => [...items, ...selected].slice(0, 8));
              event.currentTarget.value = "";
            }}
          />
          {recording ? (
            <span role="timer">
              {String(Math.floor(recordingSeconds / 60)).padStart(2, "0")}:
              {String(recordingSeconds % 60).padStart(2, "0")}
            </span>
          ) : null}
          {recording ? (
            <button
              type="button"
              onClick={() => {
                recorder.current?.stop();
                setRecording(false);
              }}
            >
              {locale === "fa" ? "پایان ضبط" : "Stop recording"}
            </button>
          ) : (
            <button
              type="button"
              disabled={sending}
              onClick={() => void startRecording()}
            >
              {locale === "fa" ? "ضبط پیام صوتی" : "Record voice message"}
            </button>
          )}
          {progress !== null ? (
            <div role="status">
              {locale === "fa" ? "بارگذاری" : "Uploading"}: {progress}%{" "}
              <button type="button" onClick={() => abort.current?.abort()}>
                {locale === "fa" ? "لغو" : "Cancel"}
              </button>
            </div>
          ) : null}
          {recordingError ? <p role="alert">{recordingError}</p> : null}
        </div>
      ) : null}
      {error ? (
        <p className="making-compose-error" role="alert">
          {error}
        </p>
      ) : null}
      <button className="button" type="submit" disabled={sending}>
        {internal
          ? locale === "fa"
            ? "ثبت یادداشت"
            : "Save note"
          : locale === "fa"
            ? "چسباندن به این مرحله"
            : "Attach to this stage"}
      </button>
    </form>
  );
}
