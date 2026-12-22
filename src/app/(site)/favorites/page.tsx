"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { HotelCard } from "@/components/hotel-card";
import { useStorageValue } from "@/lib/local-store";
import { defaultSearchQuery } from "@/lib/search";
import type { Hotel } from "@/lib/types";

const KEY = "smartbook.favorites";

function parseIds(raw: string | null) {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

export default function FavoritesPage() {
  const raw = useStorageValue(KEY);
  const ids = parseIds(raw);
  const [result, setResult] = useState<{ key: string; hotels: Hotel[]; failed?: boolean } | null>(null);
  const loading = ids.length > 0 && result?.key !== raw;
  const query = defaultSearchQuery();

  useEffect(() => {
    if (ids.length === 0) return;
    let active = true;
    async function loadSaved() {
      const hotels: Hotel[] = [];
      for (let i = 0; active && i < ids.length; i += 50) {
        const batch = encodeURIComponent(ids.slice(i, i + 50).join(","));
        const response = await fetch(`/api/hotels?ids=${batch}`, { cache: "no-store" });
        if (!response.ok) throw new Error("hotels_unavailable");
        const data: { hotels: Hotel[] } = await response.json();
        hotels.push(...data.hotels);
      }
      if (active) setResult({ key: raw ?? "", hotels });
    }
    loadSaved().catch(() => {
      if (active) setResult({ key: raw ?? "", hotels: [], failed: true });
    });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [raw]);

  const hotels = result?.key === raw ? result.hotels : [];
  const failed = result?.key === raw && result.failed;

  return (
    <div className="container-page py-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-teal-dark">Bộ sưu tập</p>
          <h1 className="mt-1 font-display text-3xl font-extrabold">Chỗ nghỉ đã lưu</h1>
          <p className="mt-1 text-sm text-muted">
            {loading ? "Đang tải danh sách…" : failed ? "Không tải được danh sách."
              : ids.length > 0 ? `${hotels.length} chỗ nghỉ trong danh sách của bạn.` : "Bạn chưa lưu chỗ nghỉ nào."}
          </p>
        </div>
        <Link href="/search" className="btn btn-primary btn-sm">Tìm chỗ nghỉ</Link>
      </div>

      {ids.length === 0 ? (
        <div className="card mt-6 p-10 text-center">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-sand text-coral-dark">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1.1 1L12 21l7.7-7.6 1.1-1a5.5 5.5 0 0 0 0-7.8Z" />
            </svg>
          </span>
          <h2 className="mt-3 font-display text-xl font-extrabold">Chưa có chỗ nghỉ nào được lưu</h2>
          <p className="mt-2 text-sm text-muted">
            Nhấn biểu tượng trái tim trên thẻ chỗ nghỉ để lưu lại cho lần sau.
          </p>
        </div>
      ) : loading ? (
        <div className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-3" aria-label="Đang tải chỗ nghỉ đã lưu">
          {Array.from({ length: 3 }).map((_, index) => (
            <div key={index} className="card overflow-hidden">
              <div className="skeleton aspect-[4/3]" />
              <div className="space-y-2 p-4">
                <div className="skeleton h-4 w-2/3 rounded" />
                <div className="skeleton h-3 w-1/2 rounded" />
                <div className="skeleton h-9 w-full rounded-full" />
              </div>
            </div>
          ))}
        </div>
      ) : hotels.length === 0 ? (
        <div className="card mt-6 p-10 text-center">
          <p className="text-sm text-muted">{failed ? "Vui lòng tải lại trang để thử lại." : "Các chỗ nghỉ đã lưu không còn hiển thị."}</p>
        </div>
      ) : (
        <div className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {hotels.map((hotel, index) => (
            <HotelCard key={hotel.id} hotel={hotel} query={query} priority={index < 3} />
          ))}
        </div>
      )}
    </div>
  );
}
