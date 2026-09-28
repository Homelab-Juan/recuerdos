/**
 * The receipt attachment: a photo, a proposal, and an explicit yes.
 *
 * It sits in the composer because that is where an attachment belongs, and it is
 * the only surface in the assistant that can write. Three rules shape it:
 *
 *  1. **Nothing is written without a tap on `ai-receipt-confirm`.** The proposal
 *     is rendered from the shared ViewSpec registry, and every value the model did
 *     not read is shown as its own row. A wrong amount silently committed is worse
 *     than no feature, so the default answer is "not yet".
 *  2. **The engine that read the photo is named, and so is the absence of one.**
 *     The badge is the same `EngineBadge` a chat turn uses, so a proposal read by
 *     a vision model cannot be confused with an answer the deterministic rules
 *     produced. When nothing can read an image the control says so *before* it is
 *     pressed and never pretends afterwards.
 *  3. **Every control is reachable.** Each carries an `accessibilityLabel` and a
 *     ≥44px target, and every failure is announced rather than only coloured.
 */
import { t } from '@/i18n';
import { useTheme } from '@/shared/ui/theme';
import { Body, Caption, Micro } from '@/shared/ui/components/Typography';
import { Input } from '@/shared/ui/components/Input';
import { ViewSpecRenderer } from '@/lib/ai/v2/blocks/registry';
import { Check, Paperclip, Pencil, ScanLine, X } from 'lucide-react-native';
import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Platform,
  Pressable,
  ScrollView,
  View,
  type ViewStyle,
} from 'react-native';
import { useRouter } from 'expo-router';

import { EngineBadge } from './EngineBadge';
import type { TurnEngine } from '../hooks/conversationState';
import type { ReceiptEdits } from '../vision/receiptProposal';
import { receiptProposalSpec } from '../vision/receiptProposalSpec';
import type { ReceiptCaptureState, ReceiptProposalState } from '../vision/receiptState';
import { useReceiptCapture, type UseReceiptCaptureReturn } from '../vision/useReceiptCapture';

/** WCAG 2.1 AA target size, matching the rest of the composer. */
const MIN_TOUCH = 44;

/** A receipt is long enough to review and short enough to keep the transcript. */
const PREVIEW_MAX_HEIGHT = 420;

/** The photo, small: it identifies the attachment, it is not the content. */
const THUMBNAIL = 56;

type ReceiptAttachmentProps = {
  /**
   * Injected by tests. Defaults to the real flow, which keeps the screen itself a
   * pure mount with no receipt logic in it.
   */
  capture?: UseReceiptCaptureReturn;
};

export function ReceiptAttachment({ capture }: ReceiptAttachmentProps) {
  const own = useReceiptCapture();
  return <ReceiptTray flow={capture ?? own} />;
}

