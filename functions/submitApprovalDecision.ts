import type { FunctionEventContext } from '@contentful/node-apps-toolkit';
import { createClient, type PlainClientAPI } from 'contentful-management';
import { computeDestination, resolveDenyStepsBack, resolveTierForUser } from '../src/lib/routing';
import type { AppInstallationParameters, ApprovalDecision, StepRef } from '../src/lib/types';

interface DecisionParameters {
  workflowId: string;
  entryId: string;
  decision: ApprovalDecision;
  currentStepId: string;
  workflowVersion: number;
  approverEmail?: string;
  approverName?: string;
}

interface AppActionEvent {
  body: DecisionParameters;
}

interface DecisionResult {
  status: 'ok' | 'error';
  executed: boolean;
  action?: 'move' | 'complete';
  fromStepId?: string;
  toStepId?: string;
  message?: string;
}

function initCmaClient(context: FunctionEventContext): PlainClientAPI {
  if (!context.cmaClientOptions) {
    throw new Error(
      'CMA client options are only available for App Action / App Event functions.'
    );
  }
  return createClient(context.cmaClientOptions, {
    type: 'plain',
    defaults: {
      spaceId: context.spaceId,
      environmentId: context.environmentId,
    },
  });
}

async function loadDefinitionSteps(
  cma: PlainClientAPI,
  definitionId: string
): Promise<StepRef[]> {
  const def = await cma.workflowDefinition.get({ workflowDefinitionId: definitionId });
  return (def.steps ?? []).map((step) => ({ id: step.id, name: step.name }));
}

export const handler = async (
  event: AppActionEvent,
  context: FunctionEventContext<AppInstallationParameters>
): Promise<DecisionResult> => {
  const params = (context.appInstallationParameters ?? {}) as AppInstallationParameters;
  const {
    workflowId,
    entryId,
    decision,
    currentStepId,
    workflowVersion,
    approverEmail,
    approverName,
  } = event.body;

  if (!params.workflowDefinitionId) {
    return { status: 'error', executed: false, message: 'No workflow definition configured.' };
  }

  const cma = initCmaClient(context);
  const steps = await loadDefinitionSteps(cma, params.workflowDefinitionId);
  const tier = resolveTierForUser(params, approverEmail);
  const approverLabel = approverName ?? approverEmail ?? 'Unknown approver';

  // Approve = publish the entry (goes live) and complete its workflow.
  if (decision === 'approve') {
    let executed = false;
    try {
      const entry = await cma.entry.get({ entryId });
      await cma.entry.publish({ entryId }, entry);
      await cma.workflow.complete({ workflowId, version: workflowVersion });
      executed = true;
    } catch (e) {
      executed = false;
    }
    await writeAuditComment(cma, {
      entryId,
      decision,
      approverName: approverLabel,
      tier,
      fromStepId: currentStepId,
      toStepId: 'published',
    });
    return { status: 'ok', executed, action: 'complete', fromStepId: currentStepId };
  }

  // Deny = revert the workflow to the previous step (tier-aware distance).
  const denyStepsBack = resolveDenyStepsBack(params, tier);
  const routing = computeDestination({ decision, currentStepId, steps, denyStepsBack });
  const targetStepId = routing.action === 'move' ? routing.targetStepId : currentStepId;

  // App Identity may not be authorized on the Workflow entity in every space; if the
  // transition throws, we still return the computed destination so the caller (the Page
  // frontend using the acting user's token) can execute it as a fallback.
  let executed = false;
  try {
    await cma.workflow.update(
      { workflowId },
      { sys: { version: workflowVersion }, stepId: targetStepId }
    );
    executed = true;
  } catch (e) {
    executed = false;
  }

  await writeAuditComment(cma, {
    entryId,
    decision,
    approverName: approverLabel,
    tier,
    fromStepId: currentStepId,
    toStepId: targetStepId,
  });

  return {
    status: 'ok',
    executed,
    action: 'move',
    fromStepId: currentStepId,
    toStepId: targetStepId,
  };
};

async function writeAuditComment(
  cma: PlainClientAPI,
  args: {
    entryId: string;
    decision: ApprovalDecision;
    approverName: string;
    tier: number | null;
    fromStepId: string;
    toStepId: string;
  }
): Promise<void> {
  const verb = args.decision === 'approve' ? 'APPROVED' : 'DENIED';
  const tierLabel = args.tier === null ? 'unassigned tier' : `tier ${args.tier}`;
  const body = `[Approval] ${verb} by ${args.approverName} (${tierLabel}). ${args.fromStepId} -> ${args.toStepId} at ${new Date().toISOString()}.`;
  try {
    await cma.comment.create({ entryId: args.entryId }, { body });
  } catch {
    // Best-effort audit log.
  }
}
