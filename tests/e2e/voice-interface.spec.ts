import { expect, test, type Page } from '@playwright/test';

async function registerUser(page: Page, prefix: string) {
  const email = `${prefix}-${Date.now()}@e2e.test`;
  await page.goto('/');
  await page.getByRole('button', { name: 'Create Account' }).click();
  await page.getByPlaceholder('Aarav Sharma').fill('Voice Tester');
  await page.getByPlaceholder('you@example.com').fill(email);
  await page.getByPlaceholder('Minimum 8 characters').fill('VoicePass!123');
  await page.getByPlaceholder('100 MG Road, Indiranagar').fill('MG Road, Bengaluru');
  await page.getByRole('button', { name: 'Create Account & Start Ordering' }).click();
  await expect(page.getByText('What are you craving')).toBeVisible();
  return email;
}

test.describe('Voice Interface (Web Speech API mocked in browser)', () => {
  test('disables mic gracefully when SpeechRecognition is unsupported while text chat works', async ({ page }) => {
    await page.addInitScript(() => {
      // Explicitly simulate unsupported browser
      delete (window as unknown as Record<string, unknown>).SpeechRecognition;
      delete (window as unknown as Record<string, unknown>).webkitSpeechRecognition;
    });
    await registerUser(page, 'voice-unsup');

    const micBtn = page.getByRole('button', { name: /voice input not supported/i });
    await expect(micBtn).toBeDisabled();
    await expect(page.getByText('Voice input is not supported in this browser.')).toBeVisible();
    await expect(page.getByLabel('Chat message')).toBeEnabled();
  });

  test('supports start, live transcript, edit-before-send, stop, cancel, and never auto-submits', async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as Record<string, unknown>).__chatCalls = 0;
      class MockRecognition {
        lang = '';
        continuous = false;
        interimResults = false;
        maxAlternatives = 1;
        onstart: (() => void) | null = null;
        onresult: ((e: unknown) => void) | null = null;
        onerror: ((e: unknown) => void) | null = null;
        onend: (() => void) | null = null;
        start() {
          (window as unknown as Record<string, unknown>).__lastRec = this;
          this.onstart?.();
        }
        stop() {
          this.onend?.();
        }
        abort() {
          this.onend?.();
        }
      }
      (window as unknown as Record<string, unknown>).SpeechRecognition = MockRecognition;
    });
    await page.route('**/agent/api/chat', async (route) => {
      await route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'application/x-ndjson' },
        body: [
          JSON.stringify({ type: 'text_delta', text: 'Here are safe vegetarian options ' }),
          JSON.stringify({ type: 'text_delta', text: 'under 300 rupees.' }),
          JSON.stringify({ type: 'done' }),
        ].join('\n') + '\n',
      });
    });

    await registerUser(page, 'voice-flow');
    const input = page.getByLabel('Chat message');

    // Start recording & emit live transcript — must NOT auto-submit
    await page.getByRole('button', { name: 'Start voice recording' }).click();
    await expect(page.getByRole('button', { name: 'Stop recording' })).toBeVisible();

    await page.evaluate(() => {
      const rec = (window as unknown as { __lastRec: { onresult: (e: unknown) => void } }).__lastRec;
      rec.onresult({
        resultIndex: 0,
        results: [{ isFinal: true, length: 1, 0: { transcript: 'Find vegetarian food under 300 rupees' } }],
      });
    });
    await expect(input).toHaveValue('Find vegetarian food under 300 rupees');

    // Stop recording -> status becomes ready, user can edit before sending
    await page.getByRole('button', { name: 'Stop recording' }).click();
    await expect(page.getByText(/Transcript ready/i)).toBeVisible();
    await input.fill('Find vegetarian food under 300 rupees without peanuts');

    // Cancel flow check
    await page.getByRole('button', { name: 'Start voice recording' }).click();
    await page.evaluate(() => {
      const rec = (window as unknown as { __lastRec: { onresult: (e: unknown) => void } }).__lastRec;
      rec.onresult({
        resultIndex: 0,
        results: [{ isFinal: true, length: 1, 0: { transcript: 'accidental background speech' } }],
      });
    });
    await page.getByRole('button', { name: 'Cancel recording' }).click();
    await expect(input).toHaveValue('Find vegetarian food under 300 rupees without peanuts');

    // Submit edited transcript via existing Send button & verify assistant reply + speaker control
    await page.getByRole('button', { name: 'Send message' }).click();
    await expect(page.getByText('Here are safe vegetarian options under 300 rupees.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Listen to response' })).toBeVisible();
  });

  test('shows permission denied error and supports TTS playback, stop, and no duplicate speech', async ({ page }) => {
    await page.addInitScript(() => {
      const spoken: string[] = [];
      let cancelled = 0;
      (window as unknown as Record<string, unknown>).__spoken = spoken;
      (window as unknown as Record<string, unknown>).__cancelled = () => cancelled;

      class MockDeniedRecognition {
        onstart: (() => void) | null = null;
        onerror: ((e: unknown) => void) | null = null;
        onend: (() => void) | null = null;
        start() {
          this.onerror?.({ error: 'not-allowed' });
          this.onend?.();
        }
        stop() {}
        abort() {}
      }
      (window as unknown as Record<string, unknown>).SpeechRecognition = MockDeniedRecognition;

      class MockUtterance {
        text: string;
        lang = 'en-IN';
        rate = 1;
        pitch = 1;
        voice: unknown = null;
        onstart: (() => void) | null = null;
        onend: (() => void) | null = null;
        onerror: (() => void) | null = null;
        constructor(text: string) {
          this.text = text;
        }
      }
      (window as unknown as Record<string, unknown>).SpeechSynthesisUtterance = MockUtterance;

      const synthMock = {
        getVoices: () => [{ name: 'Rishi', lang: 'en-IN', localService: true, default: true }],
        speak: (u: { text: string; onstart?: () => void }) => {
          spoken.push(u.text);
          u.onstart?.();
        },
        cancel: () => {
          cancelled += 1;
        },
      };
      Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: synthMock });
    });

    await page.route('**/agent/api/chat', async (route) => {
      await route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'application/x-ndjson' },
        body: [
          JSON.stringify({ type: 'text_delta', text: 'Found Chaat Hub 1 (R001) ' }),
          JSON.stringify({ type: 'text_delta', text: 'with dishes at ₹228.' }),
          JSON.stringify({ type: 'done' }),
        ].join('\n') + '\n',
      });
    });

    await registerUser(page, 'voice-tts');

    // Permission denied error shown cleanly
    await page.getByRole('button', { name: 'Start voice recording' }).click();
    await expect(page.getByText(/Microphone permission denied/i)).toBeVisible();

    // Enable auto-read -> send message -> verify spoken EXACTLY ONCE & sanitized (no R001)
    await page.getByRole('button', { name: 'Enable automatic voice replies' }).click();
    await page.getByLabel('Chat message').fill('Find South Indian food');
    await page.getByRole('button', { name: 'Send message' }).click();
    await expect(page.getByText(/Found Chaat Hub 1/i)).toBeVisible();

    const spoken = await page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken);
    expect(spoken).toHaveLength(1);
    expect(spoken[0]).not.toContain('R001');
    expect(spoken[0]).toContain('228 rupees');

    // Stop speaking control works
    await page.getByRole('button', { name: 'Stop speaking' }).click();
    const cancelled = await page.evaluate(() =>
      (window as unknown as { __cancelled: () => number }).__cancelled(),
    );
    expect(cancelled).toBeGreaterThan(0);
  });
});
