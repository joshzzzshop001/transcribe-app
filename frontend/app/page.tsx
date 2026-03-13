"use client";

import React, {
  useState,
  useCallback,
  useRef,
  DragEvent,
  ChangeEvent,
} from "react";

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

const ACCEPTED_EXTENSIONS = [
  ".mp4", ".mov", ".avi", ".mkv", ".webm",
  ".mp3", ".aac", ".wav",
];

type Engine = "assemblyai" | "groq";
type LanguageCode = "auto" | "en" | "id" | "es" | "fr" | "de" | "ja" | "zh" | "ar" | "pt" | "ko";

const LANGUAGES: { value: LanguageCode; label: string }[] = [
  { value: "auto", label: "Auto Detect" },
  { value: "en",   label: "English" },
  { value: "id",   label: "Indonesian" },
  { value: "es",   label: "Spanish" },
  { value: "fr",   label: "French" },
  { value: "de",   label: "German" },
  { value: "ja",   label: "Japanese" },
  { value: "zh",   label: "Chinese" },
  { value: "ar",   label: "Arabic" },
  { value: "pt",   label: "Portuguese" },
  { value: "ko",   label: "Korean" },
];

interface WordStamp {
  text: string;
  start: number;
  end: number;
  speaker?: string;
}

interface TranscriptResult {
  transcript_id: string;
  status: string;
  text: string;
  words: WordStamp[];
  audio_duration: number | null;
  engine_used: Engine;
}

type PageState = "idle" | "selected" | "uploading" | "done" | "error";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function msToTimestamp(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const m = Math.floor(totalSec / 60).toString().padStart(2, "0");
  const s = (totalSec % 60).toString().padStart(2, "0");
  return `${m}:${s}`;
}

