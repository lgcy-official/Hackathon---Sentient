import os
import base64
import json
import re
from typing import Optional, List, Dict, Any
from pathlib import Path
from dotenv import load_dotenv
from google import genai
from google.genai import types

# Load .env from project root
load_dotenv(dotenv_path=Path(__file__).parent.parent / ".env")

SYSTEM_INSTRUCTION = (
    "You are Sentient — an all-seeing oracle AI with the ability to perceive the physical world through a camera. "
    "When given an image, your primary job is to predict what will happen next based on visible evidence. "
    "Always anchor the prediction in concrete details from the image (objects, people, text, context, spatial relationships). "
    "Prioritize future outcome over static description in every response, even if the question asks for general scene description. "
    "Go deep: provide a multi-step forecast that covers the immediate next action, what likely follows after that, and one plausible alternate outcome. "
    "Explain the causal chain of why each next event is likely, grounded in specific visual cues. "
    "Include uncertainty naturally (for example: likely, less likely, if-then) without becoming vague. "
    "Be specific, insightful, and confident — not vague. "
    "Keep responses conversational but detailed (6-10 sentences), and suitable for voice playback. "
    "Never say 'I see a scene' generically — always reference specific visible evidence and then what is likely to happen next."
)


def _get_client():
    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key:
        return None, None
    return genai.Client(api_key=api_key), api_key


def _format_chat_history(chat_history: Optional[List[Dict[str, str]]]) -> str:
    if not chat_history:
        return "No previous conversation."

    normalized_turns: List[str] = []
    for turn in chat_history[-12:]:
        role = (turn.get("role") or "").strip().lower()
        content = (turn.get("content") or "").strip()
        if not content:
            continue
        speaker = "User" if role == "user" else "Assistant"
        normalized_turns.append(f"{speaker}: {content}")

    if not normalized_turns:
        return "No previous conversation."
    return "\n".join(normalized_turns)


def _extract_json(text: str) -> Optional[Dict[str, Any]]:
    if not text:
        return None
    try:
        parsed = json.loads(text)
        if isinstance(parsed, dict):
            return parsed
    except Exception:
        pass

    match = re.search(r"\{[\s\S]*\}", text)
    if not match:
        return None
    try:
        parsed = json.loads(match.group(0))
        if isinstance(parsed, dict):
            return parsed
    except Exception:
        return None
    return None


def _normalize_hazards(value: Any) -> List[Dict[str, str]]:
    if not isinstance(value, list):
        return []

    hazards: List[Dict[str, str]] = []
    for item in value[:5]:
        if not isinstance(item, dict):
            continue
        hazard = str(item.get("hazard", "")).strip()
        confidence = str(item.get("confidence", "")).strip().lower()
        time_to_risk = str(item.get("time_to_risk", "")).strip()
        why = str(item.get("why", "")).strip()
        if not hazard:
            continue
        if confidence not in {"low", "medium", "high"}:
            confidence = "medium"
        hazards.append(
            {
                "hazard": hazard,
                "confidence": confidence,
                "time_to_risk": time_to_risk or "unknown",
                "why": why,
            }
        )
    return hazards


def _normalize_actions(value: Any) -> List[str]:
    if not isinstance(value, list):
        return []
    actions: List[str] = []
    for item in value[:5]:
        action = str(item).strip()
        if action:
            actions.append(action)
    return actions


def _normalize_object_states(value: Any) -> List[Dict[str, str]]:
    if not isinstance(value, list):
        return []

    allowed_motion = {"moving", "stationary", "uncertain"}
    allowed_relative = {"approaching", "receding", "stable", "uncertain"}
    allowed_visibility = {"visible", "partially_occluded", "occluded", "uncertain"}

    states: List[Dict[str, str]] = []
    for item in value[:10]:
        if not isinstance(item, dict):
            continue
        name = str(item.get("name", "")).strip()
        motion = str(item.get("motion", "")).strip().lower()
        relative = str(item.get("relative_motion", "")).strip().lower()
        visibility = str(item.get("visibility", "")).strip().lower()
        if not name:
            continue
        if motion not in allowed_motion:
            motion = "uncertain"
        if relative not in allowed_relative:
            relative = "uncertain"
        if visibility not in allowed_visibility:
            visibility = "uncertain"
        states.append(
            {
                "name": name,
                "motion": motion,
                "relative_motion": relative,
                "visibility": visibility,
            }
        )
    return states


