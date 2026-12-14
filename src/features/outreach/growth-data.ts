import { queryOptions } from '@tanstack/react-query';
import { getSettings } from '@/lib/growth.functions';
export const settingsOptions = () => queryOptions({ queryKey: ['workspace', 'settings'], queryFn: () => getSettings(), staleTime: 15000 });