function ReceiptTray({ flow }: { flow: UseReceiptCaptureReturn }) {
  const { colors, tokens } = useTheme();
  const router = useRouter();
  const { state, availability, accountName } = flow;

  const proposalState = holdsProposalState(state) ? state : null;
  const proposal = proposalState ? proposalState.proposal : null;
  const engine = engineOf(state);
  const spec = useMemo(() => (proposal ? receiptProposalSpec(proposal) : null), [proposal]);
  // True only while work is genuinely running. A proposal, a refusal, a failure
  // and a finished write each have their own block and must not show a spinner.
  const inFlight = state.kind === 'picking' || state.kind === 'preparing' || state.kind === 'extracting';

  // The editor's text lives here rather than in the fields, so `confirm` can be
  // handed exactly what was typed. It is seeded on the tap that opens the editor
  // — not in an effect — so a second attachment starts from its own values and
  // an unfocused effect cannot rewrite what someone is halfway through typing.
  const [edits, setEdits] = useState<ReceiptEdits>({ amountText: '', nameText: '' });
  const editing = state.kind === 'editing';

  const openEditor = useCallback(() => {
    if (!proposal) return;
    setEdits({
      amountText: String(proposal.amount).replace('.', ','),
      nameText: proposal.merchantName ?? '',
    });
    flow.beginEdit();
  }, [flow, proposal]);

  const confirm = useCallback(() => {
    // A blank field means "leave it as the receipt read it", which
    // `withReceiptEdits` implements — so a half-open editor can never blank out
    // the amount.
    void flow.confirm(editing ? edits : undefined);
  }, [edits, editing, flow]);

  const unavailable = availability.kind === 'unavailable';
  const busy = flow.busy;
  const disabled = busy || unavailable;
  const showTray = state.kind !== 'idle';

  const surfaceStyle: ViewStyle = {
    borderRadius: tokens.radius.lg,
    borderWidth: tokens.borderWidths.hairline,
    borderColor: colors.border,
    backgroundColor: colors.card,
    padding: tokens.spacing[12],
    gap: tokens.spacing[8],
  };

  return (
    <View className="gap-2" testID="ai-receipt">
      {showTray ? (
        <View style={surfaceStyle} testID="ai-receipt-tray">
          {proposal ? (
            <View className="flex-row items-start gap-3">
              {proposal.receiptPath ? (
                <Image
                  source={{ uri: proposal.receiptPath }}
                  style={{
                    width: THUMBNAIL,
                    height: THUMBNAIL,
                    borderRadius: tokens.radius.sm,
                    borderWidth: tokens.borderWidths.hairline,
                    borderColor: colors.border,
                  }}
                  resizeMode="cover"
                  accessible
                  accessibilityRole="image"
                  accessibilityLabel={t('ai.receipt_thumbnail')}
                  testID="ai-receipt-thumbnail"
                />
              ) : null}
              <ScrollView
                className="flex-1"
                style={{ maxHeight: PREVIEW_MAX_HEIGHT }}
                testID="ai-receipt-preview"
              >
                {spec ? <ViewSpecRenderer spec={spec} /> : null}
              </ScrollView>
            </View>
          ) : inFlight ? (
            // Only the states that are genuinely working show a progress row. An
            // error, a refusal or a finished write has its own block below, and
            // showing a spinner beside it would say the opposite of what happened.
            <View
              className="flex-row items-center gap-2"
              testID="ai-receipt-status"
              accessibilityLiveRegion="polite"
              accessibilityRole="progressbar"
              accessibilityLabel={statusText(state.kind)}
            >
              <ActivityIndicator size="small" color={colors.primary} />
              <Body>{statusText(state.kind)}</Body>
            </View>
          ) : null}

          {/* Which engine read the photo — or that none could. The same badge a
              chat turn uses, so "a model read this" reads one way here too. */}
          {engine ? <EngineBadge engine={engine} turnId="receipt" compact /> : null}

          {proposal && accountName ? (
            <Micro className="text-subtext" testID="ai-receipt-account">
              {t('ai.receipt_target_account', { account: accountName })}
            </Micro>
          ) : null}

          {state.kind === 'error' ? (
            <View
              accessibilityRole="alert"
              testID="ai-receipt-error"
              style={{
                borderLeftWidth: 3,
                borderLeftColor: colors.danger,
                backgroundColor: colors.dangerSoft,
                borderRadius: tokens.radius.md,
                padding: tokens.spacing[8],
              }}
            >
              <Body color="danger">{state.message}</Body>
            </View>
          ) : null}

          {state.kind === 'needs_model' ? (
            <View className="gap-1">
              <Body testID="ai-receipt-needs-model" accessibilityLiveRegion="polite">
                {t(state.reasonKey)}
              </Body>
              {/* The manual path is offered, not implied. */}
              <Micro className="text-subtext">{t('ai.receipt_manual_path')}</Micro>
            </View>
          ) : null}

          {state.kind === 'saved' ? (
            <View className="gap-1" testID="ai-receipt-status">
              <Body accessibilityLiveRegion="polite">
                {t('ai.receipt_saved_summary', { name: state.saved.name ?? '' })}
              </Body>
              <Micro className="text-subtext" testID="ai-receipt-saved-id">
                {t('ai.receipt_saved_id', { id: state.saved.id, route: state.saved.route })}
              </Micro>
              <View className="flex-row flex-wrap items-center gap-1">
                <TextAction
                  testID="ai-receipt-open"
                  role="link"
                  label={t('ai.receipt_open_finance')}
                  onPress={() => router.push(state.saved.route as never)}
                  tone="primary"
                />
                <TextAction
                  testID="ai-receipt-dismiss"
                  role="button"
                  label={t('ai.receipt_dismiss')}
                  onPress={flow.dismiss}
                />
              </View>
            </View>
          ) : null}

          {proposalState ? (
            <ReceiptActions
              state={proposalState}
              edits={edits}
              onEdits={setEdits}
              onConfirm={confirm}
              onEdit={openEditor}
              onEndEdit={flow.endEdit}
              onCancel={flow.cancel}
            />
          ) : null}
        </View>
      ) : null}

      {/* The control row. Always present so the feature is discoverable; the
          annotation states which engine will read the photo, or that none can. */}
      <View className="flex-row items-center gap-2">
        <ToolButton
          testID="ai-attach"
          label={t('ai.receipt_attach')}
          hint={unavailable ? t(availability.kind === 'unavailable' ? availability.reasonKey : 'ai.receipt_attach') : undefined}
          onPress={() => void flow.attach(Platform.OS === 'web' ? 'library' : 'camera')}
          disabled={disabled}
          icon={<Paperclip size={20} color={unavailable ? colors.subtext : colors.primary} />}
        />

        {Platform.OS === 'web' ? (
          <ToolButton
            testID="ai-paste-image"
            label={t('ai.receipt_paste')}
            onPress={() => void flow.attach('paste')}
            disabled={disabled}
            icon={<ScanLine size={20} color={colors.subtext} />}
          />
        ) : null}

        {/* The hint describes the control above it — which engine will read the
            *next* photo. While a proposal is on screen the badge already names
            the engine that read this one, so a second, different statement would
            only compete with it. */}
        {!proposalState ? (
          <Micro className="flex-1 text-subtext" testID="ai-receipt-engine-hint">
            {engineHint(availability)}
          </Micro>
        ) : null}

        {showTray && !proposal && state.kind !== 'saved' ? (
          <ToolButton
            testID="ai-receipt-clear"
            label={t('ai.receipt_clear')}
            onPress={flow.cancel}
            icon={<X size={18} color={colors.subtext} />}
          />
        ) : null}
      </View>
    </View>
  );
}

