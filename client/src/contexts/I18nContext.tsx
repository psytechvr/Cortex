import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import i18n from '../lib/i18n';
import type { PlatformSettings } from '@shared/schema';

export function I18nProvider({ children }: { children: React.ReactNode }) {
  // Fetch platform settings to get the language
  const { data: platformSettings } = useQuery<PlatformSettings>({
    queryKey: ['platform-settings'],
    queryFn: async () => {
      const token = localStorage.getItem('token');
      if (!token) return null;
      
      const res = await fetch('/api/admin/platform-settings', {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) return null;
      return res.json();
    },
    staleTime: 0, // Allow immediate refetches after invalidation
    gcTime: 10 * 60 * 1000, // Keep in cache for 10 minutes
    refetchOnMount: true, // Ensure fresh data when component mounts
    retry: false, // Don't retry if not authenticated
  });

  // Update i18n language when platform settings change
  useEffect(() => {
    if (platformSettings?.language) {
      const newLanguage = platformSettings.language;
      if (i18n.language !== newLanguage) {
        i18n.changeLanguage(newLanguage).catch((err) => {
          console.error('[I18n] Failed to change language:', err);
        });
      }
    } else {
      // Default to English if no language is set
      if (i18n.language !== 'en') {
        i18n.changeLanguage('en').catch((err) => {
          console.error('[I18n] Failed to change language to en:', err);
        });
      }
    }
  }, [platformSettings?.language]);

  return <>{children}</>;
}

