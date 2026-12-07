import json
import random
import time
import threading
from typing import List, Dict, Any, Tuple, Optional
from google import genai
from google.genai import types
from app.core.config import settings

ACTIVE_MODELS = [
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
    "gemini-3.1-flash-lite",
    "gemini-3.5-flash",
    "gemini-2.5-pro",
]

class GeminiKeyPool:
    """
    Thread-Safe, Dynamic Multi-Project Gemini API Key Load Balancer.
    - Round-Robin distribution across all configured project keys.
    - Automatic Circuit Breaker & 60s cooldown when a key hits 429 rate limit.
    - Zero-downtime failover to the next healthy key.
    - Dynamic key reloading so you can add or change keys anytime.
    """
    def __init__(self):
        self._lock = threading.Lock()
        self._current_index = 0
        self._key_stats: Dict[str, Dict[str, Any]] = {}
        self._clients: Dict[str, genai.Client] = {}
        self._unsupported_models: set = set()  # (masked_key, model_name) pairs that returned 404
        self.refresh_keys()

    def _mask_key(self, key: str) -> str:
        if len(key) <= 12:
            return key[:4] + "..."
        return f"{key[:8]}...{key[-6:]}"

    def refresh_keys(self) -> List[str]:
        """Dynamically sync with settings so keys added in .env are active immediately."""
        with self._lock:
            active_keys = settings.GEMINI_API_KEYS
            for k in active_keys:
                masked = self._mask_key(k)
                if masked not in self._key_stats:
                    self._key_stats[masked] = {
                        "key_masked": masked,
                        "raw_key": k,
                        "total_requests": 0,
                        "total_errors": 0,
                        "status": "HEALTHY",
                        "cooldown_until": 0.0,
                        "last_used_timestamp": 0.0
                    }
                if k not in self._clients:
                    self._clients[k] = genai.Client(
                        api_key=k,
                        http_options=types.HttpOptions(timeout=30000),
                    )
            return active_keys

    def get_next_client(self) -> Tuple[genai.Client, str]:
        """
        Selects the next healthy key using round-robin.
        If all keys are in cooldown, picks the one closest to expiry.
        """
        self.refresh_keys()
        now = time.time()

        with self._lock:
            active_keys = settings.GEMINI_API_KEYS
            if not active_keys:
                raise RuntimeError("No GEMINI_API_KEYS configured in environment.")

            total = len(active_keys)
            # Try to find the next HEALTHY key starting from _current_index
            for _ in range(total):
                idx = self._current_index % total
                self._current_index = (self._current_index + 1) % total
                key = active_keys[idx]
                masked = self._mask_key(key)
                stat = self._key_stats[masked]

                # Check if cooldown has expired
                if stat["status"] == "COOLDOWN" and now >= stat["cooldown_until"]:
                    stat["status"] = "HEALTHY"
                    stat["cooldown_until"] = 0.0

                if stat["status"] == "HEALTHY":
                    stat["last_used_timestamp"] = now
                    return self._clients[key], masked

            # If all are in cooldown, pick the one expiring soonest
            best_key = active_keys[0]
            soonest_time = float("inf")
            for key in active_keys:
                masked = self._mask_key(key)
                stat = self._key_stats[masked]
                if stat["cooldown_until"] < soonest_time:
                    soonest_time = stat["cooldown_until"]
                    best_key = key

            best_masked = self._mask_key(best_key)
            self._key_stats[best_masked]["last_used_timestamp"] = now
            return self._clients[best_key], best_masked

    def report_success(self, masked_key: str):
        with self._lock:
            if masked_key in self._key_stats:
                self._key_stats[masked_key]["total_requests"] += 1
                self._key_stats[masked_key]["status"] = "HEALTHY"

    def report_transient_error(self, masked_key: str):
        with self._lock:
            if masked_key in self._key_stats:
                self._key_stats[masked_key]["total_errors"] += 1

    def report_rate_limit(self, masked_key: str, cooldown_seconds: int = 60):
        with self._lock:
            if masked_key in self._key_stats:
                self._key_stats[masked_key]["total_errors"] += 1
                self._key_stats[masked_key]["status"] = "COOLDOWN"
                self._key_stats[masked_key]["cooldown_until"] = time.time() + cooldown_seconds

    def get_status(self) -> Dict[str, Any]:
        """Provides monitoring stats for live dashboard."""
        self.refresh_keys()
        now = time.time()
        with self._lock:
            keys_info = []
            healthy_count = 0
            for masked, stat in self._key_stats.items():
                is_healthy = stat["status"] == "HEALTHY" or now >= stat["cooldown_until"]
                status_label = "HEALTHY" if is_healthy else "COOLDOWN"
                if is_healthy:
                    healthy_count += 1

                cooldown_remaining = max(0, int(stat["cooldown_until"] - now)) if stat["cooldown_until"] > now else 0
                keys_info.append({
                    "key_masked": masked,
                    "status": status_label,
                    "total_requests": stat["total_requests"],
                    "total_errors": stat["total_errors"],
                    "cooldown_remaining_seconds": cooldown_remaining
                })

            total_keys = len(keys_info)
            return {
                "load_balancer": "Gemini Multi-Project Key Pool",
                "total_keys": total_keys,
                "healthy_keys": healthy_count,
                "cooldown_keys": total_keys - healthy_count,
                "daily_request_capacity": total_keys * 1500,
                "minute_request_capacity": total_keys * 15,
                "keys": keys_info
            }

