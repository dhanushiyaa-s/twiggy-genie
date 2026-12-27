import type { LanguageModel } from 'ai';

export interface TransientRetryOptions {
  /** Maximum number of retries after the initial attempt for transient 503 errors. */
  maxRetries: number;
  /** Base delay in ms for exponential backoff (delay = baseDelayMs * 2^attempt). */
  baseDelayMs: number;
  /** Optional hook for testing/logging retry attempts. */
  onRetry?: (attempt: number, delayMs: number, error: unknown) => void;
}

export type ClassifiedLlmErrorCode =
  | 'LLM_QUOTA_EXHAUSTED'
  | 'LLM_TRANSIENT_UNAVAILABLE'
  | 'LLM_TIMEOUT'
  | 'LLM_STREAM_ERROR';

function extractStatusCode(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const err = error as Record<string, unknown>;
  if (typeof err.statusCode === 'number') return err.statusCode;
  if (err.lastError) return extractStatusCode(err.lastError);
  return undefined;
}

function extractErrorText(error: unknown): string {
  if (!error) return '';
  if (error instanceof Error) {
    const extra = error as unknown as Record<string, unknown>;
    const body = typeof extra.responseBody === 'string' ? extra.responseBody : '';
    const last = extra.lastError ? extractErrorText(extra.lastError) : '';
    return `${error.name} ${error.message} ${body} ${last}`;
  }
  if (typeof error === 'object') {
    const obj = error as Record<string, unknown>;
    return `${String(obj.message ?? '')} ${String(obj.responseBody ?? '')}`;
  }
  return String(error);
}

/**
 * Returns true for quota / rate-limit exhaustion (e.g. HTTP 429 RESOURCE_EXHAUSTED).
 * Daily quota exhaustion MUST NOT be retried.
 */
export function isQuotaExhaustedError(error: unknown): boolean {
  const status = extractStatusCode(error);
  if (status === 429) return true;
  const text = extractErrorText(error);
  return /RESOURCE_EXHAUSTED|quota exceeded|GenerateRequestsPerDay|rate.?limit/i.test(text);
}

/**
 * Returns true only for transient 503 / model-overloaded errors (never 429 quota errors).
 */
export function isTransientUnavailableError(error: unknown): boolean {
  if (isQuotaExhaustedError(error)) return false;
  const status = extractStatusCode(error);
  if (status === 503) return true;
  const text = extractErrorText(error);
  return /\b503\b|UNAVAILABLE|high demand|overloaded/i.test(text);
}

export function isTimeoutOrAbortError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { name?: string; message?: string };
  return (
    err.name === 'TimeoutError' ||
    err.name === 'AbortError' ||
    /timed out|aborted/i.test(err.message ?? '')
  );
}

export function classifyLlmError(error: unknown): {
  code: ClassifiedLlmErrorCode;
  message: string;
} {
  const rawObj = error as { lastError?: unknown; message?: string } | undefined;
  const effective = rawObj?.lastError ?? error;
  const message =
    effective instanceof Error
      ? effective.message
      : typeof rawObj?.message === 'string'
        ? rawObj.message
        : 'Upstream LLM error.';

  if (isQuotaExhaustedError(effective)) {
    return { code: 'LLM_QUOTA_EXHAUSTED', message };
  }
  if (isTimeoutOrAbortError(effective)) {
    return { code: 'LLM_TIMEOUT', message: message || 'LLM request timed out.' };
  }
  if (isTransientUnavailableError(effective)) {
    return { code: 'LLM_TRANSIENT_UNAVAILABLE', message };
  }
  return { code: 'LLM_STREAM_ERROR', message };
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function runWithTransientRetry<T>(
  fn: () => Promise<T>,
  options: TransientRetryOptions,
  signal?: AbortSignal,
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (error) {
      if (
        isQuotaExhaustedError(error) ||
        !isTransientUnavailableError(error) ||
        attempt >= options.maxRetries ||
        signal?.aborted
      ) {
        throw error;
      }
      attempt += 1;
      const delayMs = options.baseDelayMs * 2 ** (attempt - 1);
      options.onRetry?.(attempt, delayMs, error);
      await sleepWithAbort(delayMs, signal);
    }
  }
}

/**
 * Wraps an AI SDK LanguageModel so only transient 503 UNAVAILABLE errors are retried
 * with bounded exponential backoff, while 429 RESOURCE_EXHAUSTED fails immediately.
 * Pair with `maxRetries: 0` on `streamText` so AI SDK does not retry 429s internally.
 */
export function withBoundedTransientRetry(
  model: LanguageModel,
  options: TransientRetryOptions,
): LanguageModel {
  if (typeof model === 'string') return model;

  const wrapped = Object.create(model) as Exclude<LanguageModel, string>;
  const baseDoGenerate = model.doGenerate?.bind(model) as
    | ((callOptions: { abortSignal?: AbortSignal }) => PromiseLike<unknown>)
    | undefined;
  const baseDoStream = model.doStream?.bind(model) as
    | ((callOptions: { abortSignal?: AbortSignal }) => PromiseLike<unknown>)
    | undefined;

  if (baseDoGenerate) {
    (wrapped as unknown as { doGenerate: (callOptions: { abortSignal?: AbortSignal }) => Promise<unknown> }).doGenerate =
      (callOptions) =>
        runWithTransientRetry(
          () => Promise.resolve(baseDoGenerate(callOptions)),
          options,
          callOptions.abortSignal,
        );
  }
  if (baseDoStream) {
    (wrapped as unknown as { doStream: (callOptions: { abortSignal?: AbortSignal }) => Promise<unknown> }).doStream =
      (callOptions) =>
        runWithTransientRetry(
          () => Promise.resolve(baseDoStream(callOptions)),
          options,
          callOptions.abortSignal,
        );
  }
  return wrapped;
}
