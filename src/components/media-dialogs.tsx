"use client";
import { translateUi } from "@/lib/localization";

import { optimizeCanvasToAttachment, optimizeImageFile } from "@/lib/document-processor";
import { getSecureLanHint } from "@/lib/local-audio";
import type { AttachmentItem } from "@/lib/types";
import { useCallback, useEffect, useId, useRef, useState, type ChangeEvent } from "react";
import { CameraIcon, CloseIcon, DownloadIcon, RefreshIcon } from "./icons";

function attachBackdropLightDismiss(dialog: HTMLDialogElement) {
  if ("closedBy" in HTMLDialogElement.prototype) return () => {};
  let pressedOutside = false;
  const isOutside = (e: PointerEvent) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  const onDown = (e: PointerEvent) => {
    pressedOutside = isOutside(e);
  };
  const onUp = (e: PointerEvent) => {
    if (pressedOutside && isOutside(e)) dialog.close();
    pressedOutside = false;
  };
  dialog.addEventListener("pointerdown", onDown);
  dialog.addEventListener("pointerup", onUp);
  return () => {
    dialog.removeEventListener("pointerdown", onDown);
    dialog.removeEventListener("pointerup", onUp);
  };
}

interface ImageLightboxDialogProps {
  image: AttachmentItem | null;
  onClose: () => void;
}

export function ImageLightboxDialog({ image, onClose }: ImageLightboxDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (image && !dialog.open) {
      dialog.showModal();
    } else if (!image && dialog.open) {
      dialog.close();
    }
  }, [image]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const handleClose = () => {
      dialog.returnValue = "";
      setZoomed(false);
      onClose();
    };
    dialog.addEventListener("close", handleClose);
    const cleanupBackdrop = attachBackdropLightDismiss(dialog);
    return () => {
      dialog.removeEventListener("close", handleClose);
      cleanupBackdrop();
    };
  }, [onClose]);

  return (
    <dialog
      ref={dialogRef}
      className="ws-dialog ws-dialog--media"
      aria-labelledby={titleId}
      {...({ closedby: "any" } as Record<string, string>)}
    >
      <div className="ws-dialog__head">
        <div>
          <h2 id={titleId} style={{ fontSize: "14px", fontWeight: 650 }}>
            {image?.name ?? "Pratinjau Gambar"}
          </h2>
          {image?.metaLabel && (
            <span style={{ fontSize: "11.5px", color: "var(--text-muted)" }}>
              {image.metaLabel}
              {image.size ? ` · ${Math.max(1, Math.round(image.size / 1024))} KB` : ""}
            </span>
          )}
        </div>
        <div style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
          <button
            type="button"
            className={`ws-btn-ghost-xs ${zoomed ? "ws-btn-ghost-xs--active" : ""}`}
            onClick={() => setZoomed((z) => !z)}
          >
            {zoomed ? "1x Fit" : "2x Zoom"}
          </button>
          {image?.dataUrl && (
            <a
              href={image.dataUrl}
              download={image.name || "gambar.jpg"}
              className="ws-icon-btn"
              aria-label={translateUi("Unduh gambar")}
            >
              <DownloadIcon size={15} />
            </a>
          )}
          <button
            type="button"
            className="ws-icon-btn"
            aria-label={translateUi("Tutup pratinjau gambar")}
            onClick={onClose}
          >
            <CloseIcon size={16} />
          </button>
        </div>
      </div>
      <div className="ws-lightbox-body" style={{ overflow: zoomed ? "auto" : "hidden" }}>
        {image?.dataUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={image.dataUrl}
            alt={image.name}
            className="ws-lightbox-img"
            style={
              zoomed
                ? { maxWidth: "none", maxHeight: "none", width: "160%", cursor: "zoom-out" }
                : { cursor: "zoom-in" }
            }
            onClick={() => setZoomed((z) => !z)}
          />
        )}
      </div>
    </dialog>
  );
}

interface CameraCaptureDialogProps {
  open: boolean;
  onClose: () => void;
  onCapture: (attachment: AttachmentItem) => void;
}

