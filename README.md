# Sentient (RealityCopilot)

An AI robotics copilot that watches a live camera feed, predicts what happens next, and outputs structured safety guidance in real time.

Built for hackathon demo velocity with strong operator UX:
- Voice-first interaction (`Tap to Speak`)
- Hard-coded mission objective (goal-aware analysis)
- Live computer vision overlays with dynamic per-object risk/hazard scoring
- Multi-turn temporal reasoning (`what changed`, `object state tracking`)
- Structured robotics output (`prediction`, `hazards`, `next best actions`)
- Always-visible Nomadic status panel with alerts and evidence thumbnails
- Live performance HUD (`response time`, `frame age`, `confidence trend`)

## Judge Quickstart (60 Seconds)

### Run
1. Start backend:
```bash
cd backend
python -m uvicorn main:app --host 127.0.0.1 --port 8000
```
2. Start frontend:
```bash
cd frontend
npm run dev -- -H 127.0.0.1 -p 3000
```
3. Open: `http://127.0.0.1:3000`

### Demo Flow
1. Tap mic and ask: `What happens next?`
2. Move an object toward camera and ask again.
3. Point out:
   - overlay risk score rises/falls live
   - `What Changed Since Last Frame`
   - `Object State Tracking` updates (approaching/receding)
   - `Risk Radar` + `Next Best Actions`
4. Ask a follow-up question to show multi-turn memory continuity.
5. Highlight HUD metrics: response latency, frame age, confidence trend.

### What To Evaluate
- Temporal reasoning quality (not static captioning)
- Actionability of safety recommendations
- Stability + responsiveness under live movement
- Operator transparency (structured outputs + metrics)

## What We Built

### Hard-Coded Mission
All analysis is evaluated against one project-wide mission objective:

`Continuously evaluate and minimize operational risk to robot, humans, and environment while preserving mission success, navigation stability, and safe task completion under changing real-world conditions.`

Sentient combines browser-side perception + cloud AI reasoning into one loop:
1. Capture current webcam frame
2. Capture short rolling webcam clip (`webm`, ~1.8s) for Nomadic
3. Transcribe operator voice question
4. Analyze scene with NomadicML + Gemini
5. Return structured robotics guidance
6. Render readable cards and speak full response aloud

The result is not just visual chat. It is an operator-facing decision assistant for robotics safety and next-action planning.

## Core Features

### 1) Future Prediction Engine
- Predicts likely near-future behavior from the current frame
- Enforces timeline-based reasoning in backend prompt:
  - immediate (0-3s)
  - near-term (5-15s)
  - short-term (30-60s)
  - alternate branch

### 2) Structured Robotics Output
Every `/analyze` response includes:
- `prediction`
- `mission_impact`
- `changed_since_last_frame`
- `object_states`
- `hazards`
- `recommended_actions`
- `answer` (human-readable composite text)

### 3) Temporal Awareness Across Turns
- Session memory (`session_id`) stores recent object states
- Tracks motion/visibility style labels:
  - moving/stationary
  - approaching/receding/stable
  - visible/partially occluded/occluded
- Generates concise delta bullets: what changed since prior frame

### 4) NomadicML Integration
- Real Nomadic flow added (not placeholder):
  - capture short browser clip (`webm`)
  - upload clip media
  - run `AnalysisType.ASK`
  - extract summary/events/visual thumbnails
- Nomadic summary is injected into Gemini prompt as supplemental context
- `nomadic` and `nomadic_alerts` are returned in API response for observability and alerting
- The UI always shows Nomadic status (`active` or `unavailable`) each turn, with transparent fallback messaging if unavailable

### 5) Dynamic Live Vision Risk Overlay
On the camera overlay, each detected object displays:
- class + confidence
- dynamic `Risk X/10`
- hazard label (`Low/Medium/High/Critical`)

Risk is dynamic per frame (not static class labels) and uses:
- class baseline risk
- detection confidence
- apparent proximity (bbox area)
- motion speed (frame-to-frame)
- approach trend (area growth)
- frame-edge proximity
- local crowding density
- temporal smoothing

### 6) Voice I/O UX
- Press once to start listening, press again to stop
- Buffered long-form speech capture (reduced early cutoffs)
- Full response TTS playback with sentence chunking for reliability

