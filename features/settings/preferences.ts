const preferenceKey = 'secondarySubtitlePreference';

export interface SubtitleChoice {
  id: string;
  label: string;
  language?: string;
}

export async function readSubtitlePreference(): Promise<SubtitleChoice | undefined> {
  const stored = await browser.storage.local.get(preferenceKey);
  const choice: unknown = stored[preferenceKey];
  if (!choice || typeof choice !== 'object'
    || !('id' in choice) || typeof choice.id !== 'string'
    || !('label' in choice) || typeof choice.label !== 'string') return;

  return {
    id: choice.id,
    label: choice.label,
    language: 'language' in choice && typeof choice.language === 'string' ? choice.language : undefined,
  };
}

export function saveSubtitlePreference(choice: SubtitleChoice) {
  return browser.storage.local.set({ [preferenceKey]: choice });
}
