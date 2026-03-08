import os
import base64
import tempfile
from typing import Dict, Any
from nomadicml import NomadicML
from nomadicml.video import AnalysisType

# Initialize Nomadic ML client (it will pick up NOMADIC_API_KEY from environment)
# If NOMADIC_API_KEY is not set, this might fail, so we load dotenv first in main.py
try:
    _api_key = os.getenv("NOMADIC_API_KEY", "").strip()
    client = NomadicML(api_key=_api_key) if _api_key else None
except Exception as e:
    print(f"Warning: Failed to initialize Nomadic ML client: {e}")
    client = None

def _decode_data_url(data_url: str) -> bytes:
    payload = data_url.split(",", 1)[1] if "," in data_url else data_url
    return base64.b64decode(payload)


def _extract_summary(result: Dict[str, Any]) -> str:
    summary = str(result.get("summary", "")).strip()
    if summary:
        return summary

    events = result.get("events", []) or []
    event_snippets = []
    for event in events[:3]:
        if isinstance(event, dict):
            text = str(event.get("event") or event.get("description") or event.get("text") or "").strip()
            if text:
                event_snippets.append(text)
    if event_snippets:
        return " | ".join(event_snippets)
    return ""


async def analyze_frame_with_nomadic(base64_video: str, question: str = "") -> Dict[str, Any]:
    """
    Uploads the current frame to NomadicML and runs an ASK analysis.
    Returns structured metadata with summary/events so callers can blend
    Nomadic context into downstream prompts.
    """
    if not client:
        return {"ok": False, "summary": "", "error": "Nomadic client not initialized"}

    try:
        if not base64_video:
            return {"ok": False, "summary": "", "error": "No video clip provided for Nomadic analysis"}

        video_bytes = _decode_data_url(base64_video)
        prompt = (question or "Describe key events and risks in this scene.").strip()

        # Nomadic upload/analyze path expects media input. We upload a short webm clip.
        with tempfile.NamedTemporaryFile(suffix=".webm", delete=True) as tmp:
            tmp.write(video_bytes)
            tmp.flush()

            upload_result = client.upload(tmp.name, wait_for_uploaded=True)
            video_id = upload_result.get("video_id") if isinstance(upload_result, dict) else None
            if not video_id:
                return {
                    "ok": False,
                    "summary": "",
                    "error": f"Nomadic upload failed: {upload_result}",
                }

            analysis = client.analyze(
                video_id,
                analysis_type=AnalysisType.ASK,
                custom_event=prompt,
                confidence="medium",
                wait_for_completion=True,
                timeout=120,
            )

        analysis_dict = analysis if isinstance(analysis, dict) else {}
        summary = _extract_summary(analysis_dict)
        analysis_video_id = analysis_dict.get("video_id") or video_id
        analysis_id = analysis_dict.get("analysis_id")
        thumbnails = []
        if analysis_video_id and analysis_id:
            try:
                visuals = client.get_visuals(analysis_video_id, analysis_id)
                if isinstance(visuals, list):
                    thumbnails = [str(v) for v in visuals[:3] if isinstance(v, str)]
            except Exception as visual_err:
                print(f"Nomadic visuals warning: {visual_err}")

        return {
            "ok": bool(summary),
            "summary": summary,
            "video_id": analysis_video_id,
            "analysis_id": analysis_id,
            "events": analysis_dict.get("events", []),
            "thumbnails": thumbnails,
        }
    except Exception as e:
        print(f"Nomadic ML Error: {e}")
        return {"ok": False, "summary": "", "error": str(e)}