# Global singleton load balancer instance
key_pool = GeminiKeyPool()

def _format_mmss(seconds: float) -> str:
    total = max(0, int(round(seconds)))
    h, rem = divmod(total, 3600)
    m, s = divmod(rem, 60)
    return f"{h:02d}:{m:02d}:{s:02d}" if h > 0 else f"{m:02d}:{s:02d}"


def _filter_unique_non_overlapping_clips(
    raw_clips: list,
    max_clips: int,
    video_duration_seconds: float = 0.0,
) -> list:
    """Enforce strict non-overlap (>= 2s gap), valid duration, and unique content."""
    candidates = []
    for item in raw_clips or []:
        try:
            start_s = max(0.0, float(item.get("start_time_seconds", 0.0)))
            end_s = float(item.get("end_time_seconds", 0.0))
        except (TypeError, ValueError):
            continue
        if video_duration_seconds > 0:
            end_s = min(end_s, float(video_duration_seconds))
        if end_s - start_s > 60.0:
            end_s = start_s + 60.0
        dur = round(end_s - start_s, 2)
        if dur < 12.0:
            continue
        item["start_time_seconds"] = round(start_s, 2)
        item["end_time_seconds"] = round(end_s, 2)
        item["duration_seconds"] = dur
        item["start_time_formatted"] = _format_mmss(start_s)
        item["end_time_formatted"] = _format_mmss(end_s)
        candidates.append(item)

    candidates.sort(key=lambda c: int(c.get("viral_score", 0)), reverse=True)

    selected = []
    seen_titles = set()
    min_gap = 2.0
    for item in candidates:
        s = item["start_time_seconds"]
        e = item["end_time_seconds"]
        title_key = str(item.get("hook_title", "")).strip().lower()
        if title_key and title_key in seen_titles:
            continue
        overlaps = any(
            not (e + min_gap <= prev["start_time_seconds"] or s >= prev["end_time_seconds"] + min_gap)
            for prev in selected
        )
        if overlaps:
            continue
        if title_key:
            seen_titles.add(title_key)
        selected.append(item)
        if len(selected) >= max_clips:
            break

    for idx, item in enumerate(selected, start=1):
        item["clip_number"] = idx
    return selected


def _split_transcript_chunks(transcript_text: str, max_chars: int = 48000, max_chunks: int = 3) -> List[str]:
    """Split long transcripts along line boundaries while preserving [MM:SS] timestamps."""
    if len(transcript_text) <= max_chars:
        return [transcript_text]
    chunks: List[str] = []
    current_lines: List[str] = []
    current_len = 0
    for line in transcript_text.splitlines():
        line_len = len(line) + 1
        if current_lines and current_len + line_len > max_chars:
            chunks.append("\n".join(current_lines))
            if len(chunks) >= max_chunks:
                return chunks
            current_lines = [line]
            current_len = line_len
        else:
            current_lines.append(line)
            current_len += line_len
    if current_lines and len(chunks) < max_chunks:
        chunks.append("\n".join(current_lines))
    return chunks or [transcript_text[:max_chars]]


