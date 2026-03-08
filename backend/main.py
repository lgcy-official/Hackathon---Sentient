from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from typing import Dict, Any
from pathlib import Path
from dotenv import load_dotenv
from ai_pipeline import generate_response
from nomadic_client import analyze_frame_with_nomadic

# Load .env from project root (one level above this file's directory)
load_dotenv(dotenv_path=Path(__file__).parent.parent / ".env")

app = FastAPI(title="Sentient Backend")
SESSION_MEMORY: Dict[str, Dict[str, Any]] = {}
MAX_SESSIONS = 200
DEFAULT_MISSION_OBJECTIVE = "Continuously evaluate and minimize operational risk to robot, humans, and environment while preserving mission success, navigation stability, and safe task completion under changing real-world conditions."

# Allow all origins for the hackathon demo
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

class AnalyzeRequest(BaseModel):
    image: str
    video: str = ""
    question: str
    mission_objective: str = DEFAULT_MISSION_OBJECTIVE
    chat_history: list[dict[str, str]] = []
    session_id: str = "default"


def _derive_nomadic_alerts(nomadic: dict) -> list[dict[str, str]]:
    if not isinstance(nomadic, dict):
        return []

    summary = str(nomadic.get("summary", "")).lower()
    events = nomadic.get("events", []) or []
    event_text = " ".join(
        str(event.get("event") or event.get("description") or event.get("text") or "").lower()
        for event in events
        if isinstance(event, dict)
    )
    text_blob = f"{summary} {event_text}"

    rules = [
        ("critical", "Immediate Collision Risk", ["collision", "crash", "near miss", "impact"]),
        ("critical", "Immediate Injury Hazard", ["knife", "scissors", "fire", "smoke", "fall"]),
        ("high", "Dynamic Obstacle Risk", ["running", "crossing", "vehicle", "bike", "motorcycle"]),
        ("high", "Blocked Path Risk", ["blocked", "obstruction", "spill", "debris"]),
        ("medium", "Situational Awareness Risk", ["crowd", "occluded", "blind spot", "poor visibility", "phone"]),
    ]

    alerts: list[dict[str, str]] = []
    seen_titles = set()
    for level, title, keywords in rules:
        if any(keyword in text_blob for keyword in keywords):
            if title in seen_titles:
                continue
            seen_titles.add(title)
            alerts.append(
                {
                    "level": level,
                    "title": title,
                    "reason": f"Matched keywords: {', '.join(keywords[:3])}",
                    "source": "nomadic",
                }
            )

    if not alerts and summary:
        alerts.append(
            {
                "level": "info",
                "title": "Nomadic Observation",
                "reason": "Nomadic detected scene context without explicit hazard keywords.",
                "source": "nomadic",
            }
        )

    return alerts[:3]


def _remember_session(session_id: str, object_states: list[dict[str, str]]) -> None:
    if len(SESSION_MEMORY) > MAX_SESSIONS:
        oldest_key = next(iter(SESSION_MEMORY))
        SESSION_MEMORY.pop(oldest_key, None)
    SESSION_MEMORY[session_id] = {"object_states": object_states}

@app.post("/analyze")
async def analyze_frame(request: AnalyzeRequest):
    try:
        previous_object_states = SESSION_MEMORY.get(request.session_id, {}).get("object_states", [])
        nomadic = await analyze_frame_with_nomadic(request.video, request.question)
        if isinstance(nomadic, dict):
            nomadic.setdefault("ok", False)
            nomadic.setdefault("summary", "")
            nomadic.setdefault("events", [])
            nomadic.setdefault("thumbnails", [])
            if not nomadic.get("ok"):
                nomadic["summary"] = nomadic.get("summary") or "Nomadic unavailable this turn. Continuing with Gemini-only perception."
                nomadic["error"] = nomadic.get("error") or "No Nomadic output returned."
        nomadic_summary = nomadic.get("summary", "") if isinstance(nomadic, dict) else ""

        # Send frame + question directly to Gemini Vision for real multimodal analysis
        analysis = await generate_response(
            visual_context=nomadic_summary,
            user_question=request.question,
            mission_objective=request.mission_objective or DEFAULT_MISSION_OBJECTIVE,
            image_base64=request.image,
            chat_history=request.chat_history,
            previous_object_states=previous_object_states,
        )
        analysis["nomadic"] = nomadic
        analysis["nomadic_alerts"] = _derive_nomadic_alerts(nomadic if isinstance(nomadic, dict) else {})
        _remember_session(request.session_id, analysis.get("object_states", []))
        return analysis
    except Exception as e:
        print(f"Error during analysis: {e}")
        raise HTTPException(status_code=500, detail=str(e))

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)
