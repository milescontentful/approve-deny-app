# Approval Queue app

A Contentful App Framework app that layers a tier-aware Approve/Deny experience on top of the
native Workflows engine. It adds a Page-location approvals queue (an "inbox" of everything awaiting
a reviewer's decision), computes how far a denial routes back based on approver tier, and writes an
audit comment for every decision. Native Workflows keeps owning step definitions, permissions, and
the state machine; this app only replaces the decision UX and adds the routing brain.

This is Phase 1 (Page-level queue). The dashboard preview pane, Home inbox widget, OOO delegation,
and Slack/email notifications are intentionally out of scope for now.

## Architecture

- **Page location** (`src/locations/Page.tsx`) — a per-approver list of pending entries, each row
  with:
  - **Preview** — opens the web-app live preview (`…/entries/{id}/preview/{configId}`) in a new tab.
  - **Approve** — publishes the entry (goes live) and completes its workflow.
  - **Deny** — a dialog with three fields: a **reason/comment** (creates an assignable Task on the
    entry), a **Reviewer** picker (the task assignee, from the space's users), and an optional
    **AI Action regenerate** (mock). Denying reverts the entry to the previous workflow step.
- **Config screen** (`src/locations/ConfigScreen.tsx`) — pick the governed workflow definition, map
  approvers to tiers, and define deny routing rules. Stored as installation parameters, so the app
  works across any space/environment without code changes.
- **Shared logic** (`src/lib/`):
  - `routing.ts` — pure, side-effect-free routing math (reused by the frontend and the Function).
  - `approvalApi.ts` — CMA helpers used by the frontend (`sdk.cma`).
  - `types.ts` — shared types + installation parameter shape.
- **Function** (`functions/submitApprovalDecision.ts`) — the "ship" backend: an App Action
  (`appaction.call`) that runs the same routing logic and transitions the Workflow using App
  Identity. Declared in `contentful-app-manifest.json`.

### Who moves the workflow step

App Identity is not guaranteed to be authorized on the `Workflow` entity in every space. The design
handles both paths:

- The **Function** attempts the transition with App Identity and, if that is rejected, still returns
  the computed destination step.
- The **Page frontend** currently performs the transition directly via `sdk.cma` (the acting user's
  token), which always has workflow permission inside the web app. This keeps local development and
  the demo fully working without a deployed function. The Function remains the single source of the
  routing/audit logic for the eventual production wiring.

## Prerequisites in the target space

- Workflows enabled (Enterprise).
- A Workflow Definition with ordered steps (e.g. `Draft → Legal Review → Final Approval → Approved`),
  ideally `flowType: no_restriction` so denials can route back across non-adjacent steps.
- Entries with active workflows parked on review steps.

## Run locally

```bash
npm install
npm run dev
```

The dev server runs on `http://localhost:3000`. Create an app definition
(`npm run create-app-definition`) with the **App configuration** and **Page** locations pointing at
that localhost URL, install it into a space that meets the prerequisites, then open the Page app from
the space's apps menu. Configure the workflow definition and approver tiers on the config screen
first.

## Set up the workflow (admin script)

Neither the app nor the Contentful MCP can enumerate/mutate workflow definitions outside the web
app, so `scripts/workflow-admin.mjs` uses a CMA token to do the "hard part": inspect definitions +
steps, optionally create a demo workflow, and seed entries onto a step.

```bash
# List workflow definitions (with step IDs) and active workflows
CMA_TOKEN=CFPAT-xxxx npm run wf:list

# Create a demo "Content Approval" workflow (Draft → Legal Review → Final Approval) for a content type
CMA_TOKEN=CFPAT-xxxx CONTENT_TYPE=landingPage npm run wf:create-demo

# Put some entries onto a step so the queue has content (get the IDs from wf:list)
CMA_TOKEN=CFPAT-xxxx CONTENT_TYPE=landingPage COUNT=3 npm run wf:seed <workflowDefinitionId> <stepId>
```

Env vars: `CMA_TOKEN` (required), `SPACE_ID` (default `phci7gs546o3`), `ENV_ID` (default `main`),
`CONTENT_TYPE` (default `landingPage`), `COUNT` (default `3`).

## Configuration model (installation parameters)

```ts
{
  workflowDefinitionId?: string;
  tierRules: { approverEmail: string; tier: number; stepId?: string }[];
  routingRules: { tier: number; denyStepsBack: number }[];
  livePreviewConfigId?: string;
  aiActionId?: string;
  aiActionLabel?: string;
}
```

- `tierRules` map an approver (by email) to a tier and, optionally, the step they gate — this is how
  the queue is scoped to a specific approver (native Workflows have no per-user assignee).
- `routingRules` define how many steps back a denial routes for each tier (defaults to 1).
- `livePreviewConfigId` builds the web-app live preview URL
  (`…/entries/{entryId}/preview/{configId}`) opened by the Preview button in a new tab.
- `aiActionId` / `aiActionLabel` back the "send to AI Action for rerun" deny option. The invocation
  is currently mocked (recorded as a comment); wiring a real `POST /ai_actions/{id}/invoke` through a
  backend endpoint is a follow-up.

## Ship (deploy the Function + App Action)

```bash
npm run build            # builds the frontend into ./build
npm run build:functions  # bundles functions into ./build/functions
npm run upload           # uploads the bundle and activates it
npm run upsert-actions   # creates/updates the Custom App Action from the manifest
```

## Scripts

- `npm test` — run the Vitest suite (includes `src/lib/routing.test.ts` covering the routing engine).
- `npm run dev` / `npm start` — local dev server.
- `npm run build` — production frontend build.
- `npm run build:functions` — bundle the Contentful Function (non-interactive).
- `npm run upsert-actions` — sync the App Action defined in `contentful-app-manifest.json`.
- `npm run upload` / `npm run upload-ci` — upload and activate the app bundle.
