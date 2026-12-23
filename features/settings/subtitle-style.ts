export const subtitleStyleKey = 'secondarySubtitleStyle';

export const subtitleStyleControls = {
  fontScale: { min: 60, max: 160, step: 5, initial: 100 },
  verticalPosition: { min: 4, max: 88, step: 1, initial: 12 },
  backgroundTransparency: { min: 0, max: 100, step: 1, initial: 27 },
};

export interface SubtitleStyle {
  fontScale: number;
  verticalPosition: number;
  backgroundTransparency: number;
}

export function readSubtitleStyle(value: unknown): SubtitleStyle {
  const stored = value as Partial<SubtitleStyle> | null | undefined;
  const read = (key: keyof SubtitleStyle) => {
    const { min, max, initial } = subtitleStyleControls[key];
    const setting = stored?.[key];
    return typeof setting === 'number' && Number.isFinite(setting)
      ? Math.max(min, Math.min(max, setting))
      : initial;
  };
  return {
    fontScale: read('fontScale'),
    verticalPosition: read('verticalPosition'),
    backgroundTransparency: read('backgroundTransparency'),
  };
}