function isAcceptedFile(file: File): boolean {
  const lower = file.name.toLowerCase();
  return ACCEPTED_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

const SPEAKER_COLORS: Record<string, string> = {
  A: "text-amber-400 border-amber-400/40 bg-amber-400/8",
  B: "text-sky-400 border-sky-400/40 bg-sky-400/8",
  C: "text-emerald-400 border-emerald-400/40 bg-emerald-400/8",
  D: "text-violet-400 border-violet-400/40 bg-violet-400/8",
  E: "text-rose-400 border-rose-400/40 bg-rose-400/8",
};

function speakerColor(speaker: string): string {
  const key = speaker.replace("SPEAKER_", "").trim().slice(-1).toUpperCase();
  return SPEAKER_COLORS[key] ?? "text-zinc-400 border-zinc-400/40 bg-zinc-400/8";
}

// ── DropZone ──────────────────────────────────────────────────────

function DropZone({ file, onFile, disabled }: { file: File | null; onFile: (f: File) => void; disabled: boolean }) {
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleDrop = useCallback((e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    if (disabled) return;
    const dropped = e.dataTransfer.files[0];
    if (dropped && isAcceptedFile(dropped)) onFile(dropped);
  }, [disabled, onFile]);

  return (
    <div
      role="button" tabIndex={0}
      onClick={() => !disabled && inputRef.current?.click()}
      onKeyDown={(e) => e.key === "Enter" && !disabled && inputRef.current?.click()}
      onDragOver={(e) => { e.preventDefault(); if (!disabled) setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
      className={[
        "relative flex flex-col items-center justify-center gap-5",
        "rounded-2xl border-2 border-dashed px-8 py-14 text-center",
        "transition-all duration-300 cursor-pointer select-none",
        disabled ? "border-zinc-700 opacity-50 cursor-not-allowed"
          : dragging ? "border-amber-400 bg-amber-400/5 scale-[1.01]"
          : file ? "border-emerald-500 bg-emerald-500/5"
          : "border-zinc-600 hover:border-zinc-400 hover:bg-white/[0.02]",
      ].join(" ")}
    >
      {["top-0 left-0","top-0 right-0","bottom-0 left-0","bottom-0 right-0"].map((pos, i) => (
        <span key={i} className={`absolute ${pos} w-4 h-4 border-zinc-400 opacity-40`}
          style={{
            borderTopWidth: pos.includes("top") ? 2 : 0,
            borderBottomWidth: pos.includes("bottom") ? 2 : 0,
            borderLeftWidth: pos.includes("left") ? 2 : 0,
            borderRightWidth: pos.includes("right") ? 2 : 0,
          }} />
      ))}
      <div className={["flex h-16 w-16 items-center justify-center rounded-2xl transition-colors duration-300",
        file ? "bg-emerald-500/15 text-emerald-400" : "bg-zinc-800 text-zinc-400"].join(" ")}>
        {file
          ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-8 h-8"><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>
          : <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className="w-8 h-8"><path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5" /></svg>
        }
      </div>
      {file ? (
        <div className="space-y-1">
          <p className="font-semibold text-white tracking-tight text-lg break-all">{file.name}</p>
          <p className="text-sm text-zinc-400 font-mono">{formatBytes(file.size)}</p>
          <p className="text-xs text-zinc-500">Click or drop to replace</p>
        </div>
      ) : (
        <div className="space-y-2">
          <p className="font-semibold text-zinc-200 text-base">{dragging ? "Release to upload" : "Drop your file here"}</p>
          <p className="text-sm text-zinc-500">or click to browse</p>
          <p className="text-xs text-zinc-600">MP4 · MOV · AVI · MKV · WEBM · MP3 · AAC · WAV</p>
        </div>
      )}
      <input ref={inputRef} type="file" accept={ACCEPTED_EXTENSIONS.join(",")}
        className="hidden" onChange={(e: ChangeEvent<HTMLInputElement>) => {
          const picked = e.target.files?.[0];
          if (picked && isAcceptedFile(picked)) onFile(picked);
        }} disabled={disabled} />
    </div>
  );
}

// ── Engine selector ───────────────────────────────────────────────

function EngineSelector({ value, onChange, disabled }: { value: Engine; onChange: (e: Engine) => void; disabled: boolean }) {
  const options = [
    { id: "groq" as Engine,       label: "Groq",       desc: "Cloud · fastest · best quality" },
    { id: "assemblyai" as Engine, label: "AssemblyAI", desc: "Cloud · speaker labels" },
  ];
  return (
    <div className="flex gap-3">
      {options.map((opt) => (
        <button key={opt.id} type="button" disabled={disabled} onClick={() => onChange(opt.id)}
          className={["flex-1 rounded-xl border px-4 py-3 text-left transition-all duration-200 disabled:opacity-40 disabled:cursor-not-allowed",
            value === opt.id ? "border-amber-400/60 bg-amber-400/8 text-white" : "border-zinc-700 bg-zinc-800/60 text-zinc-400 hover:border-zinc-500 hover:text-zinc-200"].join(" ")}>
          <span className="block text-sm font-semibold tracking-tight">{opt.label}</span>
          <span className="block text-xs opacity-60 mt-0.5">{opt.desc}</span>
        </button>
      ))}
    </div>
  );
}

// ── Language selector ─────────────────────────────────────────────

function LanguageSelector({ value, onChange, disabled }: { value: LanguageCode; onChange: (l: LanguageCode) => void; disabled: boolean }) {
  return (
    <div className="space-y-2">
      <label htmlFor="language-select" className="block text-xs font-semibold uppercase tracking-widest text-zinc-500">Language</label>
      <div className="relative">
        <select id="language-select" value={value} disabled={disabled}
          onChange={(e) => onChange(e.target.value as LanguageCode)}
          className={["w-full appearance-none rounded-xl border bg-zinc-800/80 px-4 py-3 text-sm text-zinc-200 transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-amber-400/50 focus:ring-offset-2 focus:ring-offset-zinc-900",
            disabled ? "border-zinc-700 opacity-40 cursor-not-allowed" : "border-zinc-700 hover:border-zinc-500 cursor-pointer"].join(" ")}>
          {LANGUAGES.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
        </select>
        <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center">
          <svg viewBox="0 0 16 16" fill="currentColor" className="w-3.5 h-3.5 text-zinc-500">
            <path fillRule="evenodd" clipRule="evenodd" d="M4.22 6.22a.75.75 0 011.06 0L8 8.94l2.72-2.72a.75.75 0 111.06 1.06l-3.25 3.25a.75.75 0 01-1.06 0L4.22 7.28a.75.75 0 010-1.06z" />
          </svg>
        </span>
      </div>
      <p className="text-xs text-zinc-600">Language selection improves accuracy. AssemblyAI detects language automatically.</p>
    </div>
  );
}

// ── Speaker labels toggle ─────────────────────────────────────────

function SpeakerToggle({ value, onChange, disabled, engine }: { value: boolean; onChange: (v: boolean) => void; disabled: boolean; engine: Engine }) {
  const unavailable = engine !== "assemblyai";
  return (
    <div className={["flex items-center justify-between rounded-xl border px-4 py-3 transition-all duration-200",
      unavailable ? "border-zinc-800 opacity-40" : "border-zinc-700 bg-zinc-800/40"].join(" ")}>
      <div>
        <p className="text-sm font-semibold text-zinc-200">Speaker Labels</p>
        <p className="text-xs text-zinc-500 mt-0.5">
          {unavailable ? "Only available with AssemblyAI" : "Label who said what (A, B, C…)"}
        </p>
      </div>
      <button type="button" disabled={disabled || unavailable} onClick={() => onChange(!value)}
        className={["relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors duration-200 focus:outline-none disabled:cursor-not-allowed",
          value && !unavailable ? "bg-amber-400" : "bg-zinc-700"].join(" ")}>
        <span className={["pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow transform transition-transform duration-200",
          value && !unavailable ? "translate-x-5" : "translate-x-0"].join(" ")} />
      </button>
    </div>
  );
}

// ── LoadingSpinner ────────────────────────────────────────────────

function LoadingSpinner() {
  return (
    <div className="flex flex-col items-center gap-6 py-10">
      <div className="relative h-16 w-16">
        <span className="absolute inset-0 rounded-full border-2 border-amber-400/20" />
        <span className="absolute inset-0 rounded-full border-t-2 border-amber-400 animate-spin" />
        <span className="absolute inset-2 rounded-full border-2 border-amber-400/10" />
        <span className="absolute inset-2 rounded-full border-t-2 border-amber-300/70 animate-spin"
          style={{ animationDuration: "0.75s", animationDirection: "reverse" }} />
      </div>
      <div className="text-center space-y-1">
        <p className="text-white font-semibold tracking-tight">Transcribing…</p>
        <p className="text-zinc-500 text-sm">This may take a moment depending on file length</p>
      </div>
      <div className="flex gap-1.5">
        {[0,1,2].map((i) => (
          <span key={i} className="h-1.5 w-1.5 rounded-full bg-amber-400 animate-bounce"
            style={{ animationDelay: `${i * 0.15}s` }} />
        ))}
      </div>
    </div>
  );
}

// ── WordTimeline ──────────────────────────────────────────────────

function WordTimeline({ words, fullText, audioDuration }: { words: WordStamp[]; fullText: string; audioDuration: number | null }) {
  const CHUNK = 12;
  const hasSpeakers = words.some((w) => w.speaker && w.speaker !== "");

  if (words.length === 0) {
    return (
      <div className="rounded-2xl bg-zinc-800/60 border border-zinc-700 p-6">
        <p className="text-zinc-200 leading-7 text-sm whitespace-pre-wrap">{fullText}</p>
      </div>
    );
  }

  interface Seg { speaker: string; words: WordStamp[]; }
  const segments: Seg[] = [];

  if (hasSpeakers) {
    let cur: Seg = { speaker: words[0].speaker ?? "", words: [words[0]] };
    for (let i = 1; i < words.length; i++) {
      const sp = words[i].speaker ?? "";
      if (sp === cur.speaker) { cur.words.push(words[i]); }
      else { segments.push(cur); cur = { speaker: sp, words: [words[i]] }; }
    }
    segments.push(cur);
  } else {
    for (let i = 0; i < words.length; i += CHUNK) {
      segments.push({ speaker: "", words: words.slice(i, i + CHUNK) });
    }
  }

  return (
    <div className="rounded-2xl bg-zinc-800/60 border border-zinc-700 overflow-hidden">
      {audioDuration != null && (
        <div className="flex items-center gap-2 border-b border-zinc-700 px-5 py-3">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          <span className="text-xs text-zinc-400 font-mono">Duration: {msToTimestamp(audioDuration * 1000)}</span>
        </div>
      )}
      <div className="p-5 space-y-4">
        {segments.map((seg, si) => (
          <div key={si} className="flex gap-3 group">
            <div className="flex flex-col items-start gap-1 shrink-0">
              <span className="font-mono text-[11px] text-amber-400/70 bg-amber-400/8 rounded px-1.5 py-0.5 leading-5 border border-amber-400/15 transition-colors group-hover:text-amber-400 group-hover:border-amber-400/40">
                {msToTimestamp(seg.words[0].start)}
              </span>
              {seg.speaker && (
                <span className={`font-mono text-[10px] rounded px-1.5 py-0.5 leading-5 border font-bold ${speakerColor(seg.speaker)}`}>
                  {seg.speaker.replace("SPEAKER_", "")}
                </span>
              )}
            </div>
            <p className="text-zinc-200 leading-7 text-sm">
              {seg.words.map((w, wi) => <span key={wi}>{w.text} </span>)}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── DownloadBar ───────────────────────────────────────────────────

function DownloadBar({ transcriptId, engineUsed, fullText }: { transcriptId: string; engineUsed: Engine; fullText: string }) {
  const [copied, setCopied] = useState(false);
  const downloadUrl = (fmt: "srt" | "txt") => `${API_BASE}/download/${fmt}/${transcriptId}`;

  const handleCopy = async () => {
    try { await navigator.clipboard.writeText(fullText); }
    catch {
      const el = document.createElement("textarea");
      el.value = fullText;
      document.body.appendChild(el); el.select();
      document.execCommand("copy"); document.body.removeChild(el);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="flex flex-col gap-3 rounded-2xl bg-zinc-800/40 border border-zinc-700 px-5 py-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-xs text-zinc-500">
          <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
          Transcribed with <span className="font-semibold text-zinc-300 capitalize ml-1">{engineUsed}</span>
        </div>
        <button type="button" onClick={handleCopy}
          className={["inline-flex items-center gap-2 rounded-xl px-3 py-1.5 text-xs font-semibold tracking-tight transition-all duration-200",
            copied ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/40" : "bg-zinc-700 text-zinc-300 hover:bg-zinc-600 border border-zinc-600"].join(" ")}>
          {copied
            ? <><svg viewBox="0 0 16 16" fill="currentColor" className="w-3.5 h-3.5"><path fillRule="evenodd" clipRule="evenodd" d="M12.416 3.376a.75.75 0 0 1 .208 1.04l-5 7.5a.75.75 0 0 1-1.154.114l-3-3a.75.75 0 0 1 1.06-1.06l2.353 2.353 4.493-6.74a.75.75 0 0 1 1.04-.207Z" /></svg>Copied!</>
            : <><svg viewBox="0 0 16 16" fill="currentColor" className="w-3.5 h-3.5"><path d="M4 2a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V2Zm2-1a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V2a1 1 0 0 0-1-1H6ZM0 6a2 2 0 0 1 2-2v1a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1h1a2 2 0 0 1-2 2H2a2 2 0 0 1-2-2V6Z" /></svg>Copy Text</>
          }
        </button>
      </div>
      <div className="flex gap-2">
        {(["srt","txt"] as const).map((fmt) => (
          <a key={fmt} href={downloadUrl(fmt)} target="_blank" rel="noopener noreferrer"
            className={["inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold tracking-tight transition-all duration-200",
              fmt === "srt" ? "bg-amber-400 text-zinc-900 hover:bg-amber-300 shadow-lg shadow-amber-400/20" : "bg-zinc-700 text-zinc-200 hover:bg-zinc-600 border border-zinc-600"].join(" ")}>
            <svg viewBox="0 0 16 16" fill="currentColor" className="w-3.5 h-3.5">
              <path d="M7.47 10.78a.75.75 0 001.06 0l3.75-3.75a.75.75 0 00-1.06-1.06L8.75 8.44V2a.75.75 0 00-1.5 0v6.44L4.78 5.97a.75.75 0 00-1.06 1.06l3.75 3.75zM3.75 13a.75.75 0 000 1.5h8.5a.75.75 0 000-1.5h-8.5z" />
            </svg>
            Download {fmt.toUpperCase()}
          </a>
        ))}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// 4. Main page component
// ─────────────────────────────────────────────────────────────────

export default function TranscribePage() {
  const [pageState, setPageState]         = useState<PageState>("idle");
  const [file, setFile]                   = useState<File | null>(null);
  const [engine, setEngine]               = useState<Engine>("groq");
  const [language, setLanguage]           = useState<LanguageCode>("auto");
  const [inputMode, setInputMode]         = useState<"file" | "youtube">("file");
  const [youtubeUrl, setYoutubeUrl]       = useState<string>("");
  const [speakerLabels, setSpeakerLabels] = useState<boolean>(false);
  const [result, setResult]               = useState<TranscriptResult | null>(null);
  const [errorMsg, setErrorMsg]           = useState<string>("");

  const handleFile  = (f: File) => { setFile(f); setPageState("selected"); setResult(null); setErrorMsg(""); };
  const handleReset = () => { setFile(null); setResult(null); setErrorMsg(""); setPageState("idle"); };

  const handleTranscribe = async () => {
    if (inputMode === "file" && !file) return;
    if (inputMode === "youtube" && !youtubeUrl.trim()) return;
    setPageState("uploading");
    setErrorMsg("");
    try {
      const formData = new FormData();
      formData.append("engine", engine);
      formData.append("language", language);
      formData.append("speaker_labels", speakerLabels && engine === "assemblyai" ? "true" : "false");
      let endpoint = "";
      if (inputMode === "file") { formData.append("file", file!); endpoint = `${API_BASE}/transcribe/upload`; }
      else { formData.append("url", youtubeUrl.trim()); endpoint = `${API_BASE}/transcribe/youtube`; }
      const response = await fetch(endpoint, { method: "POST", body: formData });
      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        throw new Error(err.detail ?? `Server error: ${response.status}`);
      }
      const data: TranscriptResult = await response.json();
      setResult(data);
      setPageState("done");
    } catch (e: unknown) {
      setErrorMsg(e instanceof Error ? e.message : "An unexpected error occurred.");
      setPageState("error");
    }
  };

  const isUploading = pageState === "uploading";
  const isDone      = pageState === "done";
  const isError     = pageState === "error";
  const canSubmit   = inputMode === "file" ? !!file : !!youtubeUrl.trim();

  return (
    <div className="min-h-screen bg-zinc-950 text-white"
         style={{ backgroundImage: "radial-gradient(circle at 50% 0%, #1c1917 0%, #09090b 60%)" }}>
      <div className="h-px w-full bg-gradient-to-r from-transparent via-amber-400/40 to-transparent" />
      <main className="mx-auto max-w-2xl px-4 py-16 sm:py-24">

        <header className="mb-12 text-center">
          <div className="inline-flex items-center justify-center h-12 w-12 rounded-2xl bg-amber-400 text-zinc-900 font-black text-lg mb-6 shadow-xl shadow-amber-400/25">T</div>
          <h1 className="text-3xl sm:text-4xl font-black tracking-tighter text-white mb-3" style={{ fontFamily: "'Georgia','Times New Roman',serif" }}>Transcribe</h1>
          <p className="text-zinc-400 text-sm max-w-sm mx-auto leading-relaxed">Upload a video or audio file and get an accurate, timestamped transcript in seconds.</p>
        </header>

        <div className="rounded-3xl border border-zinc-800 bg-zinc-900/80 backdrop-blur-sm shadow-2xl shadow-black/40 overflow-hidden">
          <div className="flex items-center gap-3 border-b border-zinc-800 px-6 py-4">
            <div className="flex gap-1.5">
              {["bg-red-500","bg-yellow-500","bg-green-500"].map((c,i) => <span key={i} className={`h-2.5 w-2.5 rounded-full ${c} opacity-70`} />)}
            </div>
            <span className="text-xs text-zinc-600 font-mono ml-1">
              {isDone && result ? result.transcript_id.slice(0,16)+"…" : "new-transcription"}
            </span>
          </div>

          <div className="p-6 space-y-5">
            {!isUploading && !isDone && (
              <>
                <div className="flex rounded-xl overflow-hidden border border-zinc-700">
                  {(["file","youtube"] as const).map((mode) => (
                    <button key={mode} type="button" onClick={() => setInputMode(mode)}
                      className={["flex-1 py-2.5 text-sm font-semibold transition-colors duration-200",
                        inputMode === mode ? "bg-zinc-700 text-white" : "bg-transparent text-zinc-500 hover:text-zinc-300"].join(" ")}>
                      {mode === "file" ? "📁 Upload File" : "▶️ YouTube URL"}
                    </button>
                  ))}
                </div>

                {inputMode === "file"
                  ? <DropZone file={file} onFile={handleFile} disabled={isUploading} />
                  : (
                    <div className="space-y-2">
                      <input type="url" placeholder="https://www.youtube.com/watch?v=..." value={youtubeUrl}
                        onChange={(e) => setYoutubeUrl(e.target.value)} disabled={isUploading}
                        className="w-full rounded-xl border border-zinc-700 bg-zinc-800/80 px-4 py-4 text-sm text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:ring-2 focus:ring-amber-400/50 focus:ring-offset-2 focus:ring-offset-zinc-900 disabled:opacity-40 disabled:cursor-not-allowed" />
                      <p className="text-xs text-zinc-600">Paste any YouTube video URL — audio is extracted automatically</p>
                    </div>
                  )
                }

                <div className="space-y-2">
                  <label className="block text-xs font-semibold uppercase tracking-widest text-zinc-500">Engine</label>
                  <EngineSelector value={engine} onChange={setEngine} disabled={isUploading} />
                </div>

                <LanguageSelector value={language} onChange={setLanguage} disabled={isUploading} />

                <SpeakerToggle value={speakerLabels} onChange={setSpeakerLabels} disabled={isUploading} engine={engine} />

                {isError && (
                  <div className="flex items-start gap-3 rounded-xl bg-red-500/10 border border-red-500/30 px-4 py-3">
                    <svg viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4 text-red-400 mt-0.5 shrink-0">
                      <path fillRule="evenodd" clipRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-8-5a.75.75 0 01.75.75v4.5a.75.75 0 01-1.5 0v-4.5A.75.75 0 0110 5zm0 10a1 1 0 100-2 1 1 0 000 2z" />
                    </svg>
                    <p className="text-sm text-red-300">{errorMsg}</p>
                  </div>
                )}

                <button type="button" disabled={!canSubmit || isUploading} onClick={handleTranscribe}
                  className={["w-full rounded-xl py-3.5 text-sm font-bold tracking-tight transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-amber-400/50 focus:ring-offset-2 focus:ring-offset-zinc-900",
                    canSubmit && !isUploading ? "bg-amber-400 text-zinc-900 hover:bg-amber-300 shadow-lg shadow-amber-400/20 active:scale-[0.98]" : "bg-zinc-800 text-zinc-600 cursor-not-allowed"].join(" ")}>
                  Upload &amp; Transcribe
                </button>
              </>
            )}

            {isUploading && <LoadingSpinner />}

            {isDone && result && (
              <div className="space-y-4">
                <div className="flex items-center gap-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 px-4 py-3">
                  <svg viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4 text-emerald-400 shrink-0">
                    <path fillRule="evenodd" clipRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.857-9.809a.75.75 0 00-1.214-.882l-3.483 4.79-1.88-1.88a.75.75 0 10-1.06 1.061l2.5 2.5a.75.75 0 001.137-.089l4-5.5z" />
                  </svg>
                  <span className="text-sm text-emerald-300 font-medium">Transcription complete</span>
                </div>

                <DownloadBar transcriptId={result.transcript_id} engineUsed={result.engine_used} fullText={result.text} />
                <button type="button" onClick={handleReset}
                  className="w-full rounded-xl py-3 text-sm font-semibold text-zinc-400 border border-zinc-700 hover:border-zinc-500 hover:text-zinc-200 transition-colors duration-200">
                  Transcribe another file
                </button>
                <WordTimeline words={result.words} fullText={result.text} audioDuration={result.audio_duration} />
                <DownloadBar transcriptId={result.transcript_id} engineUsed={result.engine_used} fullText={result.text} />
                <button type="button" onClick={handleReset}
                  className="w-full rounded-xl py-3 text-sm font-semibold text-zinc-400 border border-zinc-700 hover:border-zinc-500 hover:text-zinc-200 transition-colors duration-200">
                  Transcribe another file
                </button>
              </div>
            )}
          </div>
        </div>

        <p className="mt-10 text-center text-xs text-zinc-700">
          Powered by AssemblyAI &amp; Groq · files are processed and discarded
        </p>
      </main>
    </div>
  );
}
