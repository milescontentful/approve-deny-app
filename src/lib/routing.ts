import {
  AppInstallationParameters,
  RoutingInput,
  RoutingResult,
  TierRule,
} from './types';

const DEFAULT_DENY_STEPS_BACK = 1;

export function resolveTierForUser(
  params: AppInstallationParameters,
  userEmail: string | undefined
): number | null {
  if (!userEmail) return null;
  const normalized = userEmail.trim().toLowerCase();
  const match = params.tierRules.find(
    (rule) => rule.approverEmail.trim().toLowerCase() === normalized
  );
  return match ? match.tier : null;
}

export function resolveDenyStepsBack(
  params: AppInstallationParameters,
  tier: number | null
): number {
  if (tier === null) return DEFAULT_DENY_STEPS_BACK;
  const rule = params.routingRules.find((r) => r.tier === tier);
  return rule ? Math.max(1, rule.denyStepsBack) : DEFAULT_DENY_STEPS_BACK;
}

export function gatedStepIdsForUser(
  params: AppInstallationParameters,
  userEmail: string | undefined
): string[] {
  if (!userEmail) return [];
  const normalized = userEmail.trim().toLowerCase();
  return params.tierRules
    .filter(
      (rule: TierRule) =>
        rule.approverEmail.trim().toLowerCase() === normalized && !!rule.stepId
    )
    .map((rule) => rule.stepId as string);
}

export function computeDestination(input: RoutingInput): RoutingResult {
  const { decision, currentStepId, steps, denyStepsBack } = input;
  const currentIndex = steps.findIndex((step) => step.id === currentStepId);

  if (currentIndex === -1) {
    throw new Error(
      `Current step "${currentStepId}" is not part of the workflow definition.`
    );
  }

  if (decision === 'approve') {
    const isLastStep = currentIndex === steps.length - 1;
    if (isLastStep) {
      return { action: 'complete', fromStepId: currentStepId };
    }
    return {
      action: 'move',
      fromStepId: currentStepId,
      targetStepId: steps[currentIndex + 1].id,
    };
  }

  const targetIndex = Math.max(0, currentIndex - denyStepsBack);
  return {
    action: 'move',
    fromStepId: currentStepId,
    targetStepId: steps[targetIndex].id,
  };
}