def _safe_parse_json(raw_text: str) -> dict:
    """Parse Gemini JSON output robustly even if wrapped in markdown fences or extra prose."""
    text = (raw_text or "").strip()
    if text.startswith("```"):
        lines = text.splitlines()
        if lines and lines[0].startswith("```"):
            lines = lines[1:]
        if lines and lines[-1].strip() == "```":
            lines = lines[:-1]
        text = "\n".join(lines).strip()
    try:
        return json.loads(text, strict=False)
    except json.JSONDecodeError:
        start = text.find("{")
        end = text.rfind("}")
        if start != -1 and end > start:
            return json.loads(text[start:end + 1], strict=False)
        raise


def _call_gemini_single(prompt: str) -> dict:
    """Execute one Gemini JSON generation call across healthy keys & models with jitter backoff."""
    active_keys = settings.GEMINI_API_KEYS
    max_key_attempts = max(1, len(active_keys))

    for attempt in range(max_key_attempts):
        client, masked_key = key_pool.get_next_client()

        for model_name in ACTIVE_MODELS:
            if (masked_key, model_name) in key_pool._unsupported_models:
                continue
            try:
                response = client.models.generate_content(
                    model=model_name,
                    contents=prompt,
                    config=types.GenerateContentConfig(
                        response_mime_type="application/json",
                        temperature=0.3,
                    ),
                )
                parsed = _safe_parse_json(response.text)
                key_pool.report_success(masked_key)
                return parsed
            except Exception as e:
                err_str = str(e).lower()
                if "401" in err_str or "unauthenticated" in err_str or "api key not valid" in err_str:
                    print(f"Key {masked_key} invalid (401). Quarantining for 1h and rotating...")
                    key_pool.report_rate_limit(masked_key, cooldown_seconds=3600)
                    break
                elif "404" in err_str or "not_found" in err_str:
                    key_pool._unsupported_models.add((masked_key, model_name))
                    continue
                elif "429" in err_str or "resource_exhausted" in err_str or "quota" in err_str:
                    print(f"Key {masked_key} rate-limited on {model_name}. Cooldown 60s & rotating...")
                    key_pool.report_rate_limit(masked_key, cooldown_seconds=60)
                    break
                elif "503" in err_str or "504" in err_str or "unavailable" in err_str or "deadline" in err_str or "timeout" in err_str:
                    key_pool.report_transient_error(masked_key)
                    backoff = min(2.5, 0.4 * (2 ** min(attempt, 3))) + random.uniform(0.05, 0.45)
                    print(f"Transient error on {model_name}/{masked_key}: {e}. Backing off {backoff:.2f}s...")
                    time.sleep(backoff)
                    continue
                else:
                    key_pool.report_transient_error(masked_key)
                    print(f"Model {model_name} on key {masked_key} error: {e}. Trying next model...")
                    continue

    raise RuntimeError("All Gemini API keys and models in the load balancer pool failed.")


