"use client";

import { useRouter } from "next/navigation";

/** The payout cycle picker of the finance page: choosing a week opens it straight away. */
export function AdminCycleSelect({
  current,
  options,
}: {
  current: string;
  options: { value: string; label: string }[];
}) {
  const router = useRouter();
  return (
    <select
      id="cycle"
      name="cycle"
      value={current}
      onChange={(event) => router.push(`/admin/finance?cycle=${encodeURIComponent(event.target.value)}`)}
      className="input max-w-72"
      data-testid="cycle-select"
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}
