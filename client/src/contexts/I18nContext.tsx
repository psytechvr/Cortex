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
      if (!token) {
        console.log('[I18n] No token, returning null');
        return null;
      }
      
      const res = await fetch('/api/admin/platform-settings', {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) {
        console.log('[I18n] Fetch failed, status:', res.status);
        return null;
      }
      const data = await res.json();
      console.log('[I18n] Fetched platform settings:', { 
        hasLanguage: !!data?.language, 
        language: data?.language,
        keys: data ? Object.keys(data) : []
      });
      return data;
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
      console.log('[I18n] Language change detected:', { 
        current: i18n.language, 
        new: newLanguage,
        willChange: i18n.language !== newLanguage 
      });
      if (i18n.language !== newLanguage) {
        i18n.changeLanguage(newLanguage).then(() => {
          console.log('[I18n] Language changed successfully to:', i18n.language);
        }).catch((err) => {
          console.error('[I18n] Failed to change language:', err);
        });
      }
    } else {
      // Default to English if no language is set
      console.log('[I18n] No language in platform settings, defaulting to English');
      if (i18n.language !== 'en') {
        i18n.changeLanguage('en').then(() => {
          console.log('[I18n] Language changed to English (default)');
        }).catch((err) => {
          console.error('[I18n] Failed to change language to en:', err);
        });
      }
    }
  }, [platformSettings?.language]);

  return <>{children}</>;
}

