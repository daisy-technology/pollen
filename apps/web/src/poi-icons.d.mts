export const ICON_KINDS: string[];
export function loadPoiIcons(
  colors: Record<string, string>,
): Promise<{ id: string; image: HTMLImageElement; options: { pixelRatio: number } }[]>;
