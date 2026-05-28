import { t } from '@/i18n';
import { Caption, TitleL, TitleM } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { OvalFrame } from '@/ui/victorian';
import { Image, View } from 'react-native';

interface ProfileCardProps {
  name?: string | null;
  email?: string | null;
  image?: string | null;
  initials: string;
}

export function ProfileCard({ name, email, image, initials }: ProfileCardProps) {
  const { colors } = useTheme();

  return (
    <View style={{ alignItems: 'center', gap: 16 }}>
      <OvalFrame size={92}>
        {image ? (
          <Image
            source={{ uri: image }}
            style={{ width: 76, height: 102, borderRadius: 44 }}
            resizeMode="cover"
          />
        ) : (
          <TitleM color="primary">{initials}</TitleM>
        )}
      </OvalFrame>

      <View style={{ alignItems: 'center', gap: 4 }}>
        <TitleL align="center">{t('user.greeting')} {name ?? ''}</TitleL>
        {email ? <Caption color="subtext" align="center">{email}</Caption> : null}
      </View>
    </View>
  );
}
