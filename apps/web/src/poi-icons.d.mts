export function loadPoiIcons(
  pois: Record<string, { glyph: string }>,
  colors: Record<string, string>,
): Promise<{ id: string; image: HTMLImageElement; options: { pixelRatio: number } }[]>;
