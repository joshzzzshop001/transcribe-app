"""
Video/Audio Transcription API — Cloud Edition v1.0.0

Engines:
  groq       — Cloud, fastest, best quality (DEFAULT)
  assemblyai — Cloud, high accuracy, speaker diarization

Designed for deployment on Render.com.
"""

import os
import uuid
import tempfile
import asyncio
import httpx
import subprocess

from fastapi import FastAPI, UploadFile, File, Form, HTTPException
from fastapi.responses import PlainTextResponse
from fastapi.middleware.cors import CORSMiddleware
from dotenv import load_dotenv

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------

load_dotenv()

ASSEMBLYAI_API_KEY = os.getenv("ASSEMBLYAI_API_KEY", "")
GROQ_API_KEY       = os.getenv("GROQ_API_KEY", "")

ASSEMBLYAI_BASE = "https://api.assemblyai.com/v2"
GROQ_BASE       = "https://api.groq.com/openai/v1"

VALID_ENGINES  = {"assemblyai", "groq"}
DEFAULT_ENGINE = "groq"

ALLOWED_VIDEO_EXTENSIONS = {".mp4", ".mov", ".avi", ".mkv", ".webm"}
ALLOWED_AUDIO_EXTENSIONS = {".mp3", ".aac", ".wav"}
ALLOWED_EXTENSIONS       = ALLOWED_VIDEO_EXTENSIONS | ALLOWED_AUDIO_EXTENSIONS

# ---------------------------------------------------------------------------
# App bootstrap
# ---------------------------------------------------------------------------

app = FastAPI(
    title="Transcribe Cloud API",
    description="Upload a video/audio file or YouTube URL. Engines: groq (default), assemblyai.",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

transcript_store: dict[str, dict] = {}


# ---------------------------------------------------------------------------
# Validation helpers
# ---------------------------------------------------------------------------

def validate_extension(filename: str) -> str:
    ext = os.path.splitext(filename)[1].lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file type '{ext}'. Allowed: {', '.join(sorted(ALLOWED_EXTENSIONS))}",
        )
    return ext


def validate_engine(engine: str) -> str:
    engine = engine.strip().lower()
    if engine not in VALID_ENGINES:
        raise HTTPException(
            status_code=400,
            detail=f"Unknown engine '{engine}'. Choose from: {', '.join(sorted(VALID_ENGINES))}",
        )
    return engine


# ---------------------------------------------------------------------------
# Audio conversion via ffmpeg
# ---------------------------------------------------------------------------

def extract_audio_to_wav(input_path: str, output_path: str) -> None:
    """16-bit 16kHz mono WAV — used by AssemblyAI."""
    cmd = [
        "ffmpeg", "-y",
        "-i", input_path,
        "-vn", "-acodec", "pcm_s16le",
        "-ar", "16000", "-ac", "1",
        output_path,
    ]
    result = subprocess.run(cmd, capture_output=True, text=True)
    if result.returncode != 0:
        raise HTTPException(status_code=500, detail=f"ffmpeg failed: {result.stderr[-500:]}")


def extract_audio_to_mp3(input_path: str, output_path: str) -> None:
    """Compressed MP3 at 64kbps — used by Groq (25MB file size limit)."""
    cmd = [
        "ffmpeg", "-y",
        "-i", input_path,
        "-vn", "-acodec", "mp3",
        "-ar", "16000", "-ac", "1",
        "-b:a", "64k",
        output_path,
    ]
    result = subprocess.run(cmd, capture_output=True, text=True)
    if result.returncode != 0:
        raise HTTPException(status_code=500, detail=f"ffmpeg failed: {result.stderr[-500:]}")


# ---------------------------------------------------------------------------
# YouTube download
# ---------------------------------------------------------------------------

