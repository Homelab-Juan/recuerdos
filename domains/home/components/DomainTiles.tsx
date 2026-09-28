/**
 * Per-domain quick entries.
 *
 * Each tile is a whole-card target (≥44px) that shows the live state of its
 * domain, so the user never has to navigate to find out where they stand —
 * and one tap takes them straight there.
 *
 * Two renditions, because one does not fit both: three vertical cards side by
 * side on a desktop measure, and three full-width rows on a phone, where a
 * 3-across tile leaves ~100px for the value and clips it. The row rendition
 * reuses the briefing row's shape so the screen reads as one system.
 *
 * `accessibilityLabel` carries the domain name *and* the value, which is what
 * keeps a tile distinct from the bottom tab of the same name (audit U5).
 */
import { Card } from '@/shared/ui/components/Card';
import { Body, Caption, Micro } from '@/shared/ui/components/Typography';
import { useTheme } from '@/shared/ui/theme';
import { useRouter } from 'expo-router';
import { ChevronRight, Footprints, Heart, Wallet } from 'lucide-react-native';
import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { t } from '@/i18n';

import type { HomeDomainTile, HomeDomainTileId } from '../hooks/useHomeData';

const TILE_ICONS: Record<HomeDomainTileId, typeof Wallet> = {
  finance: Wallet,
  workouts: Footprints,
  health: Heart,
};

const TEST_IDS: Record<HomeDomainTileId, string> = {
  finance: 'home-tile-finance',
  workouts: 'home-tile-workouts',
  health: 'home-tile-health',
};

type DomainTilesProps = {
  tiles: readonly HomeDomainTile[];
  /** Three cards side by side (desktop measure) instead of three rows. */
  threeUp: boolean;
};

export function DomainTiles({ tiles, threeUp }: DomainTilesProps) {
  return (
    <View style={styles.section} testID="home-domains">
      <Micro color="subtext" accessibilityRole="header" style={styles.sectionLabel}>
        {t('home.domains.title')}
      </Micro>
      <View style={[threeUp ? styles.grid : styles.stack]}>
        {tiles.map((tile) =>
          threeUp ? (
            <DomainTileCard key={tile.id} tile={tile} />
          ) : (
            <DomainTileRow key={tile.id} tile={tile} />
          ),
        )}
      </View>
    </View>
  );
}

function useTileLabel(tile: HomeDomainTile) {
  const title = t(tile.titleKey);
  const caption = t(tile.captionKey);
  return {
    title,
    caption,
    accessibilityLabel: `${t('home.domains.tile_label', { title, value: tile.value })}. ${caption}`,
  };
}

function DomainTileCard({ tile }: { tile: HomeDomainTile }) {
  const router = useRouter();
  const { colors, tokens } = useTheme();
  const Icon = TILE_ICONS[tile.id];
  const { title, caption, accessibilityLabel } = useTileLabel(tile);

  return (
    <Card density="compact" style={[styles.card, { borderColor: colors.border }]}>
      <Pressable
        onPress={() => router.push(tile.href as never)}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        testID={TEST_IDS[tile.id]}
        style={({ pressed }) => [
          styles.cardPressable,
          { borderRadius: tokens.radius.md, opacity: pressed ? tokens.opacity.pressed : 1 },
        ]}
      >
        <View style={[styles.iconWrap, { backgroundColor: colors.primarySoft }]}>
          <Icon size={18} color={colors.primary} />
        </View>
        {/* Value first: on a wide card the number is the content and the
            domain name is the caption. */}
        <Body numberOfLines={2} style={styles.cardValue}>
          {tile.value}
        </Body>
        <Micro color="subtext" numberOfLines={1}>
          {`${title} · ${caption}`}
        </Micro>
      </Pressable>
    </Card>
  );
}

function DomainTileRow({ tile }: { tile: HomeDomainTile }) {
  const router = useRouter();
  const { colors, tokens } = useTheme();
  const Icon = TILE_ICONS[tile.id];
  const { title, caption, accessibilityLabel } = useTileLabel(tile);

  return (
    <Card density="compact" style={[styles.rowCard, { borderColor: colors.border }]}>
      <Pressable
        onPress={() => router.push(tile.href as never)}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        testID={TEST_IDS[tile.id]}
        style={({ pressed }) => [
          styles.rowPressable,
          { borderRadius: tokens.radius.md, opacity: pressed ? tokens.opacity.pressed : 1 },
        ]}
      >
        <View style={[styles.iconWrap, { backgroundColor: colors.primarySoft }]}>
          <Icon size={18} color={colors.primary} />
        </View>
        <View style={styles.rowLabels}>
          <Body numberOfLines={1}>{title}</Body>
          <Caption color="subtext" numberOfLines={1}>
            {caption}
          </Caption>
        </View>
        <Body numberOfLines={1} style={styles.rowValue}>
          {tile.value}
        </Body>
        <ChevronRight size={16} color={colors.subtext} />
      </Pressable>
    </Card>
  );
}

const styles = StyleSheet.create({
  section: { gap: 8 },
  sectionLabel: { paddingHorizontal: 4 },
  grid: { flexDirection: 'row', gap: 10 },
  stack: { gap: 8 },
  card: { flexGrow: 1, flexBasis: 0, minWidth: 0, borderWidth: 1 },
  cardPressable: { gap: 6, minHeight: 56, paddingVertical: 4 },
  cardValue: { fontWeight: '700' },
  rowCard: { borderWidth: 1 },
  rowPressable: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 56, paddingVertical: 4 },
  rowLabels: { flex: 1, gap: 1 },
  rowValue: { maxWidth: '45%', fontWeight: '700' },
  iconWrap: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
});
