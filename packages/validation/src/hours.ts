import type { OpenHoursWindow } from '@twiggy/shared-types';

const OPEN_HOURS_REGEX = /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/;

export function parseOpenHours(raw: string): OpenHoursWindow {
  const trimmed = raw.trim();
  const match = OPEN_HOURS_REGEX.exec(trimmed);
  if (!match) {
    throw new Error(`Invalid open_hours format: "${raw}". Expected HH:MM-HH:MM.`);
  }

  const [, sh, sm, eh, em] = match;
  const startMinutes = Number(sh) * 60 + Number(sm);
  const endMinutes = Number(eh) * 60 + Number(em);
  const spansMidnight = endMinutes <= startMinutes;

  return {
    raw: trimmed,
    startTime: `${sh}:${sm}`,
    endTime: `${eh}:${em}`,
    startMinutes,
    endMinutes,
    spansMidnight,
  };
}

/**
 * Checks whether a given minute-of-day (0..1439) falls inside an opening window.
 * Properly handles overnight spans such as 18:00-02:00.
 */
export function isMinuteWithinOpenHours(window: OpenHoursWindow, minuteOfDay: number): boolean {
  if (!Number.isInteger(minuteOfDay) || minuteOfDay < 0 || minuteOfDay >= 1440) {
    throw new Error(`minuteOfDay must be an integer between 0 and 1439; got ${minuteOfDay}`);
  }

  if (window.spansMidnight) {
    return minuteOfDay >= window.startMinutes || minuteOfDay < window.endMinutes;
  }

  return minuteOfDay >= window.startMinutes && minuteOfDay < window.endMinutes;
}
