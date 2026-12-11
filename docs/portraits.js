// Positions on the 1956 × 1472 source photo, ordered by panel and then horizontally.
const groups = [
  [[246,742],[294,708],[311,779],[358,740],[396,828],[425,725],[484,793],[505,714],[549,777]],
  [[638,720],[660,790],[694,716],[747,765],[775,837],[791,714],[842,748],[875,785],[906,721]],
  [[1008,760],[1045,810],[1066,719],[1101,773],[1157,780],[1166,725],[1243,731],[1272,800],[1300,750]],
  [[1390,785],[1420,723],[1472,786],[1486,721],[1543,756],[1575,797],[1591,720],[1661,721],[1674,786]]
];

export const portraits = groups.flatMap((group, panel) => group.map(([x,y], index) => ({
  id: panel * 9 + index + 1, x, y, label: `Panel ${panel + 1} · Portrait ${index + 1}`
})));
portraits.push({id:37, x:263, y:1001, label:'The dog'});

const columns = 245;
const upperRows = 69;

export function upperPortraitAt(x, y) {
  const column = Math.round(x / 8);
  const row = Math.round(y / 8);
  if (column < 0 || column >= columns || row < 0 || row >= upperRows) return null;
  return getPortrait(38 + row * columns + column);
}

export function getPortrait(id) {
  if (id <= 37) return portraits.find(item => item.id === id);
  const position = id - 38;
  if (!Number.isInteger(position) || position < 0 || position >= columns * upperRows) return null;
  return {id, x:position % columns * 8, y:Math.floor(position / columns) * 8, label:'Upper panel'};
}
