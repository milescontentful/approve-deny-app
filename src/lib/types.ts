export type ApprovalDecision = 'approve' | 'deny';

export interface TierRule {
  approverEmail: string;
  tier: number;
  stepId?: string;
}

export interface RoutingRule {
  tier: number;
  denyStepsBack: number;
}

export interface AppInstallationParameters {
  workflowDefinitionId?: string;
  tierRules: TierRule[];
  routingRules: RoutingRule[];
  livePreviewConfigId?: string;
  aiActionId?: string;
  aiActionLabel?: string;
}

export const EMPTY_PARAMETERS: AppInstallationParameters = {
  workflowDefinitionId: undefined,
  tierRules: [],
  routingRules: [],
  livePreviewConfigId: undefined,
  aiActionId: undefined,
  aiActionLabel: undefined,
};

export interface SpaceUserOption {
  id: string;
  name: string;
  email: string;
}

export interface StepRef {
  id: string;
  name: string;
}

export interface RoutingInput {
  decision: ApprovalDecision;
  currentStepId: string;
  steps: StepRef[];
  denyStepsBack: number;
}

export type RoutingResult =
  | { action: 'move'; fromStepId: string; targetStepId: string }
  | { action: 'complete'; fromStepId: string };

export interface PendingApprovalItem {
  workflowId: string;
  workflowVersion: number;
  entryId: string;
  entryTitle: string;
  contentTypeName: string;
  currentStepId: string;
  currentStepName: string;
  updatedAt: string;
  gatedByCurrentUser: boolean;
}
