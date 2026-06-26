import { Button } from '@/shared/ui/components/Button';
import React from 'react';
import { View, type ViewStyle } from 'react-native';

type EditFooter = {
  layout: 'edit';
  cancel: { onPress: () => void; label?: string };
  save?: { onPress: () => void; label: string; disabled?: boolean; loading?: boolean; variant?: 'primary' | 'standard' };
  destructive?: { onPress: () => void; label: string; disabled?: boolean; loading?: boolean };
};

type FilterFooter = {
  layout: 'filter';
  primary: { label: string; onPress: () => void; disabled?: boolean; loading?: boolean };
  secondary?: { label: string; onPress: () => void; disabled?: boolean };
};

type DetailFooter = {
  layout: 'detail';
  actions: Array<{ label: string; onPress: () => void; variant?: 'primary' | 'secondary' }>;
};

type SingleFooter = {
  layout: 'single';
  action: { label: string; onPress: () => void; variant?: 'primary' | 'secondary' | 'danger'; disabled?: boolean; loading?: boolean };
};

export type SheetFooterActionsProps = EditFooter | FilterFooter | DetailFooter | SingleFooter;

const FOOTER_BUTTON_BASE: ViewStyle = {
  flex: 1,
  minWidth: 140,
};

export function SheetFooterActions(props: SheetFooterActionsProps) {
  if (props.layout === 'edit') {
    const hasDestructive = !!props.destructive;
    return (
      <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
        {props.destructive ? (
          <View style={{ ...FOOTER_BUTTON_BASE, minWidth: 110 }}>
            <Button
              label={props.destructive.label}
              variant="danger"
              onPress={props.destructive.onPress}
              disabled={props.destructive.disabled}
              fullWidth
            />
          </View>
        ) : null}
        <View style={FOOTER_BUTTON_BASE}>
          <Button
            label={props.cancel.label ?? 'Cancelar'}
            variant="secondary"
            onPress={props.cancel.onPress}
            fullWidth
          />
        </View>
        {props.save ? (
          <View style={{ ...FOOTER_BUTTON_BASE, flexGrow: hasDestructive ? 1 : 1.5 }}>
            <Button
              label={props.save.label}
              variant={props.save.variant ?? 'primary'}
              onPress={props.save.onPress}
              disabled={props.save.disabled}
              fullWidth
            />
          </View>
        ) : null}
      </View>
    );
  }

  if (props.layout === 'filter') {
    return (
      <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
        {props.secondary ? (
          <View style={FOOTER_BUTTON_BASE}>
            <Button
              label={props.secondary.label}
              variant="secondary"
              onPress={props.secondary.onPress}
              disabled={props.secondary.disabled}
              fullWidth
            />
          </View>
        ) : null}
        <View style={{ ...FOOTER_BUTTON_BASE, flexGrow: 2 }}>
          <Button
            label={props.primary.label}
            variant="primary"
            onPress={props.primary.onPress}
            disabled={props.primary.disabled}
            fullWidth
          />
        </View>
      </View>
    );
  }

  if (props.layout === 'detail') {
    if (props.actions.length === 1) {
      return (
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={FOOTER_BUTTON_BASE}>
            <Button
              label={props.actions[0].label}
              variant={props.actions[0].variant ?? 'primary'}
              onPress={props.actions[0].onPress}
              fullWidth
            />
          </View>
        </View>
      );
    }
    return (
      <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
        {props.actions.map((action, index) => (
          <View
            key={`${action.label}-${index}`}
            style={{
              ...FOOTER_BUTTON_BASE,
              flexGrow: action.variant === 'primary' ? 1.5 : 1,
            }}
          >
            <Button
              label={action.label}
              variant={action.variant ?? 'secondary'}
              onPress={action.onPress}
              fullWidth
            />
          </View>
        ))}
      </View>
    );
  }

  // single
  return (
    <View style={{ flexDirection: 'row', gap: 10 }}>
      <View style={FOOTER_BUTTON_BASE}>
        <Button
          label={props.action.label}
          variant={props.action.variant ?? 'primary'}
          onPress={props.action.onPress}
          disabled={props.action.disabled}
          fullWidth
        />
      </View>
    </View>
  );
}
