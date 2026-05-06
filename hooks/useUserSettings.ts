import { useUserSettings as useUserSettingsImpl } from '@/domains/settings/hooks/useUserSettings';

export function useUserSettings() {
	return useUserSettingsImpl();
}