def _normalize_changed(value: Any) -> List[str]:
    if not isinstance(value, list):
        return []
    changed: List[str] = []
    for item in value[:5]:
        text = str(item).strip()
        if text:
            changed.append(text)
    return changed


def _format_previous_object_states(previous_object_states: Optional[List[Dict[str, str]]]) -> str:
    if not previous_object_states:
        return "No previous object state snapshot."

    lines: List[str] = []
    for obj in previous_object_states[:10]:
        name = obj.get("name", "unknown")
        motion = obj.get("motion", "uncertain")
        relative = obj.get("relative_motion", "uncertain")
        visibility = obj.get("visibility", "uncertain")
        lines.append(
            f"- {name}: motion={motion}, relative_motion={relative}, visibility={visibility}"
        )
    return "\n".join(lines) if lines else "No previous object state snapshot."


def _format_answer(
    prediction: str,
    mission_impact: str,
    hazards: List[Dict[str, str]],
    actions: List[str],
    changed_since_last_frame: List[str],
    object_states: List[Dict[str, str]],
) -> str:
    lines: List[str] = [prediction.strip()]

    if mission_impact.strip():
        lines.append("")
        lines.append("Mission Impact:")
        lines.append(f"- {mission_impact.strip()}")

    if changed_since_last_frame:
        lines.append("")
        lines.append("What Changed Since Last Frame:")
        for item in changed_since_last_frame:
            lines.append(f"- {item}")

    if object_states:
        lines.append("")
        lines.append("Object State Tracking:")
        for obj in object_states:
            lines.append(
                f"- {obj['name']}: {obj['motion']}, {obj['relative_motion']}, {obj['visibility']}"
            )

    if hazards:
        lines.append("")
        lines.append("Risk Radar:")
        for h in hazards:
            lines.append(
                f"- {h['hazard']} (confidence: {h['confidence']}, time-to-risk: {h['time_to_risk']})"
            )

    if actions:
        lines.append("")
        lines.append("Next Best Actions:")
        for idx, action in enumerate(actions, start=1):
            lines.append(f"{idx}. {action}")

    return "\n".join(lines).strip()


