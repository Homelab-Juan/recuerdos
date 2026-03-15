// No-op on Android and web. Metro/Expo resolves useHealthKitSync.ios.ts on iOS.
export function useHealthKitSync() {
	return {
		canConnectHealth: false,
		connectingHealth: false,
		healthConnectionStatus: undefined,
		lastHealthSyncAt: undefined,
		requestHealthConnect: async () => {},
	};
}
