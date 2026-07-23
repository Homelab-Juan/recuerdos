import { eq } from 'drizzle-orm';
import { useSignOut } from '@/lib/auth';
import { convexClient } from '@/lib/convex/client';
import { api } from '@/lib/convex/queries';
import { getDb } from '@/lib/db/driver';
import { syncMeta } from '@/lib/db/schema/sync';
import { useViewer } from '@/shared/hooks/useViewer';
import * as Clipboard from 'expo-clipboard';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';

const INGESTION_SECRET_KEY = 'ingestionSecret';

async function getCachedIngestionSecret(): Promise<string | null> {
  const db = await getDb();
  const row = await db
    .select()
    .from(syncMeta)
    .where(eq(syncMeta.key, INGESTION_SECRET_KEY))
    .get();
  return row?.value ?? null;
}

async function setCachedIngestionSecret(secret: string): Promise<void> {
  const db = await getDb();
  const existing = await db
    .select()
    .from(syncMeta)
    .where(eq(syncMeta.key, INGESTION_SECRET_KEY))
    .get();

  if (existing) {
    await db
      .update(syncMeta)
      .set({ value: secret })
      .where(eq(syncMeta.key, INGESTION_SECRET_KEY));
  } else {
    await db.insert(syncMeta).values({ key: INGESTION_SECRET_KEY, value: secret });
  }
}

export function useUserSettings() {
  const user = useViewer();
  const router = useRouter();
  const { signOut } = useSignOut();

  const [ingestionSecret, setIngestionSecret] = useState<string | null | undefined>(undefined);
  const [isGeneratingSecret, setIsGeneratingSecret] = useState(false);
  const [isRegeneratingSecret, setIsRegeneratingSecret] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);

  const [copySecretMessage, setCopySecretMessage] = useState<string | null>(null);
  const [regenerateMessage, setRegenerateMessage] = useState<string | null>(null);

  // Reset the cached secret whenever the signed-in user changes so that a new
  // user never sees the previous user's secret.
  useEffect(() => {
    setIngestionSecret(undefined);
  }, [user?._id]);

  useEffect(() => {
    let isMounted = true;

    async function loadOrEnsureSecret() {
      if (!user) return;
      if (ingestionSecret !== undefined) return;

      setIsGeneratingSecret(true);
      try {
        const cached = await getCachedIngestionSecret();
        if (cached !== null) {
          if (isMounted) setIngestionSecret(cached);
          return;
        }

        const { secret } = await convexClient.mutation(
          api.users.ensureExternalIngestionSecret,
          {},
        );
        await setCachedIngestionSecret(secret);
        if (isMounted) setIngestionSecret(secret);
      } catch (error) {
        // eslint-disable-next-line no-console
        console.error('Failed to load/ensure ingestion secret:', error);
        if (isMounted) setIngestionSecret(null);
      } finally {
        if (isMounted) setIsGeneratingSecret(false);
      }
    }

    void loadOrEnsureSecret();
    return () => {
      isMounted = false;
    };
  }, [user, ingestionSecret]);

  const copySecret = useCallback(async () => {
    if (!ingestionSecret) return;
    await Clipboard.setStringAsync(ingestionSecret);
    setCopySecretMessage('secret_copied');
    setTimeout(() => setCopySecretMessage(null), 3000);
  }, [ingestionSecret]);

  const regenerateSecret = useCallback(async () => {
    setIsRegeneratingSecret(true);
    try {
      const { secret } = await convexClient.mutation(
        api.users.regenerateExternalIngestionSecret,
        {},
      );
      await setCachedIngestionSecret(secret);
      setIngestionSecret(secret);
      setRegenerateMessage('secret_regenerated');
      setTimeout(() => setRegenerateMessage(null), 3000);
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error('Failed to regenerate ingestion secret:', error);
    } finally {
      setIsRegeneratingSecret(false);
    }
  }, []);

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
  };
}
