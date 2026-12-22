import { AdminFinanceActions } from "@/components/admin-finance-actions";
import { AdminCycleSelect } from "@/components/admin-cycle-select";
import { cycleLabel, endedCycles } from "@/lib/finance/policy";
import { loadFinance, recentBatches } from "@/lib/finance/queries";
import { formatDateTime, vnd } from "@/lib/format";

export const metadata = { title: "Đối soát & chi trả" };
export const dynamic = "force-dynamic";

const RESULT: Record<string, string> = {
  MATCHED: "Khớp",
  AMOUNT_MISMATCH: "Lệch số tiền",
  STATUS_MISMATCH: "Lệch trạng thái",
  MISSING_AT_GATEWAY: "Cổng không có",
  MISSING_LOCALLY: "SmartBook không có",
};
const BATCH_TONE: Record<string, string> = { DRAFT: "chip-gold", NEEDS_REVIEW: "chip-coral", APPROVED: "chip-teal", PAID: "chip-teal" };

type SearchParams = Promise<{ cycle?: string }>;

/** UC-14: reconcile the payments of a cycle with the gateway and pay properties and partners. */
export default async function AdminFinancePage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const cycles = endedCycles(undefined, 8);
  const cycle = params.cycle && cycles.includes(params.cycle) ? params.cycle : cycles[0];
  const [finance, batches] = await Promise.all([loadFinance(cycle), recentBatches()]);
  const { batch, rows, lines } = finance;
  const open = rows.filter((row) => row.result !== "MATCHED" && !row.resolved);

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-2xl font-extrabold">Đối soát và chi trả</h1>
        <p className="mt-1 text-sm text-muted">
          So khớp thanh toán và hoàn tiền của SmartBook với bản ghi của cổng thanh toán, rồi chi trả cho chỗ nghỉ (trừ 10%) và đối tác xe (trừ 15% và tiền phạt).
          Chỉ tính phòng đã trả phòng và chuyến xe đã hoàn thành; giao dịch lệch bị loại khỏi đợt chi cho đến khi được xử lý.
        </p>
      </div>



      <form method="get" className="card flex flex-wrap items-center gap-3 p-4">
        <label className="text-sm font-semibold" htmlFor="cycle">Chu kỳ (theo tuần)</label>
        <AdminCycleSelect current={cycle} options={cycles.map((item) => ({ value: item, label: cycleLabel(item) }))} />
        <AdminFinanceActions kind="run" cycle={cycle} label={cycleLabel(cycle)} />
      </form>

      {batch ? (
        <section className="space-y-3" aria-label="Đợt chi">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="font-display text-lg font-extrabold">Đợt chi · {cycleLabel(batch.cycle)}</h2>
            <span className={`chip ${BATCH_TONE[batch.status]}`} data-testid="batch-status">{batch.status}</span>
            <span className="text-xs text-muted">
              {batch.summary.matched ?? 0} khớp · {batch.summary.discrepancies ?? 0} lệch · tạo {formatDateTime(batch.createdAt)}
            </span>
          </div>

          <div className="card overflow-x-auto">
            <table className="w-full min-w-[780px] text-left text-sm" data-testid="payout-lines">
              <thead className="text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-4 py-3">Người nhận</th><th className="px-4 py-3">Giá trị</th><th className="px-4 py-3">Hoa hồng</th>
                  <th className="px-4 py-3">Phạt</th><th className="px-4 py-3">Thực nhận</th><th className="px-4 py-3">Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((line) => (
                  <tr key={line.id} className="border-t border-line" data-testid="payout-line">
                    <td className="px-4 py-3"><p className="font-semibold">{line.payee}</p><p className="text-[11px] text-muted">{line.payeeType === "PROPERTY" ? "Chỗ nghỉ (10%)" : "Đối tác xe (15%)"}</p></td>
                    <td className="px-4 py-3">{vnd(line.gross)}</td>
                    <td className="px-4 py-3">{vnd(line.commission)}</td>
                    <td className="px-4 py-3">{vnd(line.penalty)}</td>
                    <td className="px-4 py-3 font-bold">{vnd(line.net)}</td>
                    <td className="px-4 py-3 text-xs">{line.status}{line.transferRef ? <span className="block font-mono text-[11px] text-muted">{line.transferRef}</span> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {lines.length === 0 ? <p className="p-6 text-center text-sm text-muted" data-testid="no-lines">Không có khoản nào đủ điều kiện chi trả trong chu kỳ này. Chỉ tính phòng đã trả phòng và chuyến xe đã hoàn thành, đã thanh toán trước hết chu kỳ; đơn của các ngày sắp tới sẽ vào đợt sau.</p> : null}
          </div>
          {lines.length ? <AdminFinanceActions kind="batch" batchId={batch.id} batchStatus={batch.status} /> : null}

          <h3 className="font-display text-base font-extrabold">Giao dịch ({rows.length}, {open.length} cần xử lý)</h3>
          <div className="card overflow-x-auto">
            <table className="w-full min-w-[780px] text-left text-sm" data-testid="reconciliation-table">
              <thead className="text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-4 py-3">Loại</th><th className="px-4 py-3">Mã giao dịch</th><th className="px-4 py-3">Booking</th>
                  <th className="px-4 py-3">SmartBook</th><th className="px-4 py-3">Cổng thanh toán</th><th className="px-4 py-3">Kết quả</th><th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-t border-line" data-testid="reconciliation-row" data-result={row.result}>
                    <td className="px-4 py-2 text-xs">{row.kind === "PAYMENT" ? "Thanh toán" : "Hoàn tiền"}</td>
                    <td className="px-4 py-2 font-mono text-[11px]">{row.ref}</td>
                    <td className="px-4 py-2 font-mono text-xs">{row.bookingCode ?? "—"}</td>
                    <td className="px-4 py-2">{row.localAmount === null ? "—" : vnd(row.localAmount)}</td>
                    <td className="px-4 py-2">{row.gatewayAmount === null ? "—" : vnd(row.gatewayAmount)}</td>
                    <td className="px-4 py-2 text-xs font-semibold">
                      {RESULT[row.result] ?? row.result}{row.resolved ? " · đã xử lý" : ""}
                      {row.note ? <span className="block font-normal text-muted">{row.note}</span> : null}
                    </td>
                    <td className="px-4 py-2">{row.result !== "MATCHED" && !row.resolved ? <AdminFinanceActions kind="item" itemId={row.id} /> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length === 0 ? <p className="p-6 text-center text-sm text-muted" data-testid="no-rows">Chưa có thanh toán hay hoàn tiền nào được ghi trong chu kỳ này để đối soát.</p> : null}
          </div>
        </section>
      ) : <p className="card p-6 text-center text-sm text-muted" data-testid="no-batch">{cycleLabel(cycle)} chưa được đối soát.</p>}

      <section className="space-y-2" aria-label="Lịch sử">
        <h2 className="font-display text-lg font-extrabold">Các đợt gần đây</h2>
        <ul className="space-y-1 text-sm" data-testid="batch-history">
          {batches.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center gap-3">
              <span className="text-xs font-semibold">{cycleLabel(item.cycle)}</span>
              <span className={`chip ${BATCH_TONE[item.status]}`}>{item.status}</span>
              <span className="text-xs text-muted">thực chi {vnd(item.summary.totalNet ?? 0)} · hoa hồng {vnd(item.summary.totalCommission ?? 0)}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
