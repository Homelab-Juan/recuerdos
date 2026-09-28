/**
 * Dev-only route for the realistic data generator (`/dev-seed`).
 *
 * Mirrors the `?seed=dev-account` / `?seed=phase-c` switches in `app/_layout.tsx`
 * but with a visible report instead of a console line, and with the scoped
 * destructive `clear` behind an explicit second tap.
 *
 * PRODUCTION EXCLUSION — same two-guard convention as
 * `lib/auth/devTestLogin.ts`:
 *   1. This module refuses to do anything unless `__DEV__` is true.
 *   2. The generator is only ever reached through a dynamic `import()`
 *      inside that `__DEV__` branch, the same shape `app/_layout.tsx` uses for
 *      the other seed scripts, so nothing evaluates it in production.
 * `metro.config.js` maps `@/lib/auth/devTestLogin` to a prod stub; there is no
 * equivalent mapping for the seed scripts, so the same applies to
 * `@/scripts/seed-dev-account-data` and `@/scripts/generate-realistic-data`
 * today — build-time exclusion of those modules is a follow-up, and the
 * `__DEV__` guard is what actually holds the line here.
 *
 * Dev tooling only: the strings below are intentionally not in `i18n/` — they
 * never reach a user-facing screen.
 */
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useCurrentUserId } from '@/lib/auth';
import { useTheme } from '@/shared/ui/theme';

type GeneratorModule = typeof import('@/scripts/generate-realistic-data');

type Report = {
  title: string;
  lines: string[];
  ok: boolean;
};

const PRODUCTION_NOTICE =
  'This route is dev-only. It refuses to run in a production build.';

export default function DevSeedRoute() {
  const { colors } = useTheme();
  const userId = useCurrentUserId();
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  // The armed confirmation is bound to the user it was armed for, so a
  // session switch can never turn a single tap into a delete.
  const [armedFor, setArmedFor] = useState<string | null>(null);
  const confirmClear = armedFor !== null && armedFor === userId;

  // Only reachable in a dev bundle; keeps the generator out of production.
  const loadGenerator = useCallback(async (): Promise<GeneratorModule | null> => {
    if (!__DEV__) return null;
    return (await import('@/scripts/generate-realistic-data')) as GeneratorModule;
  }, []);

  const run = useCallback(
    async (mode: 'generate' | 'clear') => {
      if (busy) return
      setBusy(true)
      setReport(null)
      try {
        if (!__DEV__) {
          setReport({ title: 'error', lines: [PRODUCTION_NOTICE], ok: false })
          return
        }
        if (!userId) {
          setReport({ title: 'error', lines: ['No authenticated user yet.'], ok: false })
          return
        }
        const generator = await loadGenerator()
        if (!generator) {
          setReport({ title: 'error', lines: [PRODUCTION_NOTICE], ok: false })
          return
        }

        if (mode === 'clear') {
          const result = await generator.clearRealisticData(userId, { confirm: true })
          const removed = Object.entries(result.removed)
            .filter(([, count]) => (count ?? 0) > 0)
            .map(([table, count]) => `${table}: ${count}`)
          setReport({
            title: 'clear',
            lines: [
              removed.length > 0 ? removed.join(' · ') : 'nothing to clear',
              ...(result.skipped.length > 0
                ? [`skipped ${result.skipped.length}: ${result.skipped.join(' | ')}`]
                : []),
              `took ${result.elapsedMs} ms`,
            ],
            ok: true,
          })
          return
        }

        const result = await generator.generateRealisticData(userId)
        setReport({
          title: 'generate',
          lines: [
            `window ${result.from} → ${result.to} (${result.windowDays} days)`,
            `breach month ${result.breachMonthKey}`,
            ...Object.entries(result.created)
              .filter(([, count]) => count > 0)
              .map(([table, count]) => `${table}: ${count}`),
            `reused: ${result.reused}`,
            `took ${result.elapsedMs} ms`,
            ...result.checks,
          ],
          ok: true,
        })
      } catch (error) {
        setReport({
          title: 'error',
          lines: [error instanceof Error ? error.message : String(error)],
          ok: false,
        })
      } finally {
        setBusy(false)
        setArmedFor(null)
      }
    },
    [busy, loadGenerator, userId],
  )

  if (!__DEV__) {
    return (
      <View style={[styles.screen, { backgroundColor: colors.background }]}>
        <Text style={[styles.title, { color: colors.text }]}>Dev seed</Text>
        <Text style={[styles.body, { color: colors.subtext }]}>{PRODUCTION_NOTICE}</Text>
      </View>
    )
  }

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: colors.background }]}
      contentContainerStyle={styles.content}
    >
      <Text style={[styles.title, { color: colors.text }]}>Dev seed</Text>
      <Text style={[styles.body, { color: colors.subtext }]}>
        Fills the trailing ~120 days with deterministic, realistic local data so
        the AI views have something real to show. Writes go through the
        repositories, so the derived finance tables stay consistent. Local
        SQLite only — nothing is pushed to Convex.
      </Text>
      <Text style={[styles.meta, { color: colors.subtext }]}>
        {userId ? `user: ${userId}` : 'waiting for an authenticated session…'}
      </Text>
      <Pressable
        accessibilityRole="button"
        disabled={busy || !userId}
        onPress={() => void run('generate')}
        style={[
          styles.button,
          { backgroundColor: colors.primary },
          (busy || !userId) && styles.buttonDisabled,
        ]}
      >
        <Text style={[styles.buttonText, { color: colors.onPrimary }]}>
          {busy ? 'Running…' : 'Generate realistic data'}
        </Text>
      </Pressable>

      <Pressable
        accessibilityRole="button"
        disabled={busy || !userId}
        onPress={() => {
          if (!confirmClear) {
            setArmedFor(userId)
            return
          }
          void run('clear')
        }}
        style={[
          styles.button,
          { backgroundColor: colors.dangerSoft },
          (busy || !userId) && styles.buttonDisabled,
        ]}
      >
        <Text style={[styles.buttonText, { color: colors.danger }]}>
          {confirmClear ? 'Tap again to delete the generated rows' : 'Clear generated data'}
        </Text>
      </Pressable>
      <Text style={[styles.meta, { color: colors.subtext }]}>
        Clear deletes only rows carrying the “RealData · ” namespace, the
        realistic- workout ids and the realistic-seed health sources. It is
        destructive, so it needs the second tap.
      </Text>

      {busy ? <ActivityIndicator color={colors.primary} /> : null}

      {report ? (
        <View style={[styles.report, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Text
            style={[
              styles.reportTitle,
              { color: report.ok ? colors.success : colors.danger },
            ]}
          >
            {report.title}
            {report.ok ? '' : ' failed'}
          </Text>
          {report.lines.map((line, index) => (
            <Text key={`${index}-${line}`} style={[styles.reportLine, { color: colors.text }]}>
              {line}
            </Text>
          ))}
        </View>
      ) : null}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: 20, gap: 12, paddingBottom: 48 },
  title: { fontSize: 24, fontWeight: '700' },
  body: { fontSize: 14, lineHeight: 20 },
  meta: { fontSize: 12, lineHeight: 17 },
  button: { borderRadius: 12, paddingVertical: 14, alignItems: 'center' },
  buttonDisabled: { opacity: 0.5 },
  buttonText: { fontSize: 15, fontWeight: '600' },
  report: { borderWidth: 1, borderRadius: 12, padding: 12, gap: 3 },
  reportTitle: { fontSize: 14, fontWeight: '700' },
  reportLine: { fontSize: 12, lineHeight: 17 },
})
