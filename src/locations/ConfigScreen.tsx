import { useCallback, useState, useEffect } from 'react';
import { ConfigAppSDK } from '@contentful/app-sdk';
import {
  Heading,
  Subheading,
  Form,
  FormControl,
  Paragraph,
  Flex,
  Stack,
  Select,
  TextInput,
  Table,
  Button,
  Note,
  Badge,
} from '@contentful/f36-components';
import { css } from 'emotion';
import { useSDK } from '@contentful/react-apps-toolkit';
import {
  AppInstallationParameters,
  EMPTY_PARAMETERS,
  RoutingRule,
  TierRule,
} from '../lib/types';
import {
  listWorkflowDefinitions,
  WorkflowDefinitionSummary,
} from '../lib/approvalApi';

const ConfigScreen = () => {
  const sdk = useSDK<ConfigAppSDK>();
  const [parameters, setParameters] = useState<AppInstallationParameters>(EMPTY_PARAMETERS);
  const [definitions, setDefinitions] = useState<WorkflowDefinitionSummary[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  const selectedDefinition = definitions.find(
    (def) => def.id === parameters.workflowDefinitionId
  );

  const onConfigure = useCallback(async () => {
    const currentState = await sdk.app.getCurrentState();
    return { parameters, targetState: currentState };
  }, [parameters, sdk]);

  useEffect(() => {
    sdk.app.onConfigure(() => onConfigure());
  }, [sdk, onConfigure]);

  useEffect(() => {
    (async () => {
      const currentParameters =
        (await sdk.app.getParameters<AppInstallationParameters>()) ?? null;
      if (currentParameters) {
        setParameters({ ...EMPTY_PARAMETERS, ...currentParameters });
      }
      try {
        setDefinitions(await listWorkflowDefinitions(sdk.cma));
      } catch (e) {
        setLoadError(
          'Could not load workflow definitions. Make sure Workflows is enabled for this space and the app has access.'
        );
      }
      sdk.app.setReady();
    })();
  }, [sdk]);

  const updateTierRule = (index: number, patch: Partial<TierRule>) => {
    setParameters((prev) => {
      const tierRules = [...prev.tierRules];
      tierRules[index] = { ...tierRules[index], ...patch };
      return { ...prev, tierRules };
    });
  };

  const addTierRule = () => {
    setParameters((prev) => ({
      ...prev,
      tierRules: [...prev.tierRules, { approverEmail: '', tier: 1, stepId: undefined }],
    }));
  };

  const removeTierRule = (index: number) => {
    setParameters((prev) => ({
      ...prev,
      tierRules: prev.tierRules.filter((_, i) => i !== index),
    }));
  };

  const updateRoutingRule = (index: number, patch: Partial<RoutingRule>) => {
    setParameters((prev) => {
      const routingRules = [...prev.routingRules];
      routingRules[index] = { ...routingRules[index], ...patch };
      return { ...prev, routingRules };
    });
  };

  const addRoutingRule = () => {
    setParameters((prev) => ({
      ...prev,
      routingRules: [...prev.routingRules, { tier: 1, denyStepsBack: 1 }],
    }));
  };

  const removeRoutingRule = (index: number) => {
    setParameters((prev) => ({
      ...prev,
      routingRules: prev.routingRules.filter((_, i) => i !== index),
    }));
  };

  return (
    <Flex flexDirection="column" className={css({ margin: '80px auto', maxWidth: '900px' })}>
      <Form>
        <Heading>Approval Queue configuration</Heading>
        <Paragraph>
          Layer tier-aware Approve/Deny routing on top of a native Workflow. Choose the workflow
          this app governs, map approvers to tiers, and define how far a denial routes back.
        </Paragraph>

        {loadError && (
          <Note variant="warning" className={css({ marginBottom: '24px' })}>
            {loadError}
          </Note>
        )}

        <FormControl>
          <FormControl.Label>Workflow definition</FormControl.Label>
          <Select
            value={parameters.workflowDefinitionId ?? ''}
            onChange={(e) =>
              setParameters((prev) => ({
                ...prev,
                workflowDefinitionId: e.target.value || undefined,
              }))
            }
          >
            <Select.Option value="">Select a workflow definition…</Select.Option>
            {definitions.map((def) => (
              <Select.Option key={def.id} value={def.id}>
                {def.name}
              </Select.Option>
            ))}
          </Select>
          <FormControl.HelpText>
            The queue lists entries whose active workflow uses this definition.
          </FormControl.HelpText>
        </FormControl>

        {selectedDefinition && (
          <Stack flexDirection="column" alignItems="flex-start" spacing="spacingS">
            <Subheading>Steps in “{selectedDefinition.name}”</Subheading>
            <Stack spacing="spacingXs" flexWrap="wrap">
              {selectedDefinition.steps.map((step, i) => (
                <Badge key={step.id} variant="secondary">
                  {i + 1}. {step.name}
                </Badge>
              ))}
            </Stack>
          </Stack>
        )}

        <Subheading className={css({ marginTop: '32px' })}>Approver tiers</Subheading>
        <Paragraph>
          Map each approver (by email) to a tier and, optionally, the step they gate. Tier drives
          how far a denial routes back.
        </Paragraph>
        <Table>
          <Table.Head>
            <Table.Row>
              <Table.Cell>Approver email</Table.Cell>
              <Table.Cell>Tier</Table.Cell>
              <Table.Cell>Gated step (optional)</Table.Cell>
              <Table.Cell />
            </Table.Row>
          </Table.Head>
          <Table.Body>
            {parameters.tierRules.map((rule, index) => (
              <Table.Row key={index}>
                <Table.Cell>
                  <TextInput
                    value={rule.approverEmail}
                    placeholder="approver@example.com"
                    onChange={(e) => updateTierRule(index, { approverEmail: e.target.value })}
                  />
                </Table.Cell>
                <Table.Cell>
                  <TextInput
                    type="number"
                    value={String(rule.tier)}
                    onChange={(e) =>
                      updateTierRule(index, { tier: Number(e.target.value) || 1 })
                    }
                  />
                </Table.Cell>
                <Table.Cell>
                  <Select
                    value={rule.stepId ?? ''}
                    isDisabled={!selectedDefinition}
                    onChange={(e) =>
                      updateTierRule(index, { stepId: e.target.value || undefined })
                    }
                  >
                    <Select.Option value="">Any step</Select.Option>
                    {selectedDefinition?.steps.map((step) => (
                      <Select.Option key={step.id} value={step.id}>
                        {step.name}
                      </Select.Option>
                    ))}
                  </Select>
                </Table.Cell>
                <Table.Cell>
                  <Button variant="negative" size="small" onClick={() => removeTierRule(index)}>
                    Remove
                  </Button>
                </Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table>
        <Button variant="secondary" size="small" onClick={addTierRule}>
          Add approver
        </Button>

        <Subheading className={css({ marginTop: '32px' })}>Deny routing rules</Subheading>
        <Paragraph>
          For each tier, set how many steps a denial sends the entry back (e.g. tier 1 → back 1,
          tier 2 → back 2). Defaults to 1 step if a tier has no rule.
        </Paragraph>
        <Table>
          <Table.Head>
            <Table.Row>
              <Table.Cell>Tier</Table.Cell>
              <Table.Cell>Steps back on deny</Table.Cell>
              <Table.Cell />
            </Table.Row>
          </Table.Head>
          <Table.Body>
            {parameters.routingRules.map((rule, index) => (
              <Table.Row key={index}>
                <Table.Cell>
                  <TextInput
                    type="number"
                    value={String(rule.tier)}
                    onChange={(e) =>
                      updateRoutingRule(index, { tier: Number(e.target.value) || 1 })
                    }
                  />
                </Table.Cell>
                <Table.Cell>
                  <TextInput
                    type="number"
                    value={String(rule.denyStepsBack)}
                    onChange={(e) =>
                      updateRoutingRule(index, { denyStepsBack: Number(e.target.value) || 1 })
                    }
                  />
                </Table.Cell>
                <Table.Cell>
                  <Button
                    variant="negative"
                    size="small"
                    onClick={() => removeRoutingRule(index)}
                  >
                    Remove
                  </Button>
                </Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table>
        <Button variant="secondary" size="small" onClick={addRoutingRule}>
          Add routing rule
        </Button>

        <Subheading className={css({ marginTop: '32px' })}>Preview & AI Action</Subheading>
        <FormControl>
          <FormControl.Label>Live preview configuration ID</FormControl.Label>
          <TextInput
            value={parameters.livePreviewConfigId ?? ''}
            placeholder="e.g. 0333xqieNENtLDcLU6DjNM"
            onChange={(e) =>
              setParameters((prev) => ({
                ...prev,
                livePreviewConfigId: e.target.value || undefined,
              }))
            }
          />
          <FormControl.HelpText>
            The Preview button opens the web-app live preview:{' '}
            <code>…/entries/&#123;entryId&#125;/preview/&#123;configId&#125;</code>. Copy the segment
            after <code>/preview/</code> from any entry’s live preview URL. Leave blank to open the
            entry editor instead.
          </FormControl.HelpText>
        </FormControl>

        <FormControl>
          <FormControl.Label>AI Action ID (for “rerun” on deny)</FormControl.Label>
          <TextInput
            value={parameters.aiActionId ?? ''}
            placeholder="AI Action ID"
            onChange={(e) =>
              setParameters((prev) => ({
                ...prev,
                aiActionId: e.target.value || undefined,
              }))
            }
          />
        </FormControl>

        <FormControl>
          <FormControl.Label>AI Action label</FormControl.Label>
          <TextInput
            value={parameters.aiActionLabel ?? ''}
            placeholder="e.g. Regenerate copy"
            onChange={(e) =>
              setParameters((prev) => ({
                ...prev,
                aiActionLabel: e.target.value || undefined,
              }))
            }
          />
          <FormControl.HelpText>
            Shown in the deny dialog. Wiring a real AI Action invocation is a follow-up; the mock
            records the request as a comment.
          </FormControl.HelpText>
        </FormControl>
      </Form>
    </Flex>
  );
};

export default ConfigScreen;
