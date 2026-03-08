"use client";

import { useEffect, useRef, useState } from "react";
import * as cocoSsd from "@tensorflow-models/coco-ssd";
import "@tensorflow/tfjs";

interface Detection {
    class: string;
    score: number;
    bbox: [number, number, number, number]; // [x, y, width, height]
}

type HazardLevel = "Low" | "Medium" | "High" | "Critical";

interface RiskProfile {
    score: number; // 1-10
    hazard: HazardLevel;
}

interface TrackedDetection extends Detection {
    x: number;
    y: number;
    w: number;
    h: number;
    cx: number;
    cy: number;
    area: number;
    risk: RiskProfile;
}

interface TrackPoint {
    className: string;
    cx: number;
    cy: number;
    area: number;
    ts: number;
    riskScore: number;
}

// Color palette for different object classes
const CLASS_COLORS: Record<string, string> = {
    "person": "#6366f1",
    "cell phone": "#ec4899",
    "laptop": "#8b5cf6",
    "cup": "#f59e0b",
    "bottle": "#10b981",
    "chair": "#3b82f6",
    "book": "#ef4444",
    "keyboard": "#14b8a6",
    "mouse": "#f97316",
    "tv": "#a855f7",
};

const DEFAULT_COLOR = "#06b6d4"; // cyan fallback
const CLASS_BASE_RISK: Record<string, number> = {
    "person": 4.8,
    "cell phone": 1.5,
    "laptop": 2.2,
    "cup": 2.8,
    "bottle": 3.2,
    "chair": 2.8,
    "book": 2.0,
    "keyboard": 1.6,
    "mouse": 1.4,
    "tv": 3.2,
    "knife": 8.8,
    "scissors": 8.0,
    "fire hydrant": 5.2,
    "car": 8.6,
    "truck": 8.9,
    "bus": 8.0,
    "motorcycle": 7.5,
    "bicycle": 5.8,
};

function getColor(cls: string) {
    return CLASS_COLORS[cls.toLowerCase()] ?? DEFAULT_COLOR;
}

function clamp(value: number, min: number, max: number): number {
    return Math.max(min, Math.min(max, value));
}

function getBaseRisk(cls: string): number {
    return CLASS_BASE_RISK[cls.toLowerCase()] ?? 3.0;
}

function hazardFromScore(score: number): HazardLevel {
    if (score >= 8.5) return "Critical";
    if (score >= 6.5) return "High";
    if (score >= 4.0) return "Medium";
    return "Low";
}

function getHazardColor(hazard: HazardLevel): string {
    if (hazard === "Critical") return "#ef4444";
    if (hazard === "High") return "#f97316";
    if (hazard === "Medium") return "#f59e0b";
    return "#22c55e";
}

interface ObjectDetectionOverlayProps {
    videoRef: React.RefObject<HTMLVideoElement | null>;
    isActive: boolean;
}

export type { Detection };

