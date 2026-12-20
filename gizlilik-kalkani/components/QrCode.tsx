"use client";

import { useEffect, useRef } from "react";
import QRCode from "qrcode";

type Props = {
  value: string;
  label: string;
};

export function QrCode({ value, label }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !value) return;
    QRCode.toCanvas(canvas, value, {
      errorCorrectionLevel: "M",
      margin: 2,
      width: 256,
      color: { dark: "#111111", light: "#ffffff" },
    }).catch(() => {
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    });
  }, [value]);

  return (
    <div className="qr-frame" data-testid="wg-qr">
      <canvas ref={canvasRef} width={256} height={256} aria-label={label} />
    </div>
  );
}
