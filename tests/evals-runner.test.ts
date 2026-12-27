import { describe, expect, it } from 'vitest';
import { runMcpEvaluation } from '../evals/run-evals.js';

describe('40-intent automated evaluation runner (live MCP + Commerce API + PostgreSQL)', () => {
  it('evaluates all 40 intents with zero safety violations and passes all adversarial checks', async () => {
    const report = await runMcpEvaluation({ writeReport: true });

    expect(report.totalIntents).toBe(40);
    expect(report.evaluatedIntents).toBe(40);
    expect(report.successRate).toBe(100);
    expect(report.dietaryViolations).toBe(0);
    expect(report.allergenViolations).toBe(0);
    expect(report.budgetViolations).toBe(0);
    expect(report.adversarialChecks.length).toBeGreaterThanOrEqual(4);
    expect(report.adversarialChecks.every((c) => c.passed)).toBe(true);
  }, 60_000);
});
