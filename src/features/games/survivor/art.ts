import dogUrl from '../../../assets/brand/dachshund-adventure-atlas.png';
import enemiesUrl from '../../../assets/brand/survivor-enemies.webp';
import terrainUrl from '../../../assets/brand/survivor-terrain.webp';
import propsUrl from '../../../assets/brand/survivor-props.webp';

export function loadSurvivorArt() {
  const image = (url: string) => {
    const img = new Image();
    img.src = url;
    return img;
  };
  const dog = image(dogUrl),
    enemies = image(enemiesUrl),
    terrain = image(terrainUrl),
    props = image(propsUrl);
  return {
    dog,
    enemies,
    terrain,
    props,
    ready: Promise.allSettled([dog, enemies, terrain, props].map((img) => img.decode())),
  };
}
export type SurvivorArt = ReturnType<typeof loadSurvivorArt>;
export function loaded(img: HTMLImageElement) {
  return img.complete && img.naturalWidth > 0;
}

export function drawCell(
  ctx: CanvasRenderingContext2D,
  sheet: HTMLImageElement,
  columns: number,
  index: number,
  x: number,
  y: number,
  size: number,
) {
  const side = sheet.naturalWidth / columns;
  ctx.drawImage(
    sheet,
    (index % columns) * side + 1,
    Math.floor(index / columns) * side + 1,
    side - 2,
    side - 2,
    x,
    y,
    size,
    size,
  );
}