def download_youtube_audio(url: str, output_wav: str) -> None:
    tmp_template = output_wav.replace(".wav", ".%(ext)s")
    cmd = [
        "yt-dlp", "--no-playlist",
        "--ffmpeg-location", "/usr/bin",
        "--force-overwrites",
        "-f", "bestaudio[ext=webm]/bestaudio[ext=m4a]/bestaudio",
        "--postprocessor-args", "ffmpeg:-ar 16000 -ac 1",
        "-x", "--audio-format", "wav", "--audio-quality", "0",
        "-o", tmp_template, url,
    ]
    result = subprocess.run(cmd, capture_output=True, text=True)
    if result.returncode != 0:
        raise HTTPException(
            status_code=400,
            detail=f"yt-dlp failed: {result.stdout[-300:]} {result.stderr[-300:]}",
        )

    if not os.path.exists(output_wav):
        base = output_wav.replace(".wav", "")
        candidates = [f for f in os.listdir(os.path.dirname(base) or ".")
                      if f.startswith(os.path.basename(base))]
        if not candidates:
            raise HTTPException(status_code=500, detail="yt-dlp produced no output file.")
        os.rename(os.path.join(os.path.dirname(base) or ".", candidates[0]), output_wav)


# ---------------------------------------------------------------------------
# SRT helpers
# ---------------------------------------------------------------------------

def ms_to_srt_time(ms: int) -> str:
    seconds, milliseconds = divmod(int(ms), 1000)
    minutes, seconds      = divmod(seconds, 60)
    hours,   minutes      = divmod(minutes, 60)
    return f"{hours:02}:{minutes:02}:{seconds:02},{milliseconds:03}"


def transcript_to_srt(transcript: dict, words_per_block: int = 10) -> str:
    words = transcript.get("words", [])
    if not words:
        return ""
    blocks = []
    for i in range(0, len(words), words_per_block):
        chunk = words[i: i + words_per_block]
        start = ms_to_srt_time(chunk[0]["start"])
        end   = ms_to_srt_time(chunk[-1]["end"])
        text  = " ".join(w["text"] for w in chunk)
        blocks.append(f"{i // words_per_block + 1}\n{start} --> {end}\n{text}\n")
    return "\n".join(blocks)


# ===========================================================================
# ENGINE A — AssemblyAI (cloud, speaker diarization)
# ===========================================================================

def _assemblyai_headers() -> dict:
    if not ASSEMBLYAI_API_KEY:
        raise HTTPException(status_code=500, detail="ASSEMBLYAI_API_KEY not set.")
    return {"Authorization": f"Bearer {ASSEMBLYAI_API_KEY}"}


async def transcribe_with_assemblyai(
    wav_path: str,
    language: str = "auto",
    prompt_hint: str = "",
    speaker_labels: bool = False,
) -> dict:
    headers = _assemblyai_headers()

    async with httpx.AsyncClient(
        timeout=httpx.Timeout(30, read=300, write=600, connect=30)
    ) as client:
        with open(wav_path, "rb") as f:
            audio_bytes = f.read()

        up = await client.post(
            f"{ASSEMBLYAI_BASE}/upload",
            content=audio_bytes,
            headers={
                "Authorization": ASSEMBLYAI_API_KEY,
                "Content-Type": "application/octet-stream",
            },
        )
        if up.status_code != 200:
            raise HTTPException(
                status_code=502,
                detail=f"AssemblyAI upload failed {up.status_code}: {up.text[:300]}",
            )
        audio_url = up.json()["upload_url"]

        payload: dict = {
            "audio_url":      audio_url,
            "punctuate":      True,
            "format_text":    True,
            "speech_models":  ["universal-2"],
            "speaker_labels": speaker_labels,
        }
        if language != "auto":
            payload["language_code"] = language

        tx = await client.post(
            f"{ASSEMBLYAI_BASE}/transcript", headers=headers, json=payload
        )
        if tx.status_code != 200:
            raise HTTPException(
                status_code=502,
                detail=f"AssemblyAI submit failed {tx.status_code}: {tx.text[:300]}",
            )
        transcript_id = tx.json()["id"]

    async with httpx.AsyncClient(timeout=30) as client:
        while True:
            resp = await client.get(
                f"{ASSEMBLYAI_BASE}/transcript/{transcript_id}", headers=headers
            )
            resp.raise_for_status()
            data = resp.json()
            if data["status"] == "completed":
                break
            if data["status"] == "error":
                raise HTTPException(
                    status_code=500,
                    detail=f"AssemblyAI error: {data.get('error')}",
                )
            await asyncio.sleep(3)

    words = [
        {
            "text":    w["text"],
            "start":   w["start"],
            "end":     w["end"],
            "speaker": w.get("speaker", ""),
        }
        for w in data.get("words", [])
    ]

    return {
        "transcript_id":  transcript_id,
        "status":         "completed",
        "text":           data.get("text", ""),
        "words":          words,
        "audio_duration": data.get("audio_duration"),
        "engine_used":    "assemblyai",
    }


