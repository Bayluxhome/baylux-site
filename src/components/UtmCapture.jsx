"use client";
import { useEffect } from "react";
import { captureUtm } from "@/lib/utm";

// Запоминает метки первого захода (lib/utm.js). Ничего не показывает и никуда не отправляет.
export default function UtmCapture() {
  useEffect(() => { captureUtm(); }, []);
  return null;
}
