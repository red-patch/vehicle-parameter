/** 只接受单组、长宽高顺序的货厢内尺寸。多选装组合与非毫米单位留给用户核对。 */
export function parseCargoInnerDimensions(name: string, text: string) {
  if (!/^(?:货[厢箱]|厢体)内(?:部)?尺寸(?:[（(]?长[×*x]宽[×*x]高[）)]?)?(?:[（(]mm[）)])?$/i.test(name.replace(/\s/g, ''))) return;
  const match = /^(\d{3,5})\s*[*×x]\s*(\d{3,5})\s*[*×x]\s*(\d{3,5})\s*(?:mm)?$/i.exec(text.trim());
  if (!match) return;
  const [length, width, height] = match.slice(1).map(Number);
  if (Math.min(length, width, height) <= 500) return;
  return { length, width, height };
}
