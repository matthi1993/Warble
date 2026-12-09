import "@warble/ui";
import "@app/views/grid/pf-photo-grid";
import type { PfPhotoGrid } from "@app/views/grid/pf-photo-grid";

const count = Number(new URLSearchParams(location.search).get("n") ?? 20000);
const photos = Array.from({ length: count }, (_, i) => {
  const year = 2015 + Math.floor((i * 10) / count);
  const month = 1 + (Math.floor(i / 200) % 12);
  const day = 1 + (i % 28);
  const pad = (n: number) => String(n).padStart(2, "0");
  return { path: `r/p${i}.jpg`, filename: `p${i}.jpg`, filterInfo: { dateTaken: `${year}-${pad(month)}-${pad(day)}` } };
});
const grid = document.createElement("pf-photo-grid") as PfPhotoGrid;
grid.photos = photos as never;
grid.folderName = "Harness";
document.getElementById("host")!.append(grid);
(window as unknown as { grid: PfPhotoGrid }).grid = grid;
