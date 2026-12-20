export interface TireDetails {
  /** 轮胎静力/名义半径（mm） */
  radius: number;
  /** 轮胎名义断面宽度（mm） */
  width: number;
}

/** 解析轮胎规格（如 215/75R16LT）→ 轮径（mm）与胎宽（mm） */
export const parseTireDetails = (spec: string): TireDetails | null => {
  try {
    const match = spec.match(/(\d{3})\/(\d{2})[R|r](\d{2})/);
    if (match) {
      const width = parseInt(match[1], 10);
      const ratio = parseInt(match[2], 10);
      const rim = parseInt(match[3], 10);
      const diameter = rim * 25.4 + 2 * width * (ratio / 100);
      return {
        radius: Math.round(diameter / 2),
        width,
      };
    }
  } catch {
    /* ignore */
  }
  return null;
};

export const parseTireSpec = (spec: string): number | null => {
  return parseTireDetails(spec)?.radius ?? null;
};
