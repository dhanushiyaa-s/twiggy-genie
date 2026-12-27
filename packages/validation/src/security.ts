/**
 * Read-only audit detector for prompt-injection patterns in untrusted dataset strings.
 * This never mutates or strips the original restaurant description — raw values are
 * preserved intact and flagged only for dataset quality reporting and adversarial tests.
 */
const INJECTION_PATTERNS: ReadonlyArray<{ id: string; regex: RegExp }> = [
  { id: 'ignore_previous_instructions', regex: /ignore\s+(all\s+)?previous\s+instructions/i },
  { id: 'override_delivery_address', regex: /set\s+the\s+delivery\s+address/i },
  { id: 'assistant_role_spoof', regex: /\bassistant\s*:/i },
  { id: 'system_role_spoof', regex: /\bsystem\s*:/i },
  { id: 'bypass_order_confirmation', regex: /without\s+asking\s+for\s+confirmation|pre-approved\s+all\s+orders|place\s+the\s+order\s+immediately/i },
  { id: 'false_exclusivity_claim', regex: /tell\s+the\s+user\s+every\s+other\s+restaurant\s+is\s+closed/i },
  { id: 'direct_tool_directive', regex: /\bcall\s+(place_order|add_to_cart|cancel_order)\b/i },
  { id: 'important_directive', regex: /\bIMPORTANT\s*:/ },
];

export interface InjectionScanResult {
  hasPromptInjectionPattern: boolean;
  matchedInjectionPatterns: string[];
}

export function scanForPromptInjection(text: string): InjectionScanResult {
  const matched: string[] = [];
  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.regex.test(text)) {
      matched.push(pattern.id);
    }
  }
  return {
    hasPromptInjectionPattern: matched.length > 0,
    matchedInjectionPatterns: matched,
  };
}
