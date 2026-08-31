import { DoorOpen, Footprints, Heart, House, Wallet } from 'lucide-react-native';

export type GlobalTabItem = {
  href: string;
  labelKey: string;
  icon: typeof House;
};

export const GLOBAL_TAB_ITEMS: readonly GlobalTabItem[] = [
  { href: '/', labelKey: 'tabs.nav_home', icon: House },
  { href: '/finance', labelKey: 'tabs.finance', icon: Wallet },
  { href: '/workouts', labelKey: 'tabs.workouts', icon: Footprints },
  { href: '/health', labelKey: 'tabs.health', icon: Heart },
  { href: '/hogar', labelKey: 'tabs.hogar', icon: DoorOpen },
];
