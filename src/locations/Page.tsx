import { useCallback, useEffect, useMemo, useState } from 'react';
import { PageAppSDK } from '@contentful/app-sdk';
import { useSDK } from '@contentful/react-apps-toolkit';
import {
  Box,
  Flex,
  Stack,
  Heading,
  Paragraph,
  Text,
  Table,
  Button,
  Note,
  Spinner,
  Badge,
  Modal,
  Textarea,
  FormControl,
  Select,
  Checkbox,
} from '@contentful/f36-components';
import { css } from 'emotion';
import {
  AppInstallationParameters,
  EMPTY_PARAMETERS,
  PendingApprovalItem,
  SpaceUserOption,
} from '../lib/types';
import {
  approveAndPublish,
  buildPreviewUrl,
  denyAndRevert,
  getWorkflowDefinition,
  listPendingApprovals,
  listSpaceUsers,
  WorkflowDefinitionSummary,
} from '../lib/approvalApi';
import { resolveTierForUser } from '../lib/routing';

const layout = css({ margin: '40px auto', maxWidth: '1080px', padding: '0 24px' });

const Page = () => {
  const sdk = useSDK<PageAppSDK>();

  const params = useMemo<AppInstallationParameters>(
    () => ({
      ...EMPTY_PARAMETERS,
      ...((sdk.parameters.installation as AppInstallationParameters) ?? {}),
    }),
    [sdk.parameters.installation]
  );

  const userEmail = sdk.user.email;
  const userName =
    `${sdk.user.firstName ?? ''} ${sdk.user.lastName ?? ''}`.trim() || userEmail;
  const defaultLocale = sdk.locales.default;
  const tier = resolveTierForUser(params, userEmail);

  const [definition, setDefinition] = useState<WorkflowDefinitionSummary | null>(null);
  const [items, setItems] = useState<PendingApprovalItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [users, setUsers] = useState<SpaceUserOption[]>([]);
  const [denyTarget, setDenyTarget] = useState<PendingApprovalItem | null>(null);
  const [denyComment, setDenyComment] = useState('');
  const [denyReviewerId, setDenyReviewerId] = useState('');
  const [denyAiRerun, setDenyAiRerun] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (!params.workflowDefinitionId) {
        setDefinition(null);
        setItems([]);
        return;
      }
      const def = await getWorkflowDefinition(sdk.cma, params.workflowDefinitionId);
      if (!def) {
        setError('The configured workflow definition could not be found.');
        setItems([]);
        return;
      }
      setDefinition(def);
      setItems(
        await listPendingApprovals(sdk.cma, params, def, userEmail, defaultLocale)
      );
    } catch (e) {
      setError(
        'Failed to load approvals. Confirm Workflows is enabled and the app can read workflows in this environment.'
      );
    } finally {
      setLoading(false);
    }
  }, [sdk.cma, params, userEmail, defaultLocale]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    listSpaceUsers(sdk.cma).then(setUsers);
  }, [sdk.cma]);

  const previewUrlFor = useCallback(
    (item: PendingApprovalItem) =>
      buildPreviewUrl(
        params,
        {
          spaceId: sdk.ids.space,
          environmentId: sdk.ids.environmentAlias ?? sdk.ids.environment,
        },
        item.entryId
      ),
    [params, sdk.ids.space, sdk.ids.environment, sdk.ids.environmentAlias]
  );

  const handleApprove = useCallback(
    async (item: PendingApprovalItem) => {
      setBusyId(item.workflowId);
      try {
        const result = await approveAndPublish(sdk.cma, item, { userName, tier });
        sdk.notifier.success(
          result.published
            ? `Approved — “${item.entryTitle}” is now live.`
            : 'Approved, but publishing was blocked (check entry validation).'
        );
        await refresh();
      } catch (e) {
        sdk.notifier.error('Could not approve. The workflow may have changed — try refreshing.');
      } finally {
        setBusyId(null);
      }
    },
    [sdk, userName, tier, refresh]
  );

  const openDeny = (item: PendingApprovalItem) => {
    setDenyTarget(item);
    setDenyComment('');
    setDenyReviewerId('');
    setDenyAiRerun(false);
  };

  const closeDeny = () => setDenyTarget(null);

  const canConfirmDeny = !!denyComment.trim() && !!denyReviewerId;

  const confirmDeny = useCallback(async () => {
    if (!denyTarget || !definition || !canConfirmDeny) return;
    setBusyId(denyTarget.workflowId);
    try {
      const result = await denyAndRevert(sdk.cma, {
        item: denyTarget,
        params,
        definition,
        comment: denyComment,
        reviewerId: denyReviewerId,
        aiRerun: denyAiRerun,
        actor: { userName, tier },
      });
      const parts: string[] = [`reverted to “${result.toStepName}”`];
      if (result.taskCreated) parts.push('task assigned');
      if (denyAiRerun && result.aiRerunTriggered) {
        parts.push(`sent to AI Action “${params.aiActionLabel || params.aiActionId || 'rerun'}”`);
      }
      sdk.notifier.success(`Denied — ${parts.join(', ')}.`);
      closeDeny();
      await refresh();
    } catch (e) {
      sdk.notifier.error('Could not deny. The workflow may have changed — try refreshing.');
    } finally {
      setBusyId(null);
    }
  }, [
    sdk,
    denyTarget,
    definition,
    canConfirmDeny,
    denyComment,
    denyReviewerId,
    denyAiRerun,
    params,
    userName,
    tier,
    refresh,
  ]);

  if (loading) {
    return (
      <Flex className={layout} justifyContent="center" alignItems="center">
        <Spinner size="large" />
      </Flex>
    );
  }

  if (!params.workflowDefinitionId) {
    return (
      <Box className={layout}>
        <Note variant="primary">
          No workflow definition is configured yet. Open this app’s configuration screen and select
          the workflow to govern.
        </Note>
      </Box>
    );
  }

  if (error) {
    return (
      <Box className={layout}>
        <Note variant="negative">{error}</Note>
        <Box marginTop="spacingM">
          <Button onClick={refresh}>Retry</Button>
        </Box>
      </Box>
    );
  }

  return (
    <Box className={layout}>
      <Stack flexDirection="column" alignItems="flex-start" spacing="spacingXs">
        <Heading>Approvals for {userName}</Heading>
        <Paragraph>
          <b>{items.length}</b> item{items.length === 1 ? '' : 's'} awaiting your review
          {definition ? ` in “${definition.name}”` : ''}.
        </Paragraph>
      </Stack>

      <Box marginTop="spacingL">
        {items.length === 0 ? (
          <Note variant="positive">Nothing is waiting on you right now.</Note>
        ) : (
          <Table>
            <Table.Head>
              <Table.Row>
                <Table.Cell>Entry</Table.Cell>
                <Table.Cell>Type</Table.Cell>
                <Table.Cell>Current step</Table.Cell>
                <Table.Cell>Actions</Table.Cell>
              </Table.Row>
            </Table.Head>
            <Table.Body>
              {items.map((item) => {
                const busy = busyId === item.workflowId;
                return (
                  <Table.Row key={item.workflowId}>
                    <Table.Cell>
                      <Text fontWeight="fontWeightMedium">{item.entryTitle}</Text>
                    </Table.Cell>
                    <Table.Cell>{item.contentTypeName}</Table.Cell>
                    <Table.Cell>
                      <Badge variant="warning">{item.currentStepName}</Badge>
                    </Table.Cell>
                    <Table.Cell>
                      <Stack spacing="spacingXs">
                        <Button
                          as="a"
                          size="small"
                          variant="secondary"
                          href={previewUrlFor(item)}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Preview
                        </Button>
                        <Button
                          size="small"
                          variant="positive"
                          isDisabled={busy}
                          isLoading={busy}
                          onClick={() => handleApprove(item)}
                        >
                          Approve
                        </Button>
                        <Button
                          size="small"
                          variant="negative"
                          isDisabled={busy}
                          onClick={() => openDeny(item)}
                        >
                          Deny
                        </Button>
                      </Stack>
                    </Table.Cell>
                  </Table.Row>
                );
              })}
            </Table.Body>
          </Table>
        )}
      </Box>

      <Modal isShown={!!denyTarget} onClose={closeDeny}>
        {() => (
          <>
            <Modal.Header title="Deny entry" onClose={closeDeny} />
            <Modal.Content>
              <Paragraph>
                Denying <b>{denyTarget?.entryTitle}</b> reverts it from “
                {denyTarget?.currentStepName}” to the previous step.
              </Paragraph>
              <FormControl isRequired>
                <FormControl.Label>Deny reason / comment</FormControl.Label>
                <Textarea
                  rows={3}
                  value={denyComment}
                  placeholder="Explain what needs to change…"
                  onChange={(e) => setDenyComment(e.target.value)}
                />
                <FormControl.HelpText>
                  Creates a task on the entry assigned to the reviewer below.
                </FormControl.HelpText>
              </FormControl>
              <FormControl isRequired>
                <FormControl.Label>Reviewer (task assignee)</FormControl.Label>
                <Select
                  value={denyReviewerId}
                  onChange={(e) => setDenyReviewerId(e.target.value)}
                >
                  <Select.Option value="">Select a reviewer…</Select.Option>
                  {users.map((u) => (
                    <Select.Option key={u.id} value={u.id}>
                      {u.name}
                    </Select.Option>
                  ))}
                </Select>
              </FormControl>
              <FormControl>
                <Checkbox
                  isChecked={denyAiRerun}
                  onChange={(e) => setDenyAiRerun(e.target.checked)}
                >
                  Also send to AI Action to regenerate
                  {params.aiActionLabel ? ` (“${params.aiActionLabel}”)` : ''} (mock)
                </Checkbox>
              </FormControl>
            </Modal.Content>
            <Modal.Controls>
              <Button variant="transparent" onClick={closeDeny}>
                Cancel
              </Button>
              <Button
                variant="negative"
                isDisabled={!canConfirmDeny || busyId === denyTarget?.workflowId}
                isLoading={busyId === denyTarget?.workflowId}
                onClick={confirmDeny}
              >
                Deny
              </Button>
            </Modal.Controls>
          </>
        )}
      </Modal>
    </Box>
  );
};

export default Page;