def analyze_viral_moments(
    transcript_text: str,
    num_clips: int = 3,
    video_duration_seconds: float = 0.0,
) -> dict:
    """
    Analyzes speech transcript using chunking (for long videos) + round-robin key pool.
    Automatically fails over across keys and models if rate-limited or overloaded.
    """
    duration_str = f"{round(video_duration_seconds, 1)} seconds" if video_duration_seconds > 0 else "Unknown (use transcript end)"
    chunks = _split_transcript_chunks(transcript_text)
    all_raw_clips: list = []

    for chunk_idx, chunk_text in enumerate(chunks):
        chunk_req = num_clips if len(chunks) == 1 else max(2, (num_clips + len(chunks) - 1) // len(chunks) + 1)
        prompt = f"""# AVER AI — VIRAL SHORTS EXTRACTION ENGINE

You are AVer AI, an expert short-form video editor, content strategist, and audience-retention analyst. Your job is to extract the strongest independent viral moments from a long-form video for YouTube Shorts, Instagram Reels, and TikTok.

## INPUT
- Requested clips: {chunk_req}
- Source video duration: {duration_str}
- Timestamped transcript (part {chunk_idx + 1}/{len(chunks)}):
---
{chunk_text}
---

## 1. CLIP SELECTION & STORY ARC
Extract ALL {chunk_req} distinct, high-retention clips (return the full {chunk_req} clips whenever the video is long enough to fit them). Prioritize moments with:
- A bold claim, surprising fact, or controversial opinion
- Emotional reactions, humor, or relatable personal stories
- Clear educational insights, step-by-step explanations, or strong Q&A
- A complete narrative arc: strong opening hook -> engaging middle -> satisfying payoff/conclusion

## 2. STRICT TIMING & NON-OVERLAP RULES
1. DURATION: Every clip should be 20.0 to 60.0 seconds (or 15.0 to 45.0 seconds if the source video is under 3 minutes).
2. BOUNDARIES: Start and end on complete spoken sentence boundaries from the transcript. Never cut mid-word or mid-sentence.
3. SOURCE BOUNDS: Use exact timestamps from the supplied transcript. Never invent timestamps or exceed the source duration.
4. ZERO OVERLAP: Every clip MUST have a completely separate time range from every other clip. Maintain at least a 2.0-second gap between any two clips. Never merge, overlap, or repeat any part of the video.
5. ACCURATE MATH: duration_seconds must equal end_time_seconds - start_time_seconds.

## 3. CONTENT UNIQUENESS
- Every clip must cover a distinct topic, story, or insight.
- Never repeat the same quote, scene, or overlapping discussion across clips.
- Sort the final "clips" array from highest viral_score to lowest.

## 4. EXACT SPOKEN-WORD & LANGUAGE FIDELITY (CRITICAL)
- full_transcript MUST contain ONLY the exact spoken words from the supplied transcript between start_time_seconds and end_time_seconds, in the exact spoken order and original language (English, Hindi, Hinglish, etc.).
- NEVER paraphrase, translate, summarize, or invent words not present in that interval.
- key_quote must be the exact spoken opening hook sentence from the start of that clip.

## 5. VIRALITY SCORING (1-100)
Evaluate honestly on 3-Second Hook Strength, Curiosity & Pacing, and Value / Emotion / Shareability. Always aim to return all {chunk_req} distinct non-overlapping clips ranked from best to good.

## 6. OUTPUT JSON SCHEMA
Respond ONLY with valid JSON matching this schema (no markdown fences, no extra text):
{{
  "clips": [
    {{
      "clip_number": 1,
      "hook_title": "Short punchy 4-7 word headline",
      "start_time_seconds": 120.0,
      "end_time_seconds": 165.0,
      "start_time_formatted": "02:00",
      "end_time_formatted": "02:45",
      "duration_seconds": 45.0,
      "viral_score": 95,
      "virality_reason": "One sentence explaining the clip's retention potential.",
      "key_quote": "Exact spoken opening hook quote.",
      "social_caption": "Two engaging sentences with a strong call-to-action.",
      "hashtags": ["#ViralShorts", "#Reels", "#Trending", "#TopicTag1", "#TopicTag2"],
      "full_transcript": "Exact verbatim spoken transcript from the selected interval."
    }}
  ]
}}
"""
        parsed = _call_gemini_single(prompt)
        all_raw_clips.extend(parsed.get("clips", []))

    filtered = _filter_unique_non_overlapping_clips(
        all_raw_clips,
        max_clips=num_clips,
        video_duration_seconds=video_duration_seconds,
    )
    print(f"[Gemini] requested={num_clips} chunks={len(chunks)} raw={len(all_raw_clips)} filtered={len(filtered)} dur={round(video_duration_seconds, 1)}s")
    return {"clips": filtered}
