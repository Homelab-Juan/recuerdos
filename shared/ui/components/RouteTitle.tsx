import { usePathname } from 'expo-router';
import Head from 'expo-router/head';
import { t } from '@/i18n';
import { resolveRouteTitleKey } from './routeTitles';

export function RouteTitle() {
  const pathname = usePathname();
  const titleKey = resolveRouteTitleKey(pathname);
  const appName = t('app.name');

  return (
    <Head>
      <title>{titleKey === 'app.name' ? appName : `${t(titleKey)} · ${appName}`}</title>
    </Head>
  );
}