# ===========================================================================
# ENGINE B — Groq (cloud, whisper-large-v3)
# ===========================================================================

async def transcribe_with_groq(
    mp3_path: str,
    language: str = "auto",
    prompt_hint: str = "",
) -> dict:
    if not GROQ_API_KEY:
        raise HTTPException(
            status_code=500,
            detail="GROQ_API_KEY not set — get a free key at console.groq.com",
        )

    file_size_mb = os.path.getsize(mp3_path) / (1024 * 1024)
    if file_size_mb > 24:
        raise HTTPException(
            status_code=400,
            detail=f"Audio is {file_size_mb:.1f}MB — Groq limit is 25MB. Try a shorter clip.",
        )

    filename = os.path.basename(mp3_path)

    def _run_groq() -> dict:
        with open(mp3_path, "rb") as f:
            audio_bytes = f.read()

        files: dict = {
            "file":            (filename, audio_bytes, "audio/mpeg"),
            "model":           (None, "whisper-large-v3"),
            "response_format": (None, "verbose_json"),
        }
        if language != "auto":
            files["language"] = (None, language)
        if prompt_hint:
            files["prompt"] = (None, prompt_hint)

        with httpx.Client(timeout=120) as client:
            resp = client.post(
                f"{GROQ_BASE}/audio/transcriptions",
                headers={"Authorization": f"Bearer {GROQ_API_KEY}"},
                files=files,
            )

        if resp.status_code != 200:
            raise HTTPException(
                status_code=502,
                detail=f"Groq API error {resp.status_code}: {resp.text[:300]}",
            )
        return resp.json()

    raw   = await asyncio.to_thread(_run_groq)
    words = [
        {
            "text":    w.get("word", "").strip(),
            "start":   int(float(w.get("start", 0)) * 1000),
            "end":     int(float(w.get("end",   0)) * 1000),
            "speaker": "",
        }
        for w in raw.get("words", [])
    ]

    return {
        "transcript_id":  str(uuid.uuid4()),
        "status":         "completed",
        "text":           raw.get("text", "").strip(),
        "words":          words,
        "audio_duration": words[-1]["end"] / 1000 if words else None,
        "engine_used":    "groq",
    }


# ===========================================================================
# Core pipeline
# ===========================================================================

