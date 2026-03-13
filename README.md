# Transcribe App

Video/audio transcription web app using Groq and AssemblyAI.

## Stack
- **Frontend**: Next.js + Tailwind CSS → deployed on Vercel
- **Backend**: FastAPI (Python) → deployed on Render.com

## Features
- Upload video/audio file or paste YouTube URL
- Two engines: Groq (fastest) and AssemblyAI (speaker labels)
- Speaker diarization — labels who said what (A, B, C…)
- Download transcript as SRT or TXT
- Copy to clipboard

## Local Development
See `backend/` and `frontend/` folders for setup instructions.
