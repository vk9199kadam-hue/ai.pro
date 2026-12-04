from pydantic import BaseModel, Field
from typing import List, Optional

class TranscriptSegment(BaseModel):
    text: str
    start: float
    duration: float = 3.0

class AnalyzeRequest(BaseModel):
    source_type: str = Field(default="YOUTUBE_URL", description="'YOUTUBE_URL'")
    url: str = Field(..., description="YouTube video URL")
    num_clips: int = Field(default=3, ge=1, le=5, description="Number of viral clips to detect (max 5)")
    transcript_segments: Optional[List[TranscriptSegment]] = None
    skip_server_extraction: bool = False

class WordTimestamp(BaseModel):
    word: str
    start: float  # Normalized relative to clip start
    end: float    # Normalized relative to clip start
    highlight: bool = True

class SocialKit(BaseModel):
    viral_title: str
    caption: str
    hashtags: List[str]
    hashtags_formatted: str
    full_transcript: str

class ViralClip(BaseModel):
    clip_id: Optional[str] = None
    clip_number: int
    hook_title: str
    start_time_seconds: float
    end_time_seconds: float
    start_time_formatted: str
    end_time_formatted: str
    duration_seconds: float
    viral_score: int
    virality_reason: str
    key_quote: str
    preview_url: Optional[str] = None
    social_kit: Optional[SocialKit] = None
    words: Optional[List[WordTimestamp]] = None

class AnalyzeResponse(BaseModel):
    source_id: str
    video_id: Optional[str] = None
    total_clips: int
    clips: List[ViralClip]
    credits_remaining: Optional[int] = None

class PrepareClipRequest(BaseModel):
    clip_id: str
    caption_style: str = "hype_yellow" # hype_yellow, clean_white, neon_glow
    creator_tag: Optional[str] = None

class RenderManifest(BaseModel):
    clip_id: str
    source_url: str
    trim_start: float = 0.0
    trim_end: float = 0.0
    target_width: int = 1080
    target_height: int = 1920
    layout: str = "blurred_fill" # blurred_fill, center_crop, fit_black
    caption_style: str = "hype_yellow" # hype_yellow, clean_white, neon_glow
    captions_enabled: bool = True
    creator_tag: Optional[str] = None
    hook_text: Optional[str] = None
    hook_enabled: bool = True
    hook_duration: Optional[float] = 3.5
    watermark_text: Optional[str] = None
    watermark_enabled: bool = True
    watermark_position: Optional[str] = "bottom_right"
    logo_uri: Optional[str] = None
    logo_base64: Optional[str] = None
    words: List[WordTimestamp] = []

class RenderResponse(BaseModel):
    rendered_url: str
    duration_seconds: float
    width: int = 1080
    height: int = 1920


