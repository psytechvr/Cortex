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
      if (i18n.language !== newLanguage) {
        console.log('[I18n] Language change detected:', { 
          current: i18n.language, 
          new: newLanguage,
          willChange: true 
        });
        i18n.changeLanguage(newLanguage).then(() => {
          // Save to localStorage as backup
          try {
            localStorage.setItem('i18n_language', newLanguage);
          } catch (e) {
            // Ignore localStorage errors
          }
          console.log('[I18n] Language changed successfully to:', i18n.language);
        }).catch((err) => {
          console.error('[I18n] Failed to change language:', err);
        });
      } else {
        // Even if language hasn't changed, ensure it's saved to localStorage
        try {
          localStorage.setItem('i18n_language', newLanguage);
        } catch (e) {
          // Ignore localStorage errors
        }
      }
    } else {
      // Default to English if no language is set, but try to restore from localStorage first
      const savedLanguage = (() => {
        try {
          const lang = localStorage.getItem('i18n_language');
          if (lang && ['en', 'es', 'fr', 'de', 'pt', 'zh-CN', 'ja'].includes(lang)) {
            return lang;
          }
        } catch (e) {
          // Ignore localStorage errors
        }
        return 'en';
      })();
      
      if (i18n.language !== savedLanguage) {
        console.log('[I18n] No language in platform settings, using saved language:', savedLanguage);
        i18n.changeLanguage(savedLanguage).then(() => {
          console.log('[I18n] Language changed to saved language:', savedLanguage);
        }).catch((err) => {
          console.error('[I18n] Failed to change language:', err);
        });
      }
    }
  }, [platformSettings?.language]);

  return <>{children}</>;
}

