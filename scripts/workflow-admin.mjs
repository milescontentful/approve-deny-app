#!/usr/bin/env node
import contentfulManagement from 'contentful-management';

const { createClient } = contentfulManagement;

const {
  CMA_TOKEN,
  SPACE_ID = 'phci7gs546o3',
  ENV_ID = 'main',
  CONTENT_TYPE = 'landingPage',
  COUNT = '3',
} = process.env;

if (!CMA_TOKEN) {
  console.error('Missing CMA_TOKEN env var. Create a CMA token in Contentful (Settings → API keys → Content management tokens) and run:');
  console.error('  CMA_TOKEN=CFPAT-xxxx node scripts/workflow-admin.mjs <list|create-demo|seed>');
  process.exit(1);
}

const cma = createClient(
  { accessToken: CMA_TOKEN },
  { type: 'plain', defaults: { spaceId: SPACE_ID, environmentId: ENV_ID } }
);

const [command, ...rest] = process.argv.slice(2);

async function list() {
  const defs = await cma.workflowDefinition.getMany({ query: { limit: 100 } });
  console.log(`\nWorkflow definitions in ${SPACE_ID}/${ENV_ID}:`);
  if (defs.items.length === 0) console.log('  (none — run "create-demo")');
  for (const def of defs.items) {
    console.log(`\n  • ${def.name}  [id: ${def.sys.id}]  flowType: ${def.flowType ?? 'n/a'}`);
    (def.steps ?? []).forEach((s, i) =>
      console.log(`      ${i + 1}. ${s.name}  [stepId: ${s.id}]`)
    );
  }

  const workflows = await cma.workflow.getMany({ query: { limit: 100 } });
  console.log(`\nActive workflows (entries currently in a workflow): ${workflows.items.length}`);
  for (const wf of workflows.items) {
    console.log(
      `  - entry ${wf.sys.entity.sys.id}  step: ${wf.stepId ?? '(none)'}  [workflowId: ${wf.sys.id}]`
    );
  }
  console.log('');
}

async function createDemo() {
  const def = await cma.workflowDefinition.create(
    {},
    {
      name: 'Content Approval',
      description: 'Demo approval workflow created by workflow-admin.mjs',
      flowType: 'no_restriction',
      startOnEntityCreation: false,
      appliesTo: [
        { type: 'Link', linkType: 'Entry', validations: [{ linkContentType: [CONTENT_TYPE] }] },
      ],
      steps: [
        { name: 'Draft' },
        { name: 'Legal Review' },
        { name: 'Final Approval' },
      ],
    }
  );
  console.log(`\nCreated workflow definition "${def.name}" [id: ${def.sys.id}]`);
  (def.steps ?? []).forEach((s, i) =>
    console.log(`  ${i + 1}. ${s.name}  [stepId: ${s.id}]`)
  );
  console.log(`\nSeed entries onto a step with:\n  CMA_TOKEN=... node scripts/workflow-admin.mjs seed ${def.sys.id} <stepId>\n`);
}

async function seed(definitionId, stepId) {
  if (!definitionId || !stepId) {
    console.error('Usage: seed <workflowDefinitionId> <stepId>  (get both from "list")');
    process.exit(1);
  }
  const entries = await cma.entry.getMany({
    query: { content_type: CONTENT_TYPE, limit: Number(COUNT) },
  });
  console.log(`\nSeeding ${entries.items.length} "${CONTENT_TYPE}" entries onto step ${stepId}…`);
  for (const entry of entries.items) {
    try {
      const wf = await cma.workflow.create(
        {},
        {
          entity: { sys: { type: 'Link', linkType: 'Entry', id: entry.sys.id } },
          workflowDefinition: { sys: { type: 'Link', linkType: 'WorkflowDefinition', id: definitionId } },
          stepId,
        }
      );
      console.log(`  ✓ entry ${entry.sys.id} → workflow ${wf.sys.id}`);
    } catch (e) {
      const msg = e?.message ? String(e.message).split('\n')[0] : String(e);
      console.log(`  ✗ entry ${entry.sys.id}: ${msg} (it may already have an active workflow)`);
    }
  }
  console.log('');
}

const commands = {
  list,
  'create-demo': createDemo,
  seed: () => seed(rest[0], rest[1]),
};

const run = commands[command];
if (!run) {
  console.error('Usage: node scripts/workflow-admin.mjs <list|create-demo|seed>');
  console.error('  Env: CMA_TOKEN (required), SPACE_ID, ENV_ID, CONTENT_TYPE, COUNT');
  process.exit(1);
}

run().catch((e) => {
  console.error('\nError:', e?.message ?? e);
  process.exit(1);
});
