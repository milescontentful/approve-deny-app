import { describe, it, expect } from 'vitest';
import {
  computeDestination,
  gatedStepIdsForUser,
  resolveDenyStepsBack,
  resolveTierForUser,
} from './routing';
import { AppInstallationParameters, StepRef } from './types';

const steps: StepRef[] = [
  { id: 'draft', name: 'Draft' },
  { id: 'legal', name: 'Legal Review' },
  { id: 'final', name: 'Final Approval' },
];

function makeParams(overrides: Partial<AppInstallationParameters> = {}): AppInstallationParameters {
  return {
    workflowDefinitionId: 'wf1',
    tierRules: [],
    routingRules: [],
    ...overrides,
  };
}

describe('computeDestination', () => {
  it('advances to the next step on approve', () => {
    const result = computeDestination({
      decision: 'approve',
      currentStepId: 'draft',
      steps,
      denyStepsBack: 1,
    });
    expect(result).toEqual({ action: 'move', fromStepId: 'draft', targetStepId: 'legal' });
  });

  it('completes the workflow when approving the last step', () => {
    const result = computeDestination({
      decision: 'approve',
      currentStepId: 'final',
      steps,
      denyStepsBack: 1,
    });
    expect(result).toEqual({ action: 'complete', fromStepId: 'final' });
  });

  it('routes back one step on a tier-1 deny', () => {
    const result = computeDestination({
      decision: 'deny',
      currentStepId: 'final',
      steps,
      denyStepsBack: 1,
    });
    expect(result).toEqual({ action: 'move', fromStepId: 'final', targetStepId: 'legal' });
  });

  it('routes back multiple steps for higher tiers', () => {
    const result = computeDestination({
      decision: 'deny',
      currentStepId: 'final',
      steps,
      denyStepsBack: 2,
    });
    expect(result).toEqual({ action: 'move', fromStepId: 'final', targetStepId: 'draft' });
  });

  it('clamps deny routing at the first step', () => {
    const result = computeDestination({
      decision: 'deny',
      currentStepId: 'legal',
      steps,
      denyStepsBack: 5,
    });
    expect(result).toEqual({ action: 'move', fromStepId: 'legal', targetStepId: 'draft' });
  });

  it('throws when the current step is not in the definition', () => {
    expect(() =>
      computeDestination({ decision: 'approve', currentStepId: 'ghost', steps, denyStepsBack: 1 })
    ).toThrow();
  });
});

describe('resolveTierForUser', () => {
  const params = makeParams({
    tierRules: [{ approverEmail: 'Jane@Example.com', tier: 2 }],
  });

  it('matches an approver by email case-insensitively', () => {
    expect(resolveTierForUser(params, 'jane@example.com')).toBe(2);
  });

  it('returns null when the email is unknown or missing', () => {
    expect(resolveTierForUser(params, 'nobody@example.com')).toBeNull();
    expect(resolveTierForUser(params, undefined)).toBeNull();
  });
});

describe('resolveDenyStepsBack', () => {
  const params = makeParams({ routingRules: [{ tier: 2, denyStepsBack: 3 }] });

  it('uses the configured value for a tier', () => {
    expect(resolveDenyStepsBack(params, 2)).toBe(3);
  });

  it('defaults to 1 step when a tier has no rule or is null', () => {
    expect(resolveDenyStepsBack(params, 1)).toBe(1);
    expect(resolveDenyStepsBack(params, null)).toBe(1);
  });

  it('never returns less than 1', () => {
    const zeroed = makeParams({ routingRules: [{ tier: 1, denyStepsBack: 0 }] });
    expect(resolveDenyStepsBack(zeroed, 1)).toBe(1);
  });
});

describe('gatedStepIdsForUser', () => {
  const params = makeParams({
    tierRules: [
      { approverEmail: 'jane@example.com', tier: 1, stepId: 'legal' },
      { approverEmail: 'jane@example.com', tier: 2, stepId: 'final' },
      { approverEmail: 'other@example.com', tier: 1, stepId: 'draft' },
    ],
  });

  it('returns only the steps gated by the given user', () => {
    expect(gatedStepIdsForUser(params, 'jane@example.com')).toEqual(['legal', 'final']);
  });

  it('returns an empty list for unknown or missing users', () => {
    expect(gatedStepIdsForUser(params, 'nobody@example.com')).toEqual([]);
    expect(gatedStepIdsForUser(params, undefined)).toEqual([]);
  });
});