export default function ObjectDetectionOverlay({ videoRef, isActive }: ObjectDetectionOverlayProps) {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const modelRef = useRef<cocoSsd.ObjectDetection | null>(null);
    const rafRef = useRef<number | null>(null);
    const previousTracksRef = useRef<TrackPoint[]>([]);
    const [detections, setDetections] = useState<TrackedDetection[]>([]);
    const [modelLoaded, setModelLoaded] = useState(false);

    // Load model once
    useEffect(() => {
        if (!isActive) return;
        let cancelled = false;
        cocoSsd.load({ base: "lite_mobilenet_v2" }).then((model) => {
            if (!cancelled) {
                modelRef.current = model;
                setModelLoaded(true);
            }
        });
        return () => { cancelled = true; };
    }, [isActive]);

    useEffect(() => {
        if (!isActive) {
            previousTracksRef.current = [];
            setDetections([]);
        }
    }, [isActive]);

    // Run detection loop
    useEffect(() => {
        if (!isActive || !modelLoaded) return;

        const detect = async () => {
            const video = videoRef.current;
            const canvas = canvasRef.current;
            const model = modelRef.current;

            if (!video || !canvas || !model || video.readyState < 2) {
                rafRef.current = requestAnimationFrame(detect);
                return;
            }

            const vw = video.videoWidth;
            const vh = video.videoHeight;
            if (!vw || !vh) {
                rafRef.current = requestAnimationFrame(detect);
                return;
            }

            // Match canvas to the displayed video element size
            const rect = video.getBoundingClientRect();
            canvas.width = rect.width;
            canvas.height = rect.height;

            const scaleX = rect.width / vw;
            const scaleY = rect.height / vh;

            const preds = await model.detect(video);
            const ctx = canvas.getContext("2d");
            if (!ctx) return;

            ctx.clearRect(0, 0, canvas.width, canvas.height);

            const filtered = preds.filter((p) => p.score > 0.5);
            const now = performance.now();
            const prevTracks = previousTracksRef.current;
            const matchedPrev = new Set<number>();
            const currentTracked: TrackedDetection[] = [];

            for (const pred of filtered) {
                const [bx, by, bw, bh] = pred.bbox;
                // Mirror x since video is flipped with scale-x-[-1]
                const x = rect.width - (bx + bw) * scaleX;
                const y = by * scaleY;
                const w = bw * scaleX;
                const h = bh * scaleY;
                const cx = x + w / 2;
                const cy = y + h / 2;
                const area = w * h;
                const className = pred.class.toLowerCase();

                let matchIdx = -1;
                let bestDistance = Number.POSITIVE_INFINITY;
                for (let i = 0; i < prevTracks.length; i++) {
                    const prev = prevTracks[i];
                    if (matchedPrev.has(i) || prev.className !== className) continue;
                    const distance = Math.hypot(prev.cx - cx, prev.cy - cy);
                    if (distance < bestDistance) {
                        bestDistance = distance;
                        matchIdx = i;
                    }
                }
                if (matchIdx >= 0) matchedPrev.add(matchIdx);

                const baseRisk = getBaseRisk(className);
                const confidenceBoost = clamp((pred.score - 0.5) * 2, 0, 1) * 1.4;
                const areaRatio = clamp(area / (rect.width * rect.height), 0, 1);
                const proximityBoost = clamp(areaRatio * 10, 0, 1) * 2.8;

                const edgeDistance = Math.min(cx, cy, rect.width - cx, rect.height - cy);
                const edgeRatio = clamp(edgeDistance / (Math.min(rect.width, rect.height) * 0.2), 0, 1);
                const edgeBoost = (1 - edgeRatio) * 1.0;

                let motionBoost = 0;
                let approachBoost = 0;
                let previousRiskScore = baseRisk;
                if (matchIdx >= 0) {
                    const prev = prevTracks[matchIdx];
                    const dt = Math.max((now - prev.ts) / 1000, 0.016);
                    const speedPxPerSec = Math.hypot(cx - prev.cx, cy - prev.cy) / dt;
                    motionBoost = clamp(speedPxPerSec / 500, 0, 1) * 2.2;
                    const areaGrowth = (area - prev.area) / Math.max(prev.area, 1);
                    approachBoost = clamp(areaGrowth, 0, 0.8) * 2.0;
                    previousRiskScore = prev.riskScore;
                }

                const crowdingCount = filtered.filter((other) => {
                    if (other === pred) return false;
                    const [obx, oby, obw, obh] = other.bbox;
                    const ox = rect.width - (obx + obw) * scaleX + (obw * scaleX) / 2;
                    const oy = oby * scaleY + (obh * scaleY) / 2;
                    return Math.hypot(ox - cx, oy - cy) < Math.max(w, h) * 1.2;
                }).length;
                const crowdingBoost = clamp(crowdingCount / 3, 0, 1) * 1.2;

                const rawRisk = baseRisk + confidenceBoost + proximityBoost + edgeBoost + motionBoost + approachBoost + crowdingBoost;
                const smoothedRisk = clamp(previousRiskScore * 0.35 + rawRisk * 0.65, 1, 10);
                const riskScore = Math.round(smoothedRisk * 10) / 10;
                const risk: RiskProfile = { score: riskScore, hazard: hazardFromScore(riskScore) };

                currentTracked.push({
                    class: pred.class,
                    score: pred.score,
                    bbox: pred.bbox as [number, number, number, number],
                    x,
                    y,
                    w,
                    h,
                    cx,
                    cy,
                    area,
                    risk,
                });
            }

            setDetections(currentTracked);
            previousTracksRef.current = currentTracked.map((d) => ({
                className: d.class.toLowerCase(),
                cx: d.cx,
                cy: d.cy,
                area: d.area,
                ts: now,
                riskScore: d.risk.score,
            }));

            for (const det of currentTracked) {
                const { x, y, w, h, class: classLabel, score, risk } = det;

                const color = getColor(classLabel);
                const label = `${classLabel} ${Math.round(score * 100)}%  |  Risk ${risk.score.toFixed(1)}/10 ${risk.hazard}`;

                // Draw bounding box
                ctx.strokeStyle = color;
                ctx.lineWidth = 2;
                ctx.strokeRect(x, y, w, h);

                // Corner accents (premium look)
                const cs = 12;
                ctx.lineWidth = 3;
                // TL
                ctx.beginPath(); ctx.moveTo(x, y + cs); ctx.lineTo(x, y); ctx.lineTo(x + cs, y); ctx.stroke();
                // TR
                ctx.beginPath(); ctx.moveTo(x + w - cs, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + cs); ctx.stroke();
                // BL
                ctx.beginPath(); ctx.moveTo(x, y + h - cs); ctx.lineTo(x, y + h); ctx.lineTo(x + cs, y + h); ctx.stroke();
                // BR
                ctx.beginPath(); ctx.moveTo(x + w - cs, y + h); ctx.lineTo(x + w, y + h); ctx.lineTo(x + w, y + h - cs); ctx.stroke();

                // Label background
                const fontSize = 13;
                ctx.font = `600 ${fontSize}px Inter, sans-serif`;
                const textW = ctx.measureText(label).width;
                const labelH = fontSize + 8;
                const labelY = y > labelH ? y - labelH : y + h;

                ctx.fillStyle = color + "cc"; // semi-transparent
                ctx.beginPath();
                ctx.roundRect(x, labelY, textW + 12, labelH, 4);
                ctx.fill();

                // Label text
                ctx.fillStyle = "#ffffff";
                ctx.fillText(label, x + 6, labelY + fontSize);

                // Hazard strip on top edge for quick glance risk
                ctx.fillStyle = getHazardColor(risk.hazard);
                ctx.fillRect(x, y - 2, w, 2);
            }

            rafRef.current = requestAnimationFrame(detect);
        };

        rafRef.current = requestAnimationFrame(detect);
        return () => {
            if (rafRef.current) cancelAnimationFrame(rafRef.current);
        };
    }, [isActive, modelLoaded, videoRef]);

    if (!isActive) return null;

    return (
        <>
            {/* Detection canvas overlaid on video */}
            <canvas
                ref={canvasRef}
                className="absolute inset-0 pointer-events-none z-20"
                style={{ width: "100%", height: "100%" }}
            />

            {/* Loading indicator */}
            {!modelLoaded && (
                <div className="absolute top-14 left-4 z-30 flex items-center gap-2 bg-black/50 backdrop-blur-sm px-3 py-1.5 rounded-full border border-white/10">
                    <div className="w-3 h-3 border-2 border-indigo-400 border-t-transparent rounded-full animate-spin" />
                    <span className="text-xs text-white font-medium">Loading vision model...</span>
                </div>
            )}

            {/* Active detections chip list */}
            {modelLoaded && detections.length > 0 && (
                <div className="absolute bottom-4 left-4 right-4 z-30 flex flex-wrap gap-2">
                    {detections.map((d, i) => (
                        <div
                            key={i}
                            className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold text-white backdrop-blur-md"
                            style={{ backgroundColor: getColor(d.class) + "cc" }}
                        >
                            <span className="capitalize">{d.class}</span>
                            <span className="opacity-75">{Math.round(d.score * 100)}%</span>
                            <span className="opacity-85">•</span>
                            <span className="opacity-90">R{d.risk.score.toFixed(1)}</span>
                            <span
                                className="px-1.5 py-0.5 rounded-full text-[10px] font-bold"
                                style={{ backgroundColor: getHazardColor(d.risk.hazard) + "cc" }}
                            >
                                {d.risk.hazard}
                            </span>
                        </div>
                    ))}
                </div>
            )}

            {modelLoaded && detections.length > 0 && (
                <div className="absolute top-14 right-4 z-30 bg-black/55 backdrop-blur-md border border-white/10 rounded-xl px-3 py-2 text-white">
                    <p className="text-[10px] uppercase tracking-widest text-neutral-300">Scene Risk</p>
                    <p className="text-sm font-semibold">
                        {Math.max(...detections.map(d => d.risk.score)).toFixed(1)}/10
                        <span className="text-neutral-300 font-medium ml-2">
                            {(() => {
                                const maxHazard = detections
                                    .map(d => d.risk.hazard)
                                    .sort((a, b) => {
                                        const rank: Record<HazardLevel, number> = { Low: 1, Medium: 2, High: 3, Critical: 4 };
                                        return rank[b] - rank[a];
                                    })[0];
                                return maxHazard;
                            })()}
                        </span>
                    </p>
                </div>
            )}
        </>
    );
}
