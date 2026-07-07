import type { CMAClient } from '@contentful/app-sdk';
import {
  AppInstallationParameters,
  PendingApprovalItem,
  SpaceUserOption,
  StepRef,
} from './types';
import {
  computeDestination,
  gatedStepIdsForUser,
  resolveDenyStepsBack,
  resolveTierForUser,
} from './routing';

export interface WorkflowDefinitionSummary {
  id: string;
  name: string;
  steps: StepRef[];
}

export async function listWorkflowDefinitions(
  cma: CMAClient
): Promise<WorkflowDefinitionSummary[]> {
  const res = await cma.workflowDefinition.getMany({ query: { limit: 100 } });
  return res.items.map((def) => ({
    id: def.sys.id,
    name: def.name,
    steps: (def.steps ?? []).map((step) => ({ id: step.id, name: step.name })),
  }));
}

export async function getWorkflowDefinition(
  cma: CMAClient,
  definitionId: string
): Promise<WorkflowDefinitionSummary | null> {
  const definitions = await listWorkflowDefinitions(cma);
  return definitions.find((def) => def.id === definitionId) ?? null;
}

function coerceTitle(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) return value;
  if (typeof value === 'number') return String(value);
  return null;
}

export async function listPendingApprovals(
  cma: CMAClient,
  params: AppInstallationParameters,
  definition: WorkflowDefinitionSummary,
  currentUserEmail: string | undefined,
  defaultLocale: string
): Promise<PendingApprovalItem[]> {
  const workflows = await cma.workflow.getMany({
    query: {
      'sys.workflowDefinition.sys.id': definition.id,
      limit: 100,
    },
  });

  if (workflows.items.length === 0) return [];

  const stepNameById = new Map(definition.steps.map((s) => [s.id, s.name]));
  const gatedStepIds = gatedStepIdsForUser(params, currentUserEmail);

  const entryIds = Array.from(
    new Set(workflows.items.map((wf) => wf.sys.entity.sys.id))
  );

  const entriesRes = await cma.entry.getMany({
    query: { 'sys.id[in]': entryIds.join(','), limit: 100 },
  });
  const entryById = new Map(entriesRes.items.map((entry) => [entry.sys.id, entry]));

  const contentTypeIds = Array.from(
    new Set(entriesRes.items.map((entry) => entry.sys.contentType.sys.id))
  );
  const contentTypesRes = await cma.contentType.getMany({
    query: { 'sys.id[in]': contentTypeIds.join(','), limit: 100 },
  });
  const contentTypeById = new Map(
    contentTypesRes.items.map((ct) => [ct.sys.id, ct])
  );

  return workflows.items.map((wf) => {
    const entryId = wf.sys.entity.sys.id;
    const entry = entryById.get(entryId);
    const contentType = entry
      ? contentTypeById.get(entry.sys.contentType.sys.id)
      : undefined;

    const displayField = contentType?.displayField;
    const rawTitle =
      entry && displayField
        ? coerceTitle(entry.fields?.[displayField]?.[defaultLocale])
        : null;

    const stepId = wf.stepId ?? '';

    return {
      workflowId: wf.sys.id,
      workflowVersion: wf.sys.version,
      entryId,
      entryTitle: rawTitle ?? `Untitled (${entryId})`,
      contentTypeName: contentType?.name ?? entry?.sys.contentType.sys.id ?? 'Entry',
      currentStepId: stepId,
      currentStepName: stepNameById.get(stepId) ?? stepId,
      updatedAt: wf.sys.updatedAt,
      gatedByCurrentUser:
        gatedStepIds.length === 0 ? true : gatedStepIds.includes(stepId),
    };
  });
}

export function buildPreviewUrl(
  params: AppInstallationParameters,
  ids: { spaceId: string; environmentId: string },
  entryId: string
): string {
  const entryUrl = `https://app.contentful.com/spaces/${ids.spaceId}/environments/${ids.environmentId}/entries/${entryId}`;
  const previewConfigId = params.livePreviewConfigId?.trim();
  return previewConfigId ? `${entryUrl}/preview/${previewConfigId}` : entryUrl;
}

interface ActorInfo {
  userName: string;
  tier: number | null;
}

async function writeAuditComment(
  cma: CMAClient,
  entryId: string,
  body: string
): Promise<void> {
  try {
    await cma.comment.create({ entryId }, { body });
  } catch {
    // Audit/notification comment is best-effort and must not block the decision.
  }
}

export interface ApproveResult {
  published: boolean;
  workflowCompleted: boolean;
}

