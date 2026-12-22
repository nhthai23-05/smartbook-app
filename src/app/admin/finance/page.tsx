import { AdminFinanceActions } from "@/components/admin-finance-actions";
import { endedCycles } from "@/lib/finance/policy";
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

      <details className="card p-5" open data-testid="finance-help">
        <summary className="cursor-pointer font-display text-lg font-extrabold">Đối soát là gì và làm theo thứ tự nào?</summary>
        <div className="mt-3 space-y-3 text-sm leading-6 text-muted">
          <p>
            Khách trả tiền cho <strong className="text-ink">SmartBook</strong> qua cổng thanh toán (VNPay). SmartBook giữ tiền đó rồi mỗi tuần
            chi lại cho chỗ nghỉ và đối tác xe, sau khi trừ hoa hồng. Trước khi chi, ta phải chắc số liệu của mình trùng với sổ của cổng thanh
            toán, nếu không có thể chi nhầm hoặc chi thiếu. Việc so hai bên đó gọi là <strong className="text-ink">đối soát</strong>.
          </p>
          <ol className="list-decimal space-y-1.5 pl-5">
            <li><strong className="text-ink">Chọn chu kỳ</strong> (một tuần đã kết thúc) rồi bấm chạy đối soát. Hệ thống lấy mọi thanh toán và hoàn tiền SmartBook đã ghi trong tuần và so với danh sách giao dịch của cổng thanh toán.</li>
            <li><strong className="text-ink">Xem từng dòng:</strong> “Khớp” là đúng; “Lệch số tiền”, “Lệch trạng thái”, “Cổng không có” hay “SmartBook không có” là dòng cần xử lý. Dòng lệch bị giữ lại, chưa được chi; bạn ghi chú rồi đánh dấu đã xử lý.</li>
            <li><strong className="text-ink">Bản nháp chi trả:</strong> từ các dòng khớp, hệ thống tính mỗi chỗ nghỉ nhận giá trị phòng đã trả phòng trừ 10%, mỗi đối tác xe nhận giá trị chuyến hoàn thành trừ 15% và tiền phạt (nếu có).</li>
            <li><strong className="text-ink">Duyệt đợt chi:</strong> hệ thống kiểm lại từng dòng, chuyển khoản mô phỏng kèm mã tham chiếu và gửi thông báo cho người nhận. Duyệt hai lần cũng chỉ chi một lần.</li>
          </ol>
          <p className="rounded-lg bg-sand px-3 py-2">
            Lưu ý khi dùng VNPay sandbox: sandbox chưa trả lời yêu cầu truy vấn giao dịch (mã lỗi 99), nên giao dịch VNPay thật có thể hiện
            “Cổng không có”. Với cổng thanh toán giả (môi trường phát triển) thì các dòng khớp bình thường.
          </p>
        </div>
      </details>

      <form method="get" className="card flex flex-wrap items-center gap-3 p-4">
        <label className="text-sm font-semibold" htmlFor="cycle">Chu kỳ</label>
        <select id="cycle" name="cycle" defaultValue={cycle} className="input max-w-44" data-testid="cycle-select">
          {cycles.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
        <button type="submit" className="btn btn-outline btn-sm">Xem</button>
        <AdminFinanceActions kind="run" cycle={cycle} />
      </form>

      {batch ? (
        <section className="space-y-3" aria-label="Đợt chi">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="font-display text-lg font-extrabold">Đợt chi {batch.cycle}</h2>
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
            {lines.length === 0 ? <p className="p-6 text-center text-sm text-muted" data-testid="no-lines">Không có khoản nào đủ điều kiện chi trả trong chu kỳ này.</p> : null}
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
          </div>
        </section>
      ) : <p className="card p-6 text-center text-sm text-muted" data-testid="no-batch">Chu kỳ {cycle} chưa được đối soát.</p>}

      <section className="space-y-2" aria-label="Lịch sử">
        <h2 className="font-display text-lg font-extrabold">Các đợt gần đây</h2>
        <ul className="space-y-1 text-sm" data-testid="batch-history">
          {batches.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center gap-3">
              <span className="font-mono text-xs">{item.cycle}</span>
              <span className={`chip ${BATCH_TONE[item.status]}`}>{item.status}</span>
              <span className="text-xs text-muted">thực chi {vnd(item.summary.totalNet ?? 0)} · hoa hồng {vnd(item.summary.totalCommission ?? 0)}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
