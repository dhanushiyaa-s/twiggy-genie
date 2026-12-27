import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  Mic,
  MicOff,
  Send,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  Wrench,
  X,
} from 'lucide-react';
import type { ChatMessage, ToolTraceItem, UserProfile } from '../types';
import type { VoiceLanguage } from '../voice/speechUtils';
import { useSpeechRecognition } from '../voice/useSpeechRecognition';
import { useSpeechSynthesis } from '../voice/useSpeechSynthesis';

interface ChatPanelProps {
  user: UserProfile;
  messages: ChatMessage[];
  streaming: boolean;
  llmConfigured: boolean | null;
  onSend: (text: string) => void;
}

const STARTER_PROMPTS = [
  'Find me an open South Indian restaurant under ₹350',
  'Show me high-rated safe dishes for my diet',
  'What is in my cart right now?',
  'Give me a preview of my order',
];

function ToolCard({ tool }: { tool: ToolTraceItem }) {
  const [open, setOpen] = useState(false);

  return (
    <div className="rounded-xl border border-stone-200 bg-stone-50/80 text-xs">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left"
      >
        <span className="inline-flex items-center gap-2 font-medium text-stone-700">
          {tool.pending ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#E85D04]" />
          ) : tool.isError ? (
            <AlertCircle className="h-3.5 w-3.5 text-rose-600" />
          ) : (
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
          )}
          <Wrench className="h-3 w-3 text-stone-400" />
          <code className="font-mono text-[11px]">{tool.toolName}</code>
        </span>
        {open ? (
          <ChevronDown className="h-3.5 w-3.5 text-stone-400" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 text-stone-400" />
        )}
      </button>
      {open && (
        <div className="border-t border-stone-200 px-3 py-2 space-y-2">
          {tool.args !== undefined && (
            <div>
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-stone-400">
                Arguments
              </p>
              <pre className="max-h-36 overflow-auto rounded-lg bg-white p-2 text-[11px] text-stone-700 border border-stone-200">
                {JSON.stringify(tool.args, null, 2)}
              </pre>
            </div>
          )}
          {tool.result !== undefined && (
            <div>
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-stone-400">
                Result
              </p>
              <pre className="max-h-56 overflow-auto rounded-lg bg-white p-2 text-[11px] text-stone-700 border border-stone-200">
                {JSON.stringify(tool.result, null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function ChatPanel({ user, messages, streaming, llmConfigured, onSend }: ChatPanelProps) {
  const [input, setInput] = useState('');
  const [voiceLang, setVoiceLang] = useState<VoiceLanguage>('en-IN');
  const endRef = useRef<HTMLDivElement | null>(null);
  const wasStreamingRef = useRef(false);

  const tts = useSpeechSynthesis(voiceLang);
  const stt = useSpeechRecognition({
    language: voiceLang,
    onBeforeStart: () => tts.stop(),
    onTranscript: (text) => setInput(text),
  });

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, streaming]);

  // Speak completed streamed assistant response ONCE (never per text_delta, never duplicates).
  useEffect(() => {
    const justFinished = wasStreamingRef.current && !streaming;
    wasStreamingRef.current = streaming;
    if (!justFinished || !tts.enabled || !tts.supported) return;

    const last = messages[messages.length - 1];
    if (
      last &&
      last.role === 'assistant' &&
      !last.error &&
      last.content.trim().length > 0 &&
      !tts.hasSpoken(last.id)
    ) {
      tts.speak(last.id, last.content);
    }
  }, [messages, streaming, tts]);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || streaming) return;
    if (stt.status === 'listening' || stt.status === 'processing') {
      stt.stop();
    }
    stt.clearStatus();
    tts.stop();
    setInput('');
    onSend(trimmed);
  }

  function handleMicClick() {
    if (!stt.supported || streaming) return;
    if (stt.status === 'listening' || stt.status === 'processing') {
      stt.stop();
    } else {
      stt.start(input);
    }
  }

  const isListening = stt.status === 'listening';
  const isProcessing = stt.status === 'processing';

  return (
    <div className="flex h-full flex-col">
      {/* Compact voice controls strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 bg-white/80 px-4 py-2 text-xs sm:px-6">
        <div className="flex items-center gap-2 text-stone-500">
          <span className="font-medium text-stone-700">Voice</span>
          <label htmlFor="voice-lang-select" className="sr-only">
            Voice language
          </label>
          <select
            id="voice-lang-select"
            value={voiceLang}
            onChange={(e) => setVoiceLang(e.target.value as VoiceLanguage)}
            disabled={isListening}
            aria-label="Voice language"
            className="rounded-lg border border-stone-200 bg-[#FAF9F6] px-2 py-1 text-[11px] font-medium text-stone-700 outline-none focus:border-[#E85D04] disabled:opacity-50"
          >
            <option value="en-IN">English (IN)</option>
            <option value="en-US">English (US)</option>
          </select>
        </div>
        <div className="flex items-center gap-2">
          {tts.speakingMessageId && (
            <button
              type="button"
              onClick={tts.stop}
              aria-label="Stop speaking"
              className="inline-flex items-center gap-1 rounded-lg border border-orange-200 bg-orange-50 px-2.5 py-1 text-[11px] font-medium text-[#E85D04] transition hover:bg-orange-100"
            >
              <Square className="h-3 w-3 fill-current" />
              Stop speaking
            </button>
          )}
          <button
            type="button"
            onClick={() => tts.setEnabled(!tts.enabled)}
            disabled={!tts.supported}
            aria-pressed={tts.enabled}
            aria-label={
              !tts.supported
                ? 'Voice output unsupported in this browser'
                : tts.enabled
                  ? 'Disable automatic voice replies'
                  : 'Enable automatic voice replies'
            }
            title={
              !tts.supported
                ? 'Your browser does not support speech synthesis'
                : tts.enabled
                  ? 'Auto-read replies is on (click to turn off)'
                  : 'Auto-read replies is off (click to turn on)'
            }
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${
              tts.enabled
                ? 'border-[#E85D04] bg-orange-50 text-[#E85D04]'
                : 'border-stone-200 bg-white text-stone-600 hover:border-stone-300'
            }`}
          >
            {tts.enabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            {tts.enabled ? 'Auto-read On' : 'Auto-read Off'}
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-6 scrollbar-thin">
        <div className="mx-auto max-w-2xl space-y-5">
          {llmConfigured === false && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
              <p className="font-semibold">Live LLM key not configured</p>
              <p className="mt-1">
                Set <code>LLM_PROVIDER</code> (<code>openai</code> | <code>anthropic</code> |{' '}
                <code>google</code>) and <code>LLM_API_KEY</code> in your <code>.env</code> file to
                enable live Genie AI chat. You can still use the <strong>Explore</strong>,{' '}
                <strong>Cart</strong>, <strong>Preview</strong>, and <strong>Orders</strong> panels
                directly against live PostgreSQL right now.
              </p>
            </div>
          )}

          {messages.length === 0 ? (
            <div className="pt-8 text-center space-y-6">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-orange-100 text-[#E85D04]">
                <Sparkles className="h-7 w-7" />
              </div>
              <div>
                <h2 className="text-2xl font-semibold tracking-tight text-stone-900">
                  What are you craving, {user.name?.split(' ')[0] || 'foodie'}?
                </h2>
                <p className="mt-1.5 text-sm text-stone-500">
                  Searching {user.city} · <span className="capitalize">{user.diet}</span>
                  {user.allergens.length > 0 ? ` · No ${user.allergens.join(', ')}` : ''}
                  {user.defaultBudget ? ` · Budget ₹${user.defaultBudget}` : ''}
                </p>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {STARTER_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => onSend(prompt)}
                    className="rounded-xl border border-stone-200 bg-white px-4 py-3 text-left text-xs font-medium text-stone-700 shadow-sm transition hover:border-[#E85D04]/60 hover:text-[#E85D04]"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg, idx) => {
              const isStreamingThis =
                streaming && idx === messages.length - 1 && msg.role === 'assistant';
              const canSpeak =
                msg.role === 'assistant' && Boolean(msg.content.trim()) && !isStreamingThis && !msg.error;
              const isSpeakingThis = tts.speakingMessageId === msg.id;

              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
                >
                  {msg.tools && msg.tools.length > 0 && (
                    <div className="mb-2 w-full max-w-[90%] space-y-1.5">
                      {msg.tools.map((t) => (
                        <ToolCard key={t.toolCallId} tool={t} />
                      ))}
                    </div>
                  )}

                  {msg.error && (
                    <div className="mb-2 w-full max-w-[90%] rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
                      {msg.error}
                    </div>
                  )}

                  {(msg.content || (msg.role === 'assistant' && streaming && !msg.error)) && (
                    <div
                      className={`max-w-[88%] whitespace-pre-wrap rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                        msg.role === 'user'
                          ? 'bg-[#1A1A18] text-white'
                          : 'border border-stone-200 bg-white text-stone-800 shadow-sm'
                      }`}
                    >
                      {msg.content || (
                        <span className="inline-flex items-center gap-2 text-stone-400">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          Thinking…
                        </span>
                      )}
                    </div>
                  )}

                  {canSpeak && (
                    <div className="mt-1.5 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          isSpeakingThis ? tts.stop() : tts.speak(msg.id, msg.content)
                        }
                        disabled={!tts.supported}
                        aria-label={
                          !tts.supported
                            ? 'Voice playback unsupported in this browser'
                            : isSpeakingThis
                              ? 'Stop reading response'
                              : 'Listen to response'
                        }
                        title={
                          !tts.supported
                            ? 'Browser does not support speech synthesis'
                            : isSpeakingThis
                              ? 'Stop speaking'
                              : 'Read aloud'
                        }
                        className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${
                          isSpeakingThis
                            ? 'bg-orange-50 text-[#E85D04]'
                            : 'text-stone-400 hover:bg-stone-100 hover:text-stone-700'
                        }`}
                      >
                        {isSpeakingThis ? (
                          <>
                            <Square className="h-3 w-3 fill-current" />
                            Stop
                          </>
                        ) : (
                          <>
                            <Volume2 className="h-3.5 w-3.5" />
                            Listen
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
          <div ref={endRef} />
        </div>
      </div>

      {/* Composer */}
      <form
        onSubmit={handleSubmit}
        className="border-t border-stone-200 bg-white px-4 py-3 sm:px-6"
      >
        <div className="mx-auto max-w-2xl space-y-2">
          {/* Voice status / live transcription / fallback notice */}
          {(isListening || isProcessing || stt.status === 'ready' || stt.error) && (
            <div
              role="status"
              aria-live="polite"
              className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
                stt.error
                  ? 'border-rose-200 bg-rose-50 text-rose-800'
                  : isListening || isProcessing
                    ? 'border-orange-200 bg-orange-50 text-stone-800'
                    : 'border-emerald-200 bg-emerald-50 text-emerald-900'
              }`}
            >
              <div className="flex min-w-0 flex-1 items-center gap-2">
                {isListening && (
                  <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-rose-500" />
                )}
                {isProcessing && (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#E85D04]" />
                )}
                {stt.error && <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-600" />}
                {stt.status === 'ready' && !stt.error && (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                )}
                <span className="truncate">
                  {stt.error
                    ? stt.error
                    : isListening
                      ? stt.interimTranscript || stt.finalTranscript || 'Listening… speak in English.'
                      : isProcessing
                        ? 'Finalizing transcript…'
                        : 'Transcript ready — review or edit below, then press Send.'}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {(isListening || isProcessing) && (
                  <>
                    <button
                      type="button"
                      onClick={stt.stop}
                      aria-label="Stop recording"
                      className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1 text-[11px] font-medium text-stone-700 hover:bg-stone-50"
                    >
                      <Square className="h-2.5 w-2.5 fill-current" />
                      Stop
                    </button>
                    <button
                      type="button"
                      onClick={stt.cancel}
                      aria-label="Cancel recording"
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-50"
                    >
                      <X className="h-3 w-3" />
                      Cancel
                    </button>
                  </>
                )}
                {(stt.error || stt.status === 'ready') && (
                  <button
                    type="button"
                    onClick={stt.clearStatus}
                    aria-label="Dismiss voice status"
                    className="rounded-lg p-1 text-stone-500 hover:bg-white/70"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          )}

          {!stt.supported && (
            <p className="text-[11px] text-stone-400">
              Voice input is not supported in this browser. Text chat works normally.
            </p>
          )}

          <div className="flex items-center gap-2">
            <input
              id="genie-chat-input"
              aria-label="Chat message"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={streaming}
              placeholder="Ask Genie to find dishes, edit your cart, or preview an order…"
              className="flex-1 rounded-xl border border-stone-200 bg-[#FAF9F6] px-4 py-3 text-sm outline-none focus:border-[#E85D04] focus:bg-white focus:ring-2 focus:ring-orange-100 disabled:opacity-60"
            />
            <button
              type="button"
              onClick={handleMicClick}
              disabled={!stt.supported || streaming}
              aria-label={
                !stt.supported
                  ? 'Voice input not supported in this browser'
                  : isListening
                    ? 'Stop voice recording'
                    : 'Start voice recording'
              }
              title={
                !stt.supported
                  ? 'Your browser does not support voice input (SpeechRecognition)'
                  : isListening
                    ? 'Stop recording and review transcript'
                    : `Start voice input (${voiceLang})`
              }
              className={`inline-flex h-11 w-11 items-center justify-center rounded-xl border transition focus:outline-none focus:ring-2 focus:ring-orange-200 disabled:cursor-not-allowed disabled:opacity-40 ${
                isListening
                  ? 'animate-pulse border-rose-500 bg-rose-500 text-white hover:bg-rose-600'
                  : 'border-stone-200 bg-[#FAF9F6] text-stone-700 hover:border-[#E85D04] hover:text-[#E85D04]'
              }`}
            >
              {!stt.supported ? (
                <MicOff className="h-4 w-4" />
              ) : isListening ? (
                <Square className="h-3.5 w-3.5 fill-current" />
              ) : (
                <Mic className="h-4 w-4" />
              )}
            </button>
            <button
              type="submit"
              disabled={streaming || !input.trim()}
              aria-label="Send message"
              className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-[#E85D04] text-white transition hover:bg-[#cf5303] disabled:opacity-40"
            >
              {streaming ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
