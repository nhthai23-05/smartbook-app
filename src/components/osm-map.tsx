"use client";

import { useState, type ReactNode } from "react";
import { Icon } from "./icons";

// A small map built from OpenStreetMap tile images. It does not embed openstreetmap.org in a frame:
// that site is unreachable on some networks (the frame then shows a "page blocked" icon), while the
// tile server answers. A tile that fails to load is simply hidden, so the label below the map stays
// readable instead of a broken-image icon.

const TILE = 256;
const COLUMNS = 5;
const ROWS = 3;

/** Tile coordinates (with the fraction inside the tile) of a point at a zoom level. */
function tilePosition(lat: number, lng: number, zoom: number) {
  const n = 2 ** zoom;
  const x = ((lng + 180) / 360) * n;
  const sin = Math.sin((lat * Math.PI) / 180);
  const y = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * n;
  return { x, y, n };
}

export function OsmMap({
  lat,
  lng,
  title,
  label,
  subLabel,
  className = "h-64",
  zoom = 15,
  overlay,
}: {
  lat: number;
  lng: number;
  title: string;
  label: string;
  subLabel?: string;
  className?: string;
  zoom?: number;
  overlay?: ReactNode;
}) {
  const [failed, setFailed] = useState<Record<string, boolean>>({});
  const [loadedCount, setLoadedCount] = useState(0);
  const { x, y, n } = tilePosition(lat, lng, zoom);
  const firstX = Math.floor(x) - Math.floor(COLUMNS / 2);
  const firstY = Math.floor(y) - Math.floor(ROWS / 2);
  // Pixel position of the point inside the tile grid; the grid is shifted so it sits at the centre.
  const pointX = (x - firstX) * TILE;
  const pointY = (y - firstY) * TILE;
  const largeUrl = `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=${zoom}/${lat}/${lng}`;
  const showMap = loadedCount > 0;

  const tiles: { key: string; src: string; left: number; top: number }[] = [];
  for (let row = 0; row < ROWS; row += 1) {
    for (let column = 0; column < COLUMNS; column += 1) {
      const tx = (((firstX + column) % n) + n) % n;
      const ty = firstY + row;
      if (ty < 0 || ty >= n) continue;
      tiles.push({
        key: `${zoom}/${tx}/${ty}`,
        src: `https://tile.openstreetmap.org/${zoom}/${tx}/${ty}.png`,
        left: column * TILE,
        top: row * TILE,
      });
    }
  }

  return (
    <div className={`relative overflow-hidden rounded-xl bg-sand ${className}`} role="img" aria-label={title}>
      <div className="map-grid absolute inset-0" aria-hidden="true" />
      <div
        className={`absolute inset-0 flex flex-col items-center justify-center gap-2 p-5 text-center ${
          showMap ? "pointer-events-none opacity-0" : ""
        }`}
      >
        <span className="grid h-12 w-12 place-items-center rounded-full bg-teal text-white shadow-lg">
          <Icon name="mapPin" size={22} />
        </span>
        <p className="text-sm font-bold text-ink">{label}</p>
        {subLabel ? <p className="max-w-xs text-xs text-muted">{subLabel}</p> : null}
        <p className="font-mono text-[11px] text-muted">
          {lat.toFixed(4)}, {lng.toFixed(4)}
        </p>
        <a
          href={largeUrl}
          target="_blank"
          rel="noreferrer"
          className="text-xs font-semibold text-teal-dark hover:underline"
        >
          Mở bản đồ OpenStreetMap
        </a>
      </div>

      <div className={`absolute inset-0 transition-opacity duration-300 ${showMap ? "opacity-100" : "opacity-0"}`}>
        <div
          aria-hidden="true"
          className="absolute"
          style={{
            width: COLUMNS * TILE,
            height: ROWS * TILE,
            left: `calc(50% - ${pointX}px)`,
            top: `calc(50% - ${pointY}px)`,
          }}
        >
          {tiles.map((tile) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={tile.key}
              src={tile.src}
              alt=""
              width={TILE}
              height={TILE}
              loading="lazy"
              decoding="async"
              referrerPolicy="strict-origin-when-cross-origin"
              draggable={false}
              onLoad={() => setLoadedCount((count) => count + 1)}
              onError={() => setFailed((current) => ({ ...current, [tile.key]: true }))}
              className={`absolute max-w-none select-none ${failed[tile.key] ? "invisible" : ""}`}
              style={{ left: tile.left, top: tile.top, width: TILE, height: TILE }}
            />
          ))}
        </div>
        <span aria-hidden="true" className="absolute left-1/2 top-1/2 z-10 grid h-10 w-10 -translate-x-1/2 -translate-y-full place-items-center rounded-full bg-teal text-white shadow-lg ring-2 ring-white">
          <Icon name="mapPin" size={20} />
        </span>
        <a
          href={largeUrl}
          target="_blank"
          rel="noreferrer"
          className="absolute bottom-2 left-2 z-10 rounded bg-white/95 px-2 py-1 text-[10px] font-semibold text-teal-dark hover:underline"
          tabIndex={showMap ? 0 : -1}
        >
          Mở bản đồ lớn
        </a>
      </div>

      {overlay && showMap ? <div className="pointer-events-none absolute left-3 top-3 z-10">{overlay}</div> : null}
      <span className="pointer-events-none absolute bottom-2 right-2 z-10 rounded bg-white/95 px-2 py-1 text-[10px] font-semibold">
        © OpenStreetMap contributors
      </span>
    </div>
  );
}