async def run_pipeline(
    source_path:    str,
    engine:         str,
    language:       str  = "auto",
    prompt_hint:    str  = "",
    speaker_labels: bool = False,
    cleanup_source: bool = True,
    source_is_wav:  bool = False,
) -> dict:
    use_mp3 = (engine == "groq")
    suffix  = ".mp3" if use_mp3 else ".wav"

    tmp_fd, tmp_audio_path = tempfile.mkstemp(suffix=suffix)
    os.close(tmp_fd)

    audio_path = source_path if (source_is_wav and not use_mp3) else tmp_audio_path

    try:
        if not (source_is_wav and not use_mp3):
            if use_mp3:
                extract_audio_to_mp3(source_path, tmp_audio_path)
            else:
                extract_audio_to_wav(source_path, tmp_audio_path)

        if engine == "assemblyai":
            result = await transcribe_with_assemblyai(
                audio_path,
                language=language,
                prompt_hint=prompt_hint,
                speaker_labels=speaker_labels,
            )
        else:
            result = await transcribe_with_groq(
                audio_path,
                language=language,
                prompt_hint=prompt_hint,
            )

        tid = result["transcript_id"]
        transcript_store[tid] = {"text": result["text"], "words": result["words"]}

        return {
            "transcript_id":  tid,
            "status":         result["status"],
            "text":           result["text"],
            "words":          result["words"],
            "audio_duration": result["audio_duration"],
            "engine_used":    result["engine_used"],
        }

    finally:
        if audio_path != source_path and os.path.exists(tmp_audio_path):
            os.remove(tmp_audio_path)
        if cleanup_source and os.path.exists(source_path):
            os.remove(source_path)


# ===========================================================================
# Routes
# ===========================================================================

@app.get("/", tags=["Health"])
async def root():
    return {"status": "ok", "message": "Transcribe Cloud API v1.0 is running."}


@app.post("/transcribe/upload", tags=["Transcription"])
async def transcribe_upload(
    file:           UploadFile = File(...),
    engine:         str        = Form(DEFAULT_ENGINE),
    language:       str        = Form("auto"),
    prompt_hint:    str        = Form(""),
    speaker_labels: str        = Form("false"),
):
    validate_extension(file.filename)
    engine = validate_engine(engine)

    suffix = os.path.splitext(file.filename)[1].lower()
    with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
        tmp.write(await file.read())
        tmp_path = tmp.name

    return await run_pipeline(
        tmp_path,
        engine=engine,
        language=language,
        prompt_hint=prompt_hint,
        speaker_labels=(speaker_labels.lower() == "true"),
        cleanup_source=True,
    )


@app.post("/transcribe/youtube", tags=["Transcription"])
async def transcribe_youtube(
    url:            str = Form(...),
    engine:         str = Form(DEFAULT_ENGINE),
    language:       str = Form("auto"),
    prompt_hint:    str = Form(""),
    speaker_labels: str = Form("false"),
):
    if "youtube.com" not in url and "youtu.be" not in url:
        raise HTTPException(status_code=400, detail="URL does not look like a YouTube link.")
    engine = validate_engine(engine)

    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
        wav_path = tmp.name

    try:
        download_youtube_audio(url, wav_path)
        return await run_pipeline(
            wav_path,
            engine=engine,
            language=language,
            prompt_hint=prompt_hint,
            speaker_labels=(speaker_labels.lower() == "true"),
            cleanup_source=True,
            source_is_wav=True,
        )
    except HTTPException:
        if os.path.exists(wav_path):
            os.remove(wav_path)
        raise


# ---------------------------------------------------------------------------
# Download endpoints
# ---------------------------------------------------------------------------

@app.get("/download/srt/{transcript_id}", tags=["Download"], response_class=PlainTextResponse)
async def download_srt(transcript_id: str):
    transcript = transcript_store.get(transcript_id)
    if not transcript:
        raise HTTPException(status_code=404, detail="Transcript not found.")
    return PlainTextResponse(
        content=transcript_to_srt(transcript),
        media_type="text/plain",
        headers={"Content-Disposition": f'attachment; filename="{transcript_id}.srt"'},
    )


@app.get("/download/txt/{transcript_id}", tags=["Download"], response_class=PlainTextResponse)
async def download_txt(transcript_id: str):
    transcript = transcript_store.get(transcript_id)
    if not transcript:
        raise HTTPException(status_code=404, detail="Transcript not found.")
    return PlainTextResponse(
        content=transcript.get("text", ""),
        media_type="text/plain",
        headers={"Content-Disposition": f'attachment; filename="{transcript_id}.txt"'},
    )