export function CameraCaptureDialog({ open, onClose, onCapture }: CameraCaptureDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const fallbackInputRef = useRef<HTMLInputElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const titleId = useId();
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [isReady, setIsReady] = useState(false);
  const [isInitializing, setIsInitializing] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);
  const [retryToken, setRetryToken] = useState(0);
  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [capturePreset, setCapturePreset] = useState<"standard" | "document-ocr">("standard");

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (!dialog.open) dialog.showModal();
      let cancelled = false;
      void (async () => {
        setIsInitializing(true);
        setCameraError(null);
        setIsReady(false);
        try {
          if (!navigator.mediaDevices?.getUserMedia) {
            throw new Error(
              getSecureLanHint() ?? "Browser tidak mendukung akses kamera lokal.",
            );
          }
          const stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode, width: { ideal: 1600 }, height: { ideal: 900 } },
            audio: false,
          });
          if (cancelled) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          streamRef.current = stream;
          if (videoRef.current) {
            videoRef.current.srcObject = stream;
            await videoRef.current.play();
          }
          setCameraError(null);
          setIsReady(true);
        } catch (err) {
          if (cancelled) return;
          setIsReady(false);
          setCameraError(
            err instanceof Error
              ? err.message
              : "Gagal membuka kamera. Periksa izin kamera browser.",
          );
        } finally {
          if (!cancelled) setIsInitializing(false);
        }
      })();
      return () => {
        cancelled = true;
        stopCamera();
      };
    } else if (dialog.open) {
      stopCamera();
      dialog.close();
    }
  }, [open, retryToken, facingMode, stopCamera]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const handleClose = () => {
      dialog.returnValue = "";
      stopCamera();
      setIsReady(false);
      setIsInitializing(false);
      setIsCapturing(false);
      setCameraError(null);
      onClose();
    };
    dialog.addEventListener("close", handleClose);
    const cleanupBackdrop = attachBackdropLightDismiss(dialog);
    return () => {
      dialog.removeEventListener("close", handleClose);
      cleanupBackdrop();
    };
  }, [onClose, stopCamera]);

  const handleCapture = async () => {
    if (isCapturing) return;
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) return;

    setIsCapturing(true);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

      const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      const attachment = optimizeCanvasToAttachment(canvas, `kamera-${timestamp}.jpg`, {
        preset: capturePreset,
      });
      onCapture(attachment);
      onClose();
    } catch (err) {
      setCameraError(err instanceof Error ? err.message : "Gagal memproses foto kamera.");
    } finally {
      setIsCapturing(false);
    }
  };

  const handleFallbackImage = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = "";
    if (!file || isCapturing) return;

    setIsCapturing(true);
    try {
      const attachment = await optimizeImageFile(file, file.name || "kamera.jpg");
      onCapture(attachment);
      onClose();
    } catch (err) {
      setCameraError(err instanceof Error ? err.message : "Gagal memproses foto kamera.");
    } finally {
      setIsCapturing(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="ws-dialog ws-dialog--media"
      aria-labelledby={titleId}
      {...({ closedby: "any" } as Record<string, string>)}
    >
      <div className="ws-dialog__head">
        <div>
          <h2 id={titleId} style={{ fontSize: "14px", fontWeight: 650 }}>
            {translateUi("Ambil Foto untuk Analisis Vision LiteRT-LM")}</h2>
          <span style={{ fontSize: "11.5px", color: "var(--text-muted)" }}>
            {translateUi("100% lokal di perangkat — cocok untuk OCR dokumen, papan tulis, atau objek nyata")}</span>
        </div>
        <button
          type="button"
          className="ws-icon-btn"
          aria-label={translateUi("Tutup kamera")}
          onClick={onClose}
        >
          <CloseIcon size={16} />
        </button>
      </div>

      <input
        ref={fallbackInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(event) => void handleFallbackImage(event)}
      />

      <div className="ws-camera-body" style={{ position: "relative", minHeight: "240px" }}>
        {cameraError ? (
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "10px" }}>
            <div className="ws-alert" role="alert">
              <span>{cameraError}</span>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: "8px" }}>
              <button
                type="button"
                className="ws-btn-outline"
                onClick={() => {
                  stopCamera();
                  fallbackInputRef.current?.click();
                }}
              >
                {translateUi("Ambil lewat kamera perangkat")}</button>
              <button
                type="button"
                className="ws-btn-outline"
                onClick={() => setRetryToken((t) => t + 1)}
              >
                {translateUi("Coba Lagi")}</button>
            </div>
          </div>
        ) : (
          <>
            {isInitializing && (
              <div className="ws-genui-loading" role="status" style={{ position: "absolute", color: "#fff" }}>
                <span className="ws-pulse-dot" />
                <span>{translateUi("Menginisialisasi kamera...")}</span>
              </div>
            )}
            <video ref={videoRef} playsInline muted className="ws-camera-video" />
          </>
        )}
      </div>

      <div className="ws-dialog__foot" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: "8px" }}>
        <div style={{ display: "inline-flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
          <button
            type="button"
            className="ws-btn-outline"
            title={translateUi("Ganti kamera depan / belakang")}
            onClick={() => setFacingMode((m) => (m === "environment" ? "user" : "environment"))}
          >
            <RefreshIcon size={13} />
            <span>{facingMode === "environment" ? "Belakang" : "Depan"}</span>
          </button>
          <div className="ws-segmented" role="group" aria-label={translateUi("Preset tangkapan")}>
            <button
              type="button"
              className={`ws-segmented__btn ${capturePreset === "standard" ? "ws-segmented__btn--active" : ""}`}
              style={{ minHeight: "26px", padding: "0 10px", fontSize: "11.5px" }}
              onClick={() => setCapturePreset("standard")}
            >
              {translateUi("Foto")}</button>
            <button
              type="button"
              className={`ws-segmented__btn ${capturePreset === "document-ocr" ? "ws-segmented__btn--active" : ""}`}
              style={{ minHeight: "26px", padding: "0 10px", fontSize: "11.5px" }}
              onClick={() => setCapturePreset("document-ocr")}
            >
              {translateUi("Dokumen OCR")}</button>
          </div>
        </div>
        <div style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
          <button type="button" className="ws-btn-outline" onClick={onClose}>
            {translateUi("Batal")}</button>
          <button
            type="button"
            className="ws-btn-primary"
            disabled={!isReady || Boolean(cameraError) || isCapturing}
            onClick={() => void handleCapture()}
          >
            <CameraIcon size={15} />
            <span>{isCapturing ? "Memproses..." : "Ambil & Lampirkan"}</span>
          </button>
        </div>
      </div>
    </dialog>
  );
}
