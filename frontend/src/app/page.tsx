"use client";

import { useRef, useState, useEffect, useCallback } from "react";
import WebcamFeed, { WebcamFeedRef } from "@/components/WebcamFeed";
import ChatPanel, { Message, AIMessageData, Hazard, ObjectState } from "@/components/ChatPanel";
import { v4 as uuidv4 } from "uuid";

declare global {
  interface Window {
    SpeechRecognition: any;
    webkitSpeechRecognition: any;
  }
}

const BACKEND_URL = "http://localhost:8000";
const MAX_HISTORY_MESSAGES = 12;
const MAX_CONFIDENCE_POINTS = 12;
const MISSION_OBJECTIVE = "Continuously evaluate and minimize operational risk to robot, humans, and environment while preserving mission success, navigation stability, and safe task completion under changing real-world conditions.";

function confidenceScore(confidence: string): number {
  if (confidence === "high") return 1;
  if (confidence === "medium") return 0.6;
  return 0.25;
}

function formatMs(ms: number | null): string {
  if (ms === null) return "--";
  return `${Math.round(ms)}ms`;
}

export default function Home() {
  const webcamRef = useRef<WebcamFeedRef>(null);
  const sessionIdRef = useRef(uuidv4());
  const [messages, setMessages] = useState<Message[]>([]);
  const [isThinking, setIsThinking] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [statusText, setStatusText] = useState("Tap to Speak");
  const [detectionEnabled, setDetectionEnabled] = useState(true);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [frameAgeMs, setFrameAgeMs] = useState<number | null>(null);
  const [confidenceTrend, setConfidenceTrend] = useState<number[]>([]);
  const recognitionRef = useRef<any>(null);
  const preferredVoiceRef = useRef<SpeechSynthesisVoice | null>(null);
  const activeSpeechTokenRef = useRef(0);
  const isListeningRef = useRef(false); // ref so callbacks always have latest value
  const shouldKeepListeningRef = useRef(false);
  const transcriptBufferRef = useRef("");
  const isThinkingRef = useRef(false);

  useEffect(() => {
    isThinkingRef.current = isThinking;
  }, [isThinking]);

  const addMessage = useCallback((role: "user" | "ai", content: string, aiData?: AIMessageData) => {
    setMessages(prev => [...prev, { id: uuidv4(), role, content, timestamp: new Date(), aiData }]);
  }, []);

  const speakText = useCallback((text: string) => {
    if (!text.trim() || typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const token = Date.now();
    activeSpeechTokenRef.current = token;
    // Ensure speech queue is active and old utterances do not block the new one.
    window.speechSynthesis.resume();
    window.speechSynthesis.cancel();
    const chunks = text
      .replace(/\s+/g, " ")
      .trim()
      .match(/[^.!?]+[.!?]?/g) || [text];

    for (const chunk of chunks) {
      if (activeSpeechTokenRef.current !== token) break;
      const utterance = new SpeechSynthesisUtterance(chunk.trim());
      utterance.pitch = 1.05;
      utterance.rate = 1.0;
      if (preferredVoiceRef.current) utterance.voice = preferredVoiceRef.current;
      window.speechSynthesis.speak(utterance);
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const pickVoice = () => {
      const voices = window.speechSynthesis.getVoices();
      const preferred = voices.find(v => v.name.includes("Samantha") || v.name.includes("Google US English"));
      preferredVoiceRef.current = preferred || voices[0] || null;
    };
    pickVoice();
    window.speechSynthesis.onvoiceschanged = pickVoice;
    return () => {
      window.speechSynthesis.onvoiceschanged = null;
    };
  }, []);

  const handleTranscript = useCallback(async (transcript: string) => {
    const chatHistory = messages
      .slice(-MAX_HISTORY_MESSAGES)
      .map(message => ({
        role: message.role === "ai" ? "assistant" : "user",
        content: message.content,
      }));

    addMessage("user", transcript);
    setIsThinking(true);
    setStatusText("Analyzing...");

    try {
      const requestStartedAt = performance.now();
      const frameBase64 = webcamRef.current?.captureFrame();
      const clipBase64 = await webcamRef.current?.captureClip(1800);
      const frameCapturedAt = performance.now();
      if (!frameBase64) throw new Error("Could not capture webcam frame.");

      const res = await fetch(`${BACKEND_URL}/analyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          image: frameBase64,
          video: clipBase64 || "",
          question: transcript,
          mission_objective: MISSION_OBJECTIVE,
          chat_history: chatHistory,
          session_id: sessionIdRef.current,
        }),
      });

      if (!res.ok) {
        const err = await res.text();
        throw new Error(`Backend error ${res.status}: ${err}`);
      }

      const data = await res.json();
      const requestEndedAt = performance.now();
      const hazards: Hazard[] = Array.isArray(data.hazards) ? data.hazards : [];
      const objectStates: ObjectState[] = Array.isArray(data.object_states) ? data.object_states : [];
      const changedSinceLastFrame: string[] = Array.isArray(data.changed_since_last_frame)
        ? data.changed_since_last_frame
        : [];
      const recommendedActions: string[] = Array.isArray(data.recommended_actions)
        ? data.recommended_actions
        : [];

      const aiData: AIMessageData = {
        prediction: data.prediction || data.answer || "",
        missionImpact: data.mission_impact || "",
        changedSinceLastFrame,
        objectStates,
        hazards,
        recommendedActions,
        nomadic: {
          ok: !!data?.nomadic?.ok,
          error: data?.nomadic?.error || "",
          summary: data?.nomadic?.summary || "",
          thumbnails: Array.isArray(data?.nomadic?.thumbnails) ? data.nomadic.thumbnails : [],
          analysisId: data?.nomadic?.analysis_id || "",
          videoId: data?.nomadic?.video_id || "",
        },
        nomadicAlerts: Array.isArray(data?.nomadic_alerts) ? data.nomadic_alerts : [],
      };

      const answer = aiData.prediction || data.answer || "I'm not sure what to say.";
      addMessage("ai", answer, aiData);
      speakText(data.answer || answer);

      setLatencyMs(requestEndedAt - requestStartedAt);
      setFrameAgeMs(requestEndedAt - frameCapturedAt);
      const highestConfidenceScore = hazards.length
        ? Math.max(...hazards.map(h => confidenceScore(h.confidence)))
        : 0.25;
      setConfidenceTrend(prev => [...prev, highestConfidenceScore].slice(-MAX_CONFIDENCE_POINTS));

    } catch (error: any) {
      console.error("handleTranscript error:", error);
      addMessage("ai", `Error: ${error.message || "Something went wrong. Please try again."}`);
    } finally {
      setIsThinking(false);
      setStatusText("Tap to Speak");
    }
  }, [addMessage, speakText, messages]);

  // Initialize speech recognition once
  useEffect(() => {
    if (typeof window === "undefined") return;
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      console.warn("SpeechRecognition not supported in this browser.");
      return;
    }
    const recognition = new SR();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = "en-US";

    recognition.onstart = () => {
      isListeningRef.current = true;
      setIsListening(true);
      setStatusText("Listening... tap again to stop");
    };

    recognition.onresult = (event: any) => {
      let finalText = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (result.isFinal) {
          finalText += result[0].transcript + " ";
        }
      }
      if (finalText.trim()) {
        transcriptBufferRef.current = `${transcriptBufferRef.current} ${finalText}`.trim();
      }
    };

    recognition.onerror = (event: any) => {
      console.error("SpeechRecognition error:", event.error);
      isListeningRef.current = false;
      setIsListening(false);
      setStatusText("Tap to Speak");

      if (event.error === "not-allowed") {
        addMessage("ai", "Microphone access was denied. Please allow microphone permissions in your browser and reload.");
      }
    };

    recognition.onend = () => {
      isListeningRef.current = false;
      setIsListening(false);

      // Auto-restart when browser stops recognition unexpectedly while user is still dictating.
      if (shouldKeepListeningRef.current && !isThinkingRef.current) {
        setTimeout(() => {
          try {
            recognition.start();
          } catch {
            // no-op
          }
        }, 120);
        return;
      }

      const transcript = transcriptBufferRef.current.trim();
      transcriptBufferRef.current = "";
      if (transcript && !isThinkingRef.current) {
        handleTranscript(transcript);
      } else {
        setStatusText("Tap to Speak");
      }
    };

    recognitionRef.current = recognition;
  }, [handleTranscript, addMessage]);

  const toggleListening = useCallback(() => {
    const recognition = recognitionRef.current;
    if (!recognition) {
      addMessage("ai", "Speech recognition is not available in your browser. Please use Chrome or Safari.");
      return;
    }
    if (isListeningRef.current) {
      shouldKeepListeningRef.current = false;
      recognition.stop();
      setStatusText("Processing...");
    } else {
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
      transcriptBufferRef.current = "";
      shouldKeepListeningRef.current = true;
      try {
        recognition.start();
      } catch (e: any) {
        console.error("Could not start recognition:", e);
        // Reset if already started
        recognition.stop();
        setTimeout(() => {
          try { recognition.start(); } catch { }
        }, 300);
      }
    }
  }, [addMessage]);

  return (
    <div className="min-h-screen bg-black text-white font-sans selection:bg-indigo-500/30 overflow-hidden">
      {/* Background glows */}
      <div className="absolute top-[-20%] left-[-10%] w-[60%] h-[60%] rounded-full bg-indigo-900/20 blur-[120px] pointer-events-none" />
      <div className="absolute bottom-[-20%] right-[-10%] w-[60%] h-[60%] rounded-full bg-pink-900/10 blur-[120px] pointer-events-none" />

      <div className="max-w-[1600px] mx-auto p-6 md:p-8 h-screen flex flex-col relative z-10">

        {/* Header */}
        <header className="flex justify-between items-center mb-8 shrink-0">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center shadow-[0_0_30px_rgba(99,102,241,0.4)]">
              <svg className="w-6 h-6 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
              </svg>
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight bg-clip-text text-transparent bg-gradient-to-r from-white to-white/70">
                RealityCopilot
              </h1>
              <p className="text-sm font-medium text-neutral-400">AI assistant for the physical world</p>
            </div>
          </div>

          <div className="flex items-center gap-3 bg-neutral-900/50 backdrop-blur-md px-4 py-2 rounded-full border border-white/5">
            <span className="relative flex h-2.5 w-2.5">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-green-500"></span>
            </span>
            <span className="text-xs font-semibold tracking-wide uppercase text-neutral-300">Online</span>
          </div>
        </header>

        <div className="mb-6 grid grid-cols-1 md:grid-cols-3 gap-3 shrink-0">
          <div className="bg-neutral-900/45 border border-white/10 rounded-2xl px-4 py-3">
            <p className="text-[10px] uppercase tracking-widest text-neutral-400">Response Time</p>
            <p className="text-lg font-semibold text-cyan-300 mt-1">{formatMs(latencyMs)}</p>
          </div>
          <div className="bg-neutral-900/45 border border-white/10 rounded-2xl px-4 py-3">
            <p className="text-[10px] uppercase tracking-widest text-neutral-400">Frame Age</p>
            <p className="text-lg font-semibold text-amber-300 mt-1">{formatMs(frameAgeMs)}</p>
          </div>
          <div className="bg-neutral-900/45 border border-white/10 rounded-2xl px-4 py-3">
            <p className="text-[10px] uppercase tracking-widest text-neutral-400 mb-2">Confidence Trend</p>
            <div className="h-8 flex items-end gap-1">
              {(confidenceTrend.length ? confidenceTrend : [0]).map((point, idx) => (
                <div
                  key={`confidence-point-${idx}`}
                  className="flex-1 rounded-sm bg-emerald-400/80 min-h-[3px]"
                  style={{ height: `${Math.max(10, Math.round(point * 100))}%` }}
                />
              ))}
            </div>
          </div>
        </div>

        <div className="mb-6 shrink-0 bg-neutral-900/55 border border-white/10 rounded-xl px-4 py-3">
          <p className="text-[10px] uppercase tracking-widest text-neutral-400">Mission Objective</p>
          <p className="text-sm text-neutral-200 mt-1">{MISSION_OBJECTIVE}</p>
        </div>

        {/* Main Content */}
        <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-8 min-h-0">

          {/* Left: Camera + mic */}
          <div className="lg:col-span-7 xl:col-span-8 flex flex-col gap-6">
            <div className="flex-1 min-h-[360px]">
              <WebcamFeed ref={webcamRef} detectionEnabled={detectionEnabled} />
            </div>

            {/* Mic button */}
            <div className="shrink-0 flex items-center gap-6 p-6 bg-neutral-900/30 backdrop-blur-xl border border-white/10 rounded-3xl shadow-xl">
              {/* Detection toggle */}
              <button
                onClick={() => setDetectionEnabled(v => !v)}
                title={detectionEnabled ? "Disable object detection" : "Enable object detection"}
                className={`flex-shrink-0 flex items-center justify-center w-12 h-12 rounded-2xl transition-all duration-300 border ${detectionEnabled
                    ? "bg-indigo-600/30 border-indigo-500/50 text-indigo-300 shadow-[0_0_15px_rgba(99,102,241,0.2)]"
                    : "bg-neutral-800 border-neutral-700 text-neutral-500"
                  }`}
              >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                </svg>
              </button>
              <button
                onClick={toggleListening}
                disabled={isThinking}
                className={`relative flex-shrink-0 flex items-center justify-center w-20 h-20 rounded-full transition-all duration-300 disabled:opacity-50 disabled:cursor-not-allowed ${isListening
                  ? "bg-red-500 shadow-[0_0_40px_rgba(239,68,68,0.6)] scale-105"
                  : "bg-indigo-600 hover:bg-indigo-500 hover:scale-105 shadow-[0_0_30px_rgba(79,70,229,0.3)]"
                  }`}
              >
                {isListening && (
                  <>
                    <div className="absolute inset-0 rounded-full border-2 border-red-400 animate-ping opacity-75"></div>
                    <div className="absolute inset-[-10px] rounded-full border border-red-400 animate-ping opacity-40" style={{ animationDelay: "0.25s" }}></div>
                  </>
                )}
                <svg className="w-8 h-8 text-white relative z-10" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  {isThinking ? (
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
                  ) : isListening ? (
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                  ) : (
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
                  )}
                </svg>
              </button>

              <div className="flex flex-col justify-center">
                <h2 className="text-lg font-semibold text-white">
                  {isThinking ? "Thinking..." : isListening ? "Listening..." : "Tap to Speak"}
                </h2>
                <p className="text-sm text-neutral-400">{statusText}</p>
              </div>
            </div>
          </div>

          {/* Right: Chat */}
          <div className="lg:col-span-5 xl:col-span-4 h-full min-h-[400px]">
            <ChatPanel messages={messages} isThinking={isThinking} />
          </div>
        </div>
      </div>
    </div>
  );
}