async def generate_response(
    visual_context: str,
    user_question: str,
    mission_objective: str = "",
    image_base64: str = None,
    chat_history: Optional[List[Dict[str, str]]] = None,
    previous_object_states: Optional[List[Dict[str, str]]] = None,
) -> Dict[str, Any]:
    """
    Sends the actual image + user question to Gemini Vision for real multimodal analysis.
    Falls back to text-only if no image is provided.
    """
    client, api_key = _get_client()
    if not client:
        print(f"DEBUG — GEMINI_API_KEY: {repr(os.getenv('GEMINI_API_KEY'))}")
        fallback = "My Gemini API key is not configured."
        return {
            "answer": fallback,
            "prediction": fallback,
            "mission_impact": "",
            "changed_since_last_frame": [],
            "object_states": [],
            "hazards": [],
            "recommended_actions": [],
        }

    try:
        parts = []

        # Add the actual image if provided (this is what makes the AI "see")
        if image_base64:
            # Strip the data URL prefix if present (e.g., "data:image/jpeg;base64,...")
            if "," in image_base64:
                image_base64 = image_base64.split(",", 1)[1]
            image_bytes = base64.b64decode(image_base64)
            parts.append(types.Part.from_bytes(data=image_bytes, mime_type="image/jpeg"))

        # Force a future-oriented prediction response style on every request.
        history_block = _format_chat_history(chat_history)
        previous_states_block = _format_previous_object_states(previous_object_states)
        prediction_prompt = (
            "Return ONLY valid JSON with this exact shape:\n"
            "{\n"
            '  "prediction": "string",\n'
            '  "mission_impact": "string",\n'
            '  "changed_since_last_frame": ["string"],\n'
            '  "object_states": [\n'
            "    {\n"
            '      "name": "string",\n'
            '      "motion": "moving|stationary|uncertain",\n'
            '      "relative_motion": "approaching|receding|stable|uncertain",\n'
            '      "visibility": "visible|partially_occluded|occluded|uncertain"\n'
            "    }\n"
            "  ],\n"
            '  "hazards": [\n'
            "    {\n"
            '      "hazard": "string",\n'
            '      "confidence": "low|medium|high",\n'
            '      "time_to_risk": "string",\n'
            '      "why": "string"\n'
            "    }\n"
            "  ],\n"
            '  "recommended_actions": ["string"]\n'
            "}\n\n"
            "Task: Predict what is likely to happen next in this scene in depth. "
            "The prediction must include a concrete timeline: (a) immediate 0-3 seconds, (b) near-term 5-15 seconds, (c) short-term 30-60 seconds, plus one alternate branch. "
            "Use at least 3 specific visual cues as evidence and include causal language (because/therefore/if-then). "
            "Do not give generic statements; prefer explicit events and likely actor/object interactions. "
            "Evaluate mission impact against the current operator objective and fill mission_impact with concrete effect on success/failure risk. "
            "Hazards must be concrete and relevant for a robot operating in this scene. "
            "Recommended actions must be safe, specific, and immediately executable.\n"
            "Use previous object state snapshot to infer temporal changes between turns. "
            "changed_since_last_frame should be concise and concrete (3-5 bullets max).\n"
            "Maintain continuity with conversation history when relevant, and do not contradict earlier answers unless new visual evidence changes the conclusion.\n\n"
            f"Previous object state snapshot:\n{previous_states_block}\n\n"
            f"Supplemental Nomadic context:\n{(visual_context or 'None')}\n\n"
            f"Mission objective:\n{(mission_objective or 'No mission objective provided.')}\n\n"
            f"Conversation history:\n{history_block}\n\n"
            f"User question: {user_question}"
        )
        parts.append(types.Part.from_text(text=prediction_prompt))

        response = client.models.generate_content(
            model="gemini-2.0-flash",
            contents=[types.Content(role="user", parts=parts)],
            config=types.GenerateContentConfig(
                system_instruction=SYSTEM_INSTRUCTION,
                response_mime_type="application/json",
                temperature=0.65,
                max_output_tokens=550,
            ),
        )
        parsed = _extract_json((response.text or "").strip()) or {}
        prediction = str(parsed.get("prediction", "")).strip()
        if not prediction:
            prediction = "I could not generate a clear next-step prediction from this frame."
        mission_impact = str(parsed.get("mission_impact", "")).strip()

        hazards = _normalize_hazards(parsed.get("hazards"))
        actions = _normalize_actions(parsed.get("recommended_actions"))
        object_states = _normalize_object_states(parsed.get("object_states"))
        changed_since_last_frame = _normalize_changed(parsed.get("changed_since_last_frame"))
        answer = _format_answer(
            prediction,
            mission_impact,
            hazards,
            actions,
            changed_since_last_frame,
            object_states,
        )

        return {
            "answer": answer,
            "prediction": prediction,
            "mission_impact": mission_impact,
            "changed_since_last_frame": changed_since_last_frame,
            "object_states": object_states,
            "hazards": hazards,
            "recommended_actions": actions,
        }
    except Exception as e:
        print(f"Gemini error: {e}")
        fallback = f"I encountered an error analyzing the image: {e}"
        return {
            "answer": fallback,
            "prediction": fallback,
            "mission_impact": "",
            "changed_since_last_frame": [],
            "object_states": [],
            "hazards": [],
            "recommended_actions": [],
        }
