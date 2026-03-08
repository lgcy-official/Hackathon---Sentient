"use client";

import { useEffect, useRef } from "react";

export type Hazard = {
    hazard: string;
    confidence: "low" | "medium" | "high";
    time_to_risk: string;
    why?: string;
};

export type ObjectState = {
    name: string;
    motion: string;
    relative_motion: string;
    visibility: string;
};

export type AIMessageData = {
    prediction?: string;
    missionImpact?: string;
    changedSinceLastFrame?: string[];
    objectStates?: ObjectState[];
    hazards?: Hazard[];
    recommendedActions?: string[];
    nomadic?: {
        ok?: boolean;
        error?: string;
        summary?: string;
        thumbnails?: string[];
        analysisId?: string;
        videoId?: string;
    };
    nomadicAlerts?: Array<{
        level: "info" | "medium" | "high" | "critical";
        title: string;
        reason?: string;
    }>;
};

export type Message = {
    id: string;
    role: "user" | "ai";
    content: string;
    timestamp: Date;
    aiData?: AIMessageData;
};

interface ChatPanelProps {
    messages: Message[];
    isThinking: boolean;
}

export default function ChatPanel({ messages, isThinking }: ChatPanelProps) {
    const bottomRef = useRef<HTMLDivElement>(null);

    // Auto-scroll to bottom
    useEffect(() => {
        bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }, [messages, isThinking]);

    const confidenceClass = (confidence: string) => {
        if (confidence === "high") return "text-rose-300";
        if (confidence === "medium") return "text-amber-300";
        return "text-emerald-300";
    };

    const alertClass = (level: string) => {
        if (level === "critical") return "bg-rose-500/20 text-rose-300 border-rose-400/30";
        if (level === "high") return "bg-orange-500/20 text-orange-300 border-orange-400/30";
        if (level === "medium") return "bg-amber-500/20 text-amber-300 border-amber-400/30";
        return "bg-cyan-500/20 text-cyan-300 border-cyan-400/30";
    };

    return (
        <div className="flex flex-col h-full bg-neutral-900/50 backdrop-blur-2xl rounded-3xl border border-white/5 overflow-hidden shadow-2xl relative">
            {/* Chat header */}
            <div className="px-6 py-4 border-b border-white/10 bg-neutral-900/80 sticky top-0 z-10 flex items-center gap-3">
                <div className="w-2 h-2 rounded-full bg-indigo-500 shadow-[0_0_10px_rgba(99,102,241,0.8)]"></div>
                <h3 className="text-sm font-semibold tracking-wider text-neutral-300 uppercase">Analysis Log</h3>
            </div>

            {/* Messages area */}
            <div className="flex-1 overflow-y-auto p-6 space-y-6 custom-scrollbar">
                {messages.length === 0 ? (
                    <div className="h-full flex flex-col items-center justify-center text-neutral-500 space-y-4">
                        <svg className="w-12 h-12 opacity-20" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
                        </svg>
                        <p className="text-sm">Hold an object up and ask a question.</p>
                    </div>
                ) : (
                    messages.map((message) => (
                        <div
                            key={message.id}
                            className={`flex flex-col ${message.role === "user" ? "items-end" : "items-start"} fade-in-up`}
                        >
                            <div className="flex items-center gap-2 mb-1.5 px-1">
                                <span className="text-[10px] font-medium uppercase tracking-widest text-neutral-500">
                                    {message.role === "user" ? "You" : "Sentient AI"}
                                </span>
                                <span className="text-[10px] text-neutral-600">
                                    {message.timestamp.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                </span>
                            </div>
                            <div
                                className={`px-5 py-3.5 max-w-[85%] rounded-2xl text-sm leading-relaxed ${message.role === "user"
                                        ? "bg-indigo-600/90 text-white rounded-tr-sm shadow-[0_4px_20px_rgba(79,70,229,0.2)]"
                                        : "bg-neutral-800 text-neutral-200 rounded-tl-sm border border-white/5"
                                    }`}
                            >
                                {message.role === "ai" && message.aiData ? (
                                    <div className="space-y-3">
                                        <div>
                                            <p className="text-[10px] uppercase tracking-widest text-neutral-400 mb-1">Prediction</p>
                                            <p>{message.aiData.prediction || message.content}</p>
                                        </div>

                                        {!!message.aiData.missionImpact && (
                                            <div>
                                                <p className="text-[10px] uppercase tracking-widest text-lime-300 mb-1">Mission Impact</p>
                                                <p className="text-neutral-200">{message.aiData.missionImpact}</p>
                                            </div>
                                        )}

                                        {!!message.aiData.changedSinceLastFrame?.length && (
                                            <div>
                                                <p className="text-[10px] uppercase tracking-widest text-cyan-300 mb-1">What Changed</p>
                                                <ul className="space-y-1 text-neutral-300">
                                                    {message.aiData.changedSinceLastFrame.map((item, i) => (
                                                        <li key={`${message.id}-changed-${i}`}>• {item}</li>
                                                    ))}
                                                </ul>
                                            </div>
                                        )}

                                        {!!message.aiData.objectStates?.length && (
                                            <div>
                                                <p className="text-[10px] uppercase tracking-widest text-violet-300 mb-1">Object State Tracking</p>
                                                <ul className="space-y-1 text-neutral-300">
                                                    {message.aiData.objectStates.map((obj, i) => (
                                                        <li key={`${message.id}-obj-${i}`}>
                                                            • {obj.name}: {obj.motion}, {obj.relative_motion}, {obj.visibility}
                                                        </li>
                                                    ))}
                                                </ul>
                                            </div>
                                        )}

                                        {!!message.aiData.hazards?.length && (
                                            <div>
                                                <p className="text-[10px] uppercase tracking-widest text-rose-300 mb-1">Risk Radar</p>
                                                <ul className="space-y-1 text-neutral-300">
                                                    {message.aiData.hazards.map((h, i) => (
                                                        <li key={`${message.id}-hazard-${i}`}>
                                                            • {h.hazard} {" "}
                                                            <span className={confidenceClass(h.confidence)}>({h.confidence})</span>
                                                            {" "}in {h.time_to_risk}
                                                        </li>
                                                    ))}
                                                </ul>
                                            </div>
                                        )}

                                        {!!message.aiData.recommendedActions?.length && (
                                            <div>
                                                <p className="text-[10px] uppercase tracking-widest text-emerald-300 mb-1">Next Best Actions</p>
                                                <ol className="space-y-1 text-neutral-300">
                                                    {message.aiData.recommendedActions.map((action, i) => (
                                                        <li key={`${message.id}-action-${i}`}>{i + 1}. {action}</li>
                                                    ))}
                                                </ol>
                                            </div>
                                        )}

                                        {(!!message.aiData.nomadic || !!message.aiData.nomadicAlerts?.length) && (
                                            <div className="border border-sky-400/20 rounded-xl p-3 bg-sky-500/5 space-y-2">
                                                <p className="text-[10px] uppercase tracking-widest text-sky-300">Nomadic Analysis</p>

                                                <div className="text-[10px] text-neutral-300">
                                                    Status: {message.aiData.nomadic?.ok ? "active" : "unavailable"}
                                                </div>

                                                {!!message.aiData.nomadicAlerts?.length && (
                                                    <div className="flex flex-wrap gap-2">
                                                        {message.aiData.nomadicAlerts.map((alert, i) => (
                                                            <div
                                                                key={`${message.id}-nomadic-alert-${i}`}
                                                                className={`text-[10px] px-2 py-1 rounded-full border font-semibold uppercase tracking-wide ${alertClass(alert.level)}`}
                                                                title={alert.reason || ""}
                                                            >
                                                                {alert.level}: {alert.title}
                                                            </div>
                                                        ))}
                                                    </div>
                                                )}

                                                {!!message.aiData.nomadic?.summary && (
                                                    <p className="text-xs text-sky-100/90">{message.aiData.nomadic.summary}</p>
                                                )}

                                                {!message.aiData.nomadic?.ok && !!message.aiData.nomadic?.error && (
                                                    <p className="text-xs text-rose-300/90">Error: {message.aiData.nomadic.error}</p>
                                                )}

                                                {!!message.aiData.nomadic?.thumbnails?.length && (
                                                    <div className="grid grid-cols-3 gap-2 pt-1">
                                                        {message.aiData.nomadic.thumbnails.map((url, i) => (
                                                            <img
                                                                key={`${message.id}-nomadic-thumb-${i}`}
                                                                src={url}
                                                                alt={`Nomadic visual ${i + 1}`}
                                                                className="w-full h-16 object-cover rounded-md border border-white/10"
                                                            />
                                                        ))}
                                                    </div>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                ) : (
                                    message.content
                                )}
                            </div>
                        </div>
                    ))
                )}

                {/* Thinking indicator */}
                {isThinking && (
                    <div className="flex flex-col items-start fade-in-up">
                        <div className="flex items-center gap-2 mb-1.5 px-1">
                            <span className="text-[10px] font-medium uppercase tracking-widest text-neutral-500">
                                Sentient AI
                            </span>
                        </div>
                        <div className="px-5 py-4 bg-neutral-800 rounded-2xl rounded-tl-sm border border-white/5 flex gap-1.5 items-center">
                            <div className="w-1.5 h-1.5 bg-indigo-500 rounded-full animate-bounce [animation-delay:-0.3s]"></div>
                            <div className="w-1.5 h-1.5 bg-purple-500 rounded-full animate-bounce [animation-delay:-0.15s]"></div>
                            <div className="w-1.5 h-1.5 bg-pink-500 rounded-full animate-bounce"></div>
                        </div>
                    </div>
                )}
                <div ref={bottomRef} />
            </div>
        </div>
    );
}
