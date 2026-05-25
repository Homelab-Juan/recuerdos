import { useCachedQuery } from '@/hooks/useCachedQuery';
import { useViewer } from '@/hooks/useViewer';
import { useAuthClient } from '@/lib/auth/authClient';
import { useConvexMutation } from '@/lib/convex/mutations';
import { api } from '@/lib/convex/queries';
import * as Clipboard from 'expo-clipboard';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert } from 'react-native';

export function useUserSettings() {
  const user = useViewer();
  const router = useRouter();
  const { signOut } = useAuthClient();
  const ingestionSecret = useCachedQuery(api.users.getExternalIngestionSecret, {});
  const ensureIngestionSecretMutation = useConvexMutation(api.users.ensureExternalIngestionSecret);
  const regenerateIngestionSecretMutation = useConvexMutation(api.users.regenerateExternalIngestionSecret);

  const [isGeneratingSecret, setIsGeneratingSecret] = useState(false);
  const [isRegeneratingSecret, setIsRegeneratingSecret] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);

  const [copySecretMessage, setCopySecretMessage] = useState<string | null>(null);
  const [regenerateMessage, setRegenerateMessage] = useState<string | null>(null);

  useEffect(() => {
    if (ingestionSecret !== null && ingestionSecret !== undefined) return;
    if (isGeneratingSecret) return;
    setIsGeneratingSecret(true);
    void ensureIngestionSecretMutation({}).finally(() => setIsGeneratingSecret(false));
  }, [ensureIngestionSecretMutation, ingestionSecret, isGeneratingSecret]);

  const copySecret = useCallback(async () => {
    if (!ingestionSecret) return;
    await Clipboard.setStringAsync(ingestionSecret);
    setCopySecretMessage('secret_copied');
    setTimeout(() => setCopySecretMessage(null), 3000);
  }, [ingestionSecret]);

  const regenerateSecret = useCallback(async () => {
    setIsRegeneratingSecret(true);
    try {
      await regenerateIngestionSecretMutation({});
      setRegenerateMessage('secret_regenerated');
      setTimeout(() => setRegenerateMessage(null), 3000);
    } finally {
      setIsRegeneratingSecret(false);
    }
  }, [regenerateIngestionSecretMutation]);

  const handleSignOut = useCallback(async () => {
    setIsSigningOut(true);
    try {
      await signOut();
      router.replace('/auth/signin');
    } finally {
      setIsSigningOut(false);
    }
  }, [signOut, router]);

  const getInitials = useCallback((name?: string | null, email?: string | null): string => {
    const source = (name?.trim() || email?.trim() || '').toUpperCase();
    if (!source) return 'U';
    const words = source.split(/\s+/).filter(Boolean);
    if (words.length >= 2) return `${words[0][0]}${words[1][0]}`;
    return source.slice(0, 2);
  }, []);

  const runMigration = useCallback(async (label: string, description: string, mutation: () => Promise<Record<string, unknown>>) => {
    Alert.alert(label, description, [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Ejecutar',
        onPress: async () => {
          try {
            const result = await mutation();
            const lines = Object.entries(result)
              .filter(([k]) => k !== 'dryRun')
              .map(([k, v]) => `${k}: ${v}`);
            Alert.alert('Resultado', lines.join('\n'));
          } catch (err) {
            Alert.alert('Error', err instanceof Error ? err.message : 'No se pudo ejecutar la migración');
          }
        },
      },
    ]);
  }, []);

  const migrateIngestionSecrets = useConvexMutation((api as any)['migrations'].migrateIngestionSecrets);
  const migrateIngestionLogs = useConvexMutation((api as any)['migrations'].migrateIngestionLogs);
  const migrateUserTrackers = useConvexMutation((api as any)['migrations'].migrateUserTrackers);

  const isLoadingSecret = ingestionSecret === undefined;
  const isSecretReady = ingestionSecret !== null && ingestionSecret !== undefined;

  return {
    user,
    initials: getInitials(user?.name, user?.email),
    isLoading: !user,
    isGeneratingSecret,
    isRegeneratingSecret,
    isSigningOut,
    copySecret,
    regenerateSecret,
    handleSignOut,
    ingestionSecret,
    isLoadingSecret,
    isSecretReady,
    copySecretMessage,
    regenerateMessage,
    runMigration,
    migrateIngestionSecrets,
    migrateIngestionLogs,
    migrateUserTrackers,
  };
}
