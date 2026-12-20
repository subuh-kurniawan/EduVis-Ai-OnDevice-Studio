"use client";

import { copyTextToClipboard } from "@/lib/clipboard";
import { useDialogBackdropDismiss } from "@/lib/dialog-dismiss";
import { translateUi } from "@/lib/localization";
import QRCode from "qrcode";
import { useEffect, useId, useRef, useState } from "react";
import { CheckIcon, CloseIcon, CopyIcon, QrCodeIcon } from "./icons";

interface LanQrCodeProps {
  url: string;
  size?: number;
}

/**
 * Renders an offline-generated QR code image for a LAN sharing URL.
 */
export function LanQrCode({ url, size = 152 }: LanQrCodeProps) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(url, {
      width: size,
      margin: 1,
      errorCorrectionLevel: "M",
      color: {
        dark: "#0f172a",
        light: "#ffffff",
      },
    })
      .then((generated) => {
        if (active) setDataUrl(generated);
      })
      .catch(() => {
        if (active) setDataUrl(null);
      });
    return () => {
      active = false;
    };
  }, [url, size]);

  if (!dataUrl) {
    return null;
  }

  return (
    <div
      style={{
        display: "flex",
        justifyContent: "center",
        padding: "10px",
        borderRadius: "10px",
        background: "#ffffff",
        border: "1px solid var(--border-subtle)",
        alignSelf: "center",
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={dataUrl}
        alt={`QR Code ${url}`}
        width={size}
        height={size}
        style={{ display: "block", borderRadius: "4px" }}
      />
    </div>
  );
}

interface NetworkInfoResponse {
  hostname: string;
  httpPort: number;
  httpsPort: number;
  httpsActive: boolean;
  addresses: Array<{ interfaceName: string; ip: string; httpUrl: string; httpsUrl: string }>;
}

interface LanShareDialogProps {
  open: boolean;
  onClose: () => void;
}

/**
 * Modal dialog displaying HTTPS LAN sharing URLs and scannable QR codes.
 */
export function LanShareDialog({ open, onClose }: LanShareDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const backdropDismiss = useDialogBackdropDismiss(ref, onClose);
  const [networkInfo, setNetworkInfo] = useState<NetworkInfoResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    fetch("/api/network", { cache: "no-store" })
      .then((res) => (res.ok ? (res.json() as Promise<NetworkInfoResponse>) : null))
      .then((data) => {
        if (active) setNetworkInfo(data);
      })
      .catch(() => {
        if (active) setNetworkInfo(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open]);

  return (
    <dialog
      ref={ref}
      className="ws-dialog ws-dialog--sm"
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onPointerDown={backdropDismiss.onPointerDown}
      onPointerUp={backdropDismiss.onPointerUp}
    >
      <div className="ws-dialog__head">
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <QrCodeIcon size={16} />
          <h2 id={titleId} style={{ fontSize: "14px", fontWeight: 650 }}>
            {translateUi("Berbagi Jaringan Wi-Fi / LAN")}
          </h2>
        </div>
        <button
          type="button"
          className="ws-icon-btn"
          aria-label={translateUi("Tutup")}
          onClick={onClose}
        >
          <CloseIcon size={16} />
        </button>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: "12px", padding: "14px 16px" }}>
        {loading ? (
          <p style={{ fontSize: "13px", color: "var(--text-secondary)" }}>
            {translateUi("Memeriksa antarmuka jaringan...")}
          </p>
        ) : networkInfo && networkInfo.addresses.length > 0 ? (
          <>
            <p style={{ fontSize: "12.5px", color: "var(--text-secondary)", margin: 0 }}>
              {translateUi("Pindai QR dari HP, iPad, atau laptop di Wi-Fi yang sama (")}
              {networkInfo.hostname}
              {translateUi("):")}
            </p>
            {networkInfo.addresses.map((addr) => (
              <div
                key={`${addr.interfaceName}-${addr.ip}`}
                style={{
                  padding: "10px 12px",
                  borderRadius: "var(--radius-sm)",
                  background: "var(--bg-surface-2)",
                  border: "1px solid var(--border-subtle)",
                  display: "flex",
                  flexDirection: "column",
                  gap: "8px",
                }}
              >
                <div className="ws-field__row">
                  <span style={{ fontSize: "11.5px", color: "var(--text-muted)" }}>
                    {addr.interfaceName} · {networkInfo.httpsActive ? "HTTPS Aktif (Kamera/Mic)" : "HTTPS belum aktif"}
                  </span>
                  <button
                    type="button"
                    className="ws-btn-ghost-xs"
                    disabled={!networkInfo.httpsActive}
                    onClick={async () => {
                      if (await copyTextToClipboard(addr.httpsUrl)) {
                        setCopiedUrl(addr.httpsUrl);
                        setTimeout(() => setCopiedUrl(null), 1600);
                      }
                    }}
                  >
                    {copiedUrl === addr.httpsUrl ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
                    <span>{copiedUrl === addr.httpsUrl ? "Tersalin" : "Salin"}</span>
                  </button>
                </div>

                {networkInfo.httpsActive ? (
                  <>
                    <LanQrCode url={addr.httpsUrl} size={184} />
                    <code
                      style={{
                        fontSize: "12px",
                        fontFamily: "var(--font-mono)",
                        wordBreak: "break-all",
                        textAlign: "center",
                      }}
                    >
                      {addr.httpsUrl}
                    </code>
                  </>
                ) : (
                  <span style={{ fontSize: "12px", color: "var(--text-muted)" }}>
                    {translateUi(
                      "HTTPS LAN belum aktif; tautan tidak dapat disalin. Jalankan aplikasi dalam mode berbagi LAN untuk mengaktifkan port HTTPS.",
                    )}
                  </span>
                )}
              </div>
            ))}
          </>
        ) : (
          <p style={{ fontSize: "12.5px", color: "var(--text-muted)", margin: 0 }}>
            {translateUi("Tidak ada antarmuka Wi-Fi/LAN aktif terdeteksi.")}
          </p>
        )}
      </div>
    </dialog>
  );
}