// ── The proposal's actions ─────────────────────────────────────────────────────

type ReceiptActionsProps = {
  state: ReceiptProposalState;
  edits: ReceiptEdits;
  onEdits: (edits: ReceiptEdits) => void;
  onConfirm: () => void;
  onEdit: () => void;
  onEndEdit: () => void;
  onCancel: () => void;
};

function ReceiptActions({
  state,
  edits,
  onEdits,
  onConfirm,
  onEdit,
  onEndEdit,
  onCancel,
}: ReceiptActionsProps) {
  const { colors } = useTheme();
  const saving = state.kind === 'saving';
  const editing = state.kind === 'editing';

  return (
    <View className="gap-2">
      {editing ? (
        <View className="gap-2" testID="ai-receipt-editor">
          <ReceiptField
            testID="ai-receipt-edit-amount"
            label={t('ai.receipt_field_amount')}
            value={edits.amountText}
            onChange={(amountText) => onEdits({ ...edits, amountText })}
          />
          <ReceiptField
            testID="ai-receipt-edit-name"
            label={t('ai.receipt_field_merchant')}
            value={edits.nameText}
            onChange={(nameText) => onEdits({ ...edits, nameText })}
          />
        </View>
      ) : null}

      <View className="flex-row flex-wrap items-center gap-2">
        <ToolButton
          testID="ai-receipt-confirm"
          label={t('ai.receipt_confirm')}
          hint={saving ? t('ai.receipt_saving') : t('ai.receipt_confirm_hint')}
          onPress={onConfirm}
          disabled={saving}
          tone="primary"
          icon={<Check size={20} color={colors.onPrimary} />}
        />
        {editing ? (
          <ToolButton
            testID="ai-receipt-edit-done"
            label={t('ai.receipt_edit_done')}
            onPress={onEndEdit}
            icon={<Check size={20} color={colors.subtext} />}
          />
        ) : (
          <ToolButton
            testID="ai-receipt-edit"
            label={t('ai.receipt_edit')}
            onPress={onEdit}
            disabled={saving}
            icon={<Pencil size={20} color={colors.subtext} />}
          />
        )}
        <ToolButton
          testID="ai-receipt-cancel"
          label={t('ai.receipt_cancel')}
          onPress={onCancel}
          disabled={saving}
          icon={<X size={20} color={colors.subtext} />}
        />
      </View>
    </View>
  );
}