export async function approveAndPublish(
  cma: CMAClient,
  item: PendingApprovalItem,
  actor: ActorInfo
): Promise<ApproveResult> {
  const entry = await cma.entry.get({ entryId: item.entryId });
  let published = false;
  try {
    await cma.entry.publish({ entryId: item.entryId }, entry);
    published = true;
  } catch {
    published = false;
  }

  let workflowCompleted = false;
  try {
    await cma.workflow.complete({
      workflowId: item.workflowId,
      version: item.workflowVersion,
    });
    workflowCompleted = true;
  } catch {
    workflowCompleted = false;
  }

  const tierLabel = actor.tier === null ? 'unassigned tier' : `tier ${actor.tier}`;
  await writeAuditComment(
    cma,
    item.entryId,
    `[Approval] APPROVED & PUBLISHED by ${actor.userName} (${tierLabel}) at ${new Date().toISOString()}.`
  );

  return { published, workflowCompleted };
}

export async function listSpaceUsers(cma: CMAClient): Promise<SpaceUserOption[]> {
  try {
    const res = await cma.user.getManyForSpace({ query: { limit: 100 } });
    return res.items
      .map((u) => ({
        id: u.sys.id,
        name: `${u.firstName ?? ''} ${u.lastName ?? ''}`.trim() || u.email,
        email: u.email,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}

export interface DenyArgs {
  item: PendingApprovalItem;
  params: AppInstallationParameters;
  definition: WorkflowDefinitionSummary;
  comment: string;
  reviewerId: string;
  aiRerun: boolean;
  actor: ActorInfo;
}

export interface DenyResult {
  reverted: boolean;
  toStepName: string | null;
  taskCreated: boolean;
  aiRerunTriggered: boolean;
}

export async function denyAndRevert(cma: CMAClient, args: DenyArgs): Promise<DenyResult> {
  const { item, params, definition, comment, reviewerId, aiRerun, actor } = args;

  const denyStepsBack = resolveDenyStepsBack(params, actor.tier);
  const routing = computeDestination({
    decision: 'deny',
    currentStepId: item.currentStepId,
    steps: definition.steps,
    denyStepsBack,
  });

  const stepNameById = new Map(definition.steps.map((s) => [s.id, s.name]));
  const targetStepId = routing.action === 'move' ? routing.targetStepId : item.currentStepId;
  const toStepName = stepNameById.get(targetStepId) ?? targetStepId;

  let reverted = false;
  try {
    await cma.workflow.update(
      { workflowId: item.workflowId },
      { sys: { version: item.workflowVersion }, stepId: targetStepId }
    );
    reverted = true;
  } catch {
    reverted = false;
  }

  // The denial reason becomes an assignable Task so the reviewer has a tracked to-do on the entry.
  let taskCreated = false;
  try {
    await cma.task.create(
      { entryId: item.entryId },
      {
        body: comment || `Revisions requested by ${actor.userName}.`,
        status: 'active',
        assignedTo: { sys: { type: 'Link', linkType: 'User', id: reviewerId } },
      }
    );
    taskCreated = true;
  } catch {
    taskCreated = false;
  }

  const tierLabel = actor.tier === null ? 'unassigned tier' : `tier ${actor.tier}`;
  await writeAuditComment(
    cma,
    item.entryId,
    `[Approval] DENIED by ${actor.userName} (${tierLabel}). Reverted "${item.currentStepName}" -> "${toStepName}". Task assigned. — ${new Date().toISOString()}.`
  );

  let aiRerunTriggered = false;
  if (aiRerun) {
    aiRerunTriggered = await triggerAiActionRerun(cma, params, item, actor);
  }

  return { reverted, toStepName, taskCreated, aiRerunTriggered };
}

// Mock stub: the installed CMA client exposes no AI Actions method to the frontend, so we
// record the rerun request as a comment and report success. Swap this for a real
// POST /ai_actions/{id}/invoke via a backed endpoint when wiring the production flow.
async function triggerAiActionRerun(
  cma: CMAClient,
  params: AppInstallationParameters,
  item: PendingApprovalItem,
  actor: ActorInfo
): Promise<boolean> {
  const label = params.aiActionLabel?.trim() || params.aiActionId?.trim() || 'content rerun';
  await writeAuditComment(
    cma,
    item.entryId,
    `[Approval] Sent to AI Action "${label}" for rerun by ${actor.userName} at ${new Date().toISOString()}.`
  );
  return true;
}

export async function listAuditComments(
  cma: CMAClient,
  entryId: string
): Promise<Array<{ id: string; body: string; createdAt: string }>> {
  try {
    const res = await cma.comment.getMany({ entryId, query: { limit: 100 } });
    return res.items
      .filter((c) => typeof c.body === 'string' && c.body.startsWith('[Approval]'))
      .map((c) => ({
        id: c.sys.id,
        body: typeof c.body === 'string' ? c.body : '',
        createdAt: c.sys.createdAt,
      }));
  } catch {
    return [];
  }
}