### 7) Operator HUD
Displays live runtime quality signals:
- Response time
- Frame age at decision time
- Confidence trend over recent turns

## System Architecture

### Frontend (Next.js)
- Path: `frontend/`
- Main page: `frontend/src/app/page.tsx`
- Key components:
  - `WebcamFeed.tsx`
  - `ObjectDetectionOverlay.tsx`
  - `ChatPanel.tsx`

Responsibilities:
- Webcam capture + frame encoding
- Speech recognition + TTS
- Real-time object detection overlay (COCO-SSD)
- Structured response rendering
- Session continuity (`session_id`, chat history)

### Backend (FastAPI)
- Path: `backend/`
- Entry point: `backend/main.py`

Responsibilities:
- `/analyze` API endpoint
- Session memory management for temporal continuity
- NomadicML frame analysis
- Gemini multimodal reasoning + JSON schema normalization

Supporting modules:
- `backend/ai_pipeline.py` (prompting, schema parsing, normalization)
- `backend/nomadic_client.py` (Nomadic upload/analyze wrapper)

## API Contract

### POST `/analyze`
Request:
```json
{
  "image": "data:image/jpeg;base64,...",
  "video": "data:video/webm;base64,...",
  "question": "What happens next?",
  "mission_objective": "Continuously evaluate and minimize operational risk to robot, humans, and environment while preserving mission success, navigation stability, and safe task completion under changing real-world conditions.",
  "chat_history": [{ "role": "user|assistant", "content": "..." }],
  "session_id": "uuid"
}
```

Response:
```json
{
  "answer": "Formatted response text",
  "prediction": "...",
  "mission_impact": "...",
  "changed_since_last_frame": ["..."],
  "object_states": [
    {
      "name": "person",
      "motion": "moving",
      "relative_motion": "approaching",
      "visibility": "visible"
    }
  ],
  "hazards": [
    {
      "hazard": "wet floor near path",
      "confidence": "high",
      "time_to_risk": "5-10 seconds",
      "why": "..."
    }
  ],
  "recommended_actions": ["..."],
  "nomadic": {
    "ok": true,
    "summary": "...",
    "video_id": "...",
    "analysis_id": "...",
    "events": [],
    "thumbnails": ["https://..."]
  },
  "nomadic_alerts": [
    {
      "level": "high",
      "title": "Dynamic Obstacle Risk",
      "reason": "...",
      "source": "nomadic"
    }
  ]
}
```

## Transparency Note

This project does not fake external-model results.
If Nomadic is unavailable for a turn, the app explicitly shows:
- Nomadic status as unavailable
- fallback summary message
- error reason (when available)

## Local Setup

### Prerequisites
- Node.js 18+
- Python 3.9+
- Webcam + mic permission in browser

### 1) Environment Variables
Create/verify root `.env`:
```bash
NOMADIC_API_KEY=...
GEMINI_API_KEY=...
```

### 2) Backend
```bash
cd backend
python -m venv venv
source venv/bin/activate
pip install -r requirements.txt
python -m uvicorn main:app --host 127.0.0.1 --port 8000
```

### 3) Frontend
```bash
cd frontend
npm install
npm run dev -- -H 127.0.0.1 -p 3000
```

Open: `http://127.0.0.1:3000`

## Demo Script (Recommended)

1. Start with a calm scene and ask a baseline prediction.
2. Move an object rapidly toward the camera.
3. Show that:
   - risk score increases in overlay
   - `what changed` updates
   - object state flips to approaching/moving
   - action guidance adapts
4. Ask a follow-up question to prove multi-turn memory.
5. Point out HUD metrics (latency/frame age/confidence trend).

## Why This Is Robotics-Relevant

- It is temporal, not static scene captioning.
- It outputs actionable safety behavior, not just description.
- It tracks frame-to-frame state transitions.
- It surfaces live observability metrics operators care about.

## Known Limitations / Next Steps

- Current session memory is in-process (no persistent store)
- Nomadic clip upload adds latency vs frame-only analysis
- Risk model is heuristic; can be calibrated with task/environment profiles

Planned improvements:
- Incident timeline + replay mode
- Escalation ladder (`advise -> warn -> stop`)
- Mode presets (`warehouse`, `sidewalk`, `office`)
- Exportable evaluation reports