// ── Primitives ──────────────────────────────────────────────────────────────────

/**
 * A labelled, ≥44px icon control. Every button in this tray is one of these, so
 * the target size and the spoken name cannot drift apart between controls.
 *
 * `hint` becomes the spoken label when there is something to add to the name —
 * the saving state, or the reason the control is disabled — so the state is
 * available to a screen reader and not only as a spinner.
 */
function ToolButton({
  testID,
  label,
  hint,
  onPress,
  icon,
  disabled = false,
  tone = 'default',
}: {
  testID: string;
  label: string;
  hint?: string;
  onPress: () => void;
  icon: React.ReactNode;
  disabled?: boolean;
  tone?: 'default' | 'primary';
}) {
  const { colors, tokens } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={hint ? `${label}. ${hint}` : label}
      accessibilityState={{ disabled }}
      testID={testID}
      style={({ pressed }) => ({
        minWidth: MIN_TOUCH,
        minHeight: MIN_TOUCH,
        borderRadius: tokens.radius.md,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: tokens.spacing[10],
        backgroundColor: tone === 'primary' ? colors.primary : colors.card,
        borderWidth: tone === 'primary' ? 0 : tokens.borderWidths.hairline,
        borderColor: colors.border,
        opacity: disabled ? tokens.opacity.disabled : pressed ? tokens.opacity.pressed : 1,
      })}
    >
      {icon}
    </Pressable>
  );
}

/** A text control at the same target size, for the two post-save actions. */
function TextAction({
  testID,
  role,
  label,
  onPress,
  tone = 'subtext',
}: {
  testID: string;
  role: 'button' | 'link';
  label: string;
  onPress: () => void;
  tone?: 'primary' | 'subtext';
}) {
  const { tokens } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole={role}
      accessibilityLabel={label}
      testID={testID}
      style={({ pressed }) => ({
        minHeight: MIN_TOUCH,
        justifyContent: 'center',
        paddingHorizontal: tokens.spacing[8],
        opacity: pressed ? tokens.opacity.pressed : 1,
      })}
    >
      <Caption color={tone}>{label}</Caption>
    </Pressable>
  );
}

/** A labelled field. The label is the accessible name, never a placeholder. */
function ReceiptField({
  testID,
  label,
  value,
  onChange,
}: {
  testID: string;
  label: string;
  value: string;
  onChange: (text: string) => void;
}) {
  return (
    <Input
      value={value}
      onChangeText={onChange}
      accessibilityLabel={label}
      testID={testID}
      autoCapitalize="none"
    />
  );
}

// ── State readers ──────────────────────────────────────────────────────────────

function holdsProposalState(state: ReceiptCaptureState): state is ReceiptProposalState {
  return state.kind === 'proposal' || state.kind === 'editing' || state.kind === 'saving';
}

function engineOf(state: ReceiptCaptureState): TurnEngine | null {
  if (state.kind === 'proposal' || state.kind === 'editing' || state.kind === 'needs_model') {
    return state.engine;
  }
  return null;
}

function statusText(kind: ReceiptCaptureState['kind']): string {
  if (kind === 'picking') return t('ai.receipt_picking');
  if (kind === 'preparing') return t('ai.receipt_preparing');
  if (kind === 'extracting') return t('ai.receipt_extracting');
  return t('ai.receipt_saving');
}

function engineHint(availability: UseReceiptCaptureReturn['availability']): string {
  if (availability.kind === 'probing') return t('ai.receipt_engine_probing');
  if (availability.kind === 'ready') {
    return t('ai.receipt_engine_ready', { engine: availability.engine.reason ?? '' });
  }
  return t(availability.reasonKey);
}
