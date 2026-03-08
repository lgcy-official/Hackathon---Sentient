"use client";

import { useEffect, useRef, useState, useImperativeHandle, forwardRef } from "react";
import ObjectDetectionOverlay from "@/components/ObjectDetectionOverlay";

export interface WebcamFeedRef {
    captureFrame: () => string | null;
    captureClip: (durationMs?: number) => Promise<string | null>;
}

interface WebcamFeedProps {
    onCameraReady?: () => void;
    detectionEnabled?: boolean;
}

const WebcamFeed = forwardRef<WebcamFeedRef, WebcamFeedProps>(({ onCameraReady, detectionEnabled = false }, ref) => {
    const videoRef = useRef<HTMLVideoElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [hasPermission, setHasPermission] = useState<boolean | null>(null);

    useEffect(() => {
        async function setupCamera() {
            try {
                const stream = await navigator.mediaDevices.getUserMedia({
                    video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } },
                });
                if (videoRef.current) {
                    videoRef.current.srcObject = stream;
                    setHasPermission(true);
                    onCameraReady && onCameraReady();
                }
            } catch (err) {
                console.error("Error accessing webcam:", err);
                setHasPermission(false);
            }
        }
        setupCamera();
        return () => {
            if (videoRef.current && videoRef.current.srcObject) {
                const stream = videoRef.current.srcObject as MediaStream;
                stream.getTracks().forEach((track) => track.stop());
            }
        };
    }, [onCameraReady]);

    const blobToDataUrl = (blob: Blob): Promise<string> =>
        new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => resolve(String(reader.result || ""));
            reader.onerror = () => reject(new Error("Failed to convert clip to data URL."));
            reader.readAsDataURL(blob);
        });

    useImperativeHandle(ref, () => ({
        captureFrame: () => {
            if (videoRef.current && canvasRef.current) {
                const video = videoRef.current;
                const canvas = canvasRef.current;
                canvas.width = video.videoWidth;
                canvas.height = video.videoHeight;
                const ctx = canvas.getContext("2d");
                if (ctx) {
                    // Flip horizontally to match the mirrored display
                    ctx.translate(canvas.width, 0);
                    ctx.scale(-1, 1);
                    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                    return canvas.toDataURL("image/jpeg", 0.85);
                }
            }
            return null;
        },
        captureClip: async (durationMs = 1800) => {
            const video = videoRef.current;
            const stream = video?.srcObject as MediaStream | null;
            if (!video || !stream) return null;
            if (typeof MediaRecorder === "undefined") return null;

            const mimeCandidates = [
                "video/webm;codecs=vp9",
                "video/webm;codecs=vp8",
                "video/webm",
            ];
            const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || "";

            try {
                const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
                const chunks: BlobPart[] = [];

                return await new Promise<string | null>((resolve) => {
                    recorder.ondataavailable = (event: BlobEvent) => {
                        if (event.data && event.data.size > 0) chunks.push(event.data);
                    };

                    recorder.onerror = () => resolve(null);

                    recorder.onstop = async () => {
                        try {
                            if (!chunks.length) return resolve(null);
                            const blob = new Blob(chunks, { type: mimeType || "video/webm" });
                            const dataUrl = await blobToDataUrl(blob);
                            resolve(dataUrl);
                        } catch {
                            resolve(null);
                        }
                    };

                    recorder.start();
                    setTimeout(() => {
                        if (recorder.state !== "inactive") recorder.stop();
                    }, Math.max(500, durationMs));
                });
            } catch (err) {
                console.error("captureClip error:", err);
                return null;
            }
        },
    }));

    if (hasPermission === false) {
        return (
            <div className="w-full h-full bg-neutral-900 rounded-3xl flex items-center justify-center text-red-400 border border-neutral-800">
                <p className="font-medium">Camera access denied. Please allow camera permissions.</p>
            </div>
        );
    }

    return (
        <div className="relative w-full h-full rounded-3xl overflow-hidden bg-neutral-900 shadow-2xl ring-1 ring-white/10">
            {hasPermission === null && (
                <div className="absolute inset-0 flex items-center justify-center bg-neutral-900 z-10">
                    <div className="w-8 h-8 border-4 border-indigo-500 border-t-transparent rounded-full animate-spin"></div>
                </div>
            )}

            <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-cover scale-x-[-1]"
                style={{ opacity: hasPermission ? 1 : 0 }}
            />

            {/* Hidden canvas for frame capture */}
            <canvas ref={canvasRef} className="hidden" />

            {/* Vignette overlay */}
            <div className="absolute inset-0 pointer-events-none rounded-3xl shadow-[inset_0_0_80px_rgba(0,0,0,0.5)]" />

            {/* Live recording chip */}
            {hasPermission && (
                <div className="absolute top-4 left-4 z-20 flex items-center gap-2 bg-black/40 backdrop-blur-md px-3 py-1.5 rounded-full border border-white/10">
                    <div className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse"></div>
                    <span className="text-xs font-semibold text-white tracking-wide uppercase">Live Vision</span>
                </div>
            )}

            {/* Object Detection Overlay */}
            {hasPermission && (
                <ObjectDetectionOverlay
                    videoRef={videoRef}
                    isActive={detectionEnabled}
                />
            )}
        </div>
    );
});

WebcamFeed.displayName = "WebcamFeed";

export default WebcamFeed;
