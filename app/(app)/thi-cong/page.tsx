"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth-context";
import { daysBetween, errorMessage, formatDate, formatNumber, todayISO } from "@/lib/format";
import { EmptyState, ErrorBox, Modal, PageHeader, Spinner } from "@/components/ui";

const REGIONS = ["Miền Nam", "Miền Bắc", "Miền Trung", "Khác"];
const KINDS = ["Thi công mới", "Sửa chữa", "Cải tạo", "Bảo trì"];
const STATUSES = ["Chưa bắt đầu", "Đang thi công", "Tạm dừng", "Hoàn thành", "Hủy"];
const STAGES = ["Khảo sát", "Báo giá", "RFA chủ trương", "RFA chọn NCC", "RFA hợp đồng", "Cnow tạm ứng", "Thi công", "Nghiệm thu", "Bàn giao", "Thanh quyết toán"];
const ALERTS = ["Quá hạn", "Sắp đến hạn", "Vượt ngân sách", "Vướng mắc"];

type Kind = "text" | "select" | "date" | "number" | "area";
// [cột trong database, tiêu đề (trùng tiêu đề file Excel), kiểu, danh sách chọn]
const FIELDS: [string, string, Kind, string[]?][] = [
  ["code", "Mã", "text"],
  ["project", "Tên dự án", "text"],
  ["site", "Cửa hàng / địa điểm", "text"],
  ["region", "Khu vực", "select", REGIONS],
  ["kind", "Loại việc", "select", KINDS],
  ["owner", "Phụ trách", "text"],
  ["vendor", "Nhà thầu", "text"],
  ["package", "Gói thi công / hạng mục", "text"],
  ["status", "Trạng thái", "select", STATUSES],
  ["stage", "Bước tiến trình", "select", STAGES],
  ["start_date", "Ngày bắt đầu", "date"],
  ["due_date", "Deadline", "date"],
  ["done_date", "Ngày hoàn thành thực tế", "date"],
  ["progress", "Tiến độ (%)", "number"],
  ["budget", "Ngân sách nhà thầu (triệu)", "number"],
  ["spent", "Đã chi (triệu)", "number"],
  ["issue", "Vướng mắc", "area"],
  ["fix", "Hướng xử lý", "area"],
  ["note", "Ghi chú", "area"],
];

type Item = { id: string } & Record<string, string | number | null>;
type Values = Record<string, string | number | null>;

const str = (v: unknown) => String(v ?? "");
const closed = (t: Item) => t.status === "Hoàn thành" || t.status === "Hủy";

function alerts(t: Item) {
  if (closed(t)) return [] as string[];
  const a: string[] = [];
  if (t.due_date) {
    const left = daysBetween(todayISO(), str(t.due_date));
    if (left < 0) a.push("Quá hạn");
    else if (left <= 7) a.push("Sắp đến hạn");
  }
  if (Number(t.budget) > 0 && Number(t.spent) > Number(t.budget)) a.push("Vượt ngân sách");
  if (t.issue) a.push("Vướng mắc");
  return a;
}

function show(t: Item, key: string, kind: Kind) {
  const v = t[key];
  if (v === null || v === undefined || v === "") return "";
  if (kind === "date") return formatDate(str(v));
  if (kind === "number") return formatNumber(Number(v));
  return str(v);
}

const sum = (rows: Item[], k: string) => rows.reduce((s, t) => s + Number(t[k] ?? 0), 0);

export default function ConstructionPage() {
  const { isAdmin } = useAuth();
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [tab, setTab] = useState<"data" | "project">("data");
  const [filter, setFilter] = useState<Record<string, string>>({});
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<Item | "new" | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const { data, error } = await supabase.from("construction_items").select("*").order("created_at").order("code");
    setError(error ? error.message : null);
    if (!error) setItems((data ?? []) as Item[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    refresh();
    const channel = supabase
      .channel("construction-changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "construction_items" }, () => refresh())
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [refresh]);

  const unique = useCallback(
    (k: string) => [...new Set(items.map((t) => str(t[k])).filter(Boolean))].sort((a, b) => a.localeCompare(b, "vi")),
    [items]
  );

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter(
      (t) =>
        Object.entries(filter).every(([k, v]) => !v || (k === "alert" ? alerts(t).includes(v) : str(t[k]) === v)) &&
        (!q || FIELDS.map((f) => str(t[f[0]])).join(" ").toLowerCase().includes(q))
    );
  }, [items, filter, query]);

  const count = (a: string) => rows.filter((t) => alerts(t).includes(a)).length;
  const average = (r: Item[]) => (r.length ? `${Math.round(sum(r, "progress") / r.length)}%` : "—");

  function open(t: Item | "new") {
    setFormError(null);
    setEditing(t);
    setForm(Object.fromEntries(FIELDS.map(([k]) => [k, t === "new" ? (k === "status" ? "Chưa bắt đầu" : "") : str(t[k])])));
  }

  function toValues() {
    return Object.fromEntries(
      FIELDS.map(([k, , kind]) => {
        const v = (form[k] ?? "").trim();
        return [k, v === "" ? null : kind === "number" ? Number(v) : v];
      })
    ) as Values;
  }

  async function save() {
    const v = toValues();
    if (!v.project) return setFormError("Vui lòng nhập tên dự án.");
    if (v.start_date && v.due_date && str(v.due_date) < str(v.start_date)) return setFormError("Deadline đang trước ngày bắt đầu.");
    // chỉ ghi các ô vừa sửa, để không đè lên phần người khác vừa nhập
    const changes =
      editing && editing !== "new" ? Object.fromEntries(Object.entries(v).filter(([k, x]) => str(x) !== str(editing[k]))) : v;
    if (editing !== "new" && !Object.keys(changes).length) return setEditing(null);
    setBusy(true);
    const { error } =
      editing === "new"
        ? await supabase.from("construction_items").insert(changes)
        : await supabase.from("construction_items").update(changes).eq("id", editing!.id);
    setBusy(false);
    if (error) return setFormError(error.code === "23505" ? "Mã này đã có ở dòng khác." : error.message);
    setEditing(null);
    refresh();
  }

  async function remove() {
    if (!editing || editing === "new" || !confirm("Xoá dòng này?")) return;
    const { error } = await supabase.from("construction_items").delete().eq("id", editing.id);
    if (error) return setFormError(error.message);
    setEditing(null);
    refresh();
  }

  // Nhập từ file Excel: đọc sheet "Dữ liệu", ghép cột theo tiêu đề, bỏ qua mã đã có
  async function importExcel(file: File) {
    setBusy(true);
    setError(null);
    setMessage("");
    try {
      const XLSX = await import("xlsx");
      const wb = XLSX.read(await file.arrayBuffer());
      const sheet = wb.Sheets["Dữ liệu"] ?? wb.Sheets[wb.SheetNames[0]];
      const source = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "", raw: true });
      const known = new Set(items.map((t) => str(t.code)).filter(Boolean));
      const add: Values[] = [];
      for (const r of source) {
        const v: Values = {};
        for (const [k, label, kind] of FIELDS) {
          const x = r[label];
          if (x === undefined || x === "") v[k] = null;
          else if (kind === "date" && typeof x === "number") {
            const d = XLSX.SSF.parse_date_code(x);
            v[k] = `${d.y}-${String(d.m).padStart(2, "0")}-${String(d.d).padStart(2, "0")}`;
          } else v[k] = kind === "number" ? Number(x) : str(x).trim();
        }
        if (!v.project || (v.code && known.has(str(v.code)))) continue;
        if (v.code) known.add(str(v.code));
        add.push(v);
      }
      if (add.length) {
        const { error } = await supabase.from("construction_items").insert(add);
        if (error) throw error;
      }
      setMessage(`Đã nhập ${add.length} dòng mới.`);
      await refresh();
    } catch (e) {
      setError(`Không nhập được file: ${errorMessage(e)}`);
    }
    setBusy(false);
  }

  async function exportExcel() {
    const XLSX = await import("xlsx");
    const data = rows.map((t) => ({
      ...Object.fromEntries(FIELDS.map(([k, label, kind]) => [label, kind === "number" ? t[k] : show(t, k, kind)])),
      "Cảnh báo": alerts(t).join(" | "),
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data), "Dữ liệu");
    XLSX.writeFile(wb, `thi-cong-${todayISO()}.xlsx`);
  }

  if (loading) return <Spinner />;

  const stats: [string, string | number][] = [
    ["Dự án", new Set(rows.map((t) => t.project)).size],
    ["Dòng nhà thầu", rows.length],
    ["Quá hạn", count("Quá hạn")],
    ["Sắp đến hạn", count("Sắp đến hạn")],
    ["Vướng mắc", count("Vướng mắc")],
    ["Vượt ngân sách", count("Vượt ngân sách")],
    ["Ngân sách (triệu)", formatNumber(sum(rows, "budget"))],
    ["Đã chi (triệu)", formatNumber(sum(rows, "spent"))],
    ["Tiến độ TB", average(rows)],
  ];
  const filters: [string, string, string[]][] = [
    ["project", "Mọi dự án", unique("project")],
    ["region", "Mọi khu vực", REGIONS],
    ["kind", "Mọi loại việc", KINDS],
    ["status", "Mọi trạng thái", STATUSES],
    ["stage", "Mọi bước", STAGES],
    ["alert", "Mọi cảnh báo", ALERTS],
  ];
  const th = "sticky top-0 whitespace-nowrap bg-slate-50 px-3 py-2 text-left text-xs font-semibold text-slate-500";
  const td = "border-t border-slate-100 px-3 py-2 align-top text-sm";
  const input = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900";

  return (
    <div>
      <PageHeader
        title="Theo dõi thi công"
        subtitle="Mỗi nhà thầu một dòng. Ngân sách và đã chi tính bằng triệu đồng."
        actions={
          <>
            {isAdmin && (
              <label className={`btn-secondary cursor-pointer ${busy ? "opacity-50" : ""}`}>
                Nhập Excel
                <input
                  type="file"
                  accept=".xlsx"
                  className="sr-only"
                  disabled={busy}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (f) importExcel(f);
                  }}
                />
              </label>
            )}
            <button className="btn-secondary" onClick={exportExcel}>Xuất Excel</button>
            <button className="btn-secondary" onClick={() => open("new")}>+ Thêm dòng</button>
          </>
        }
      />
      <ErrorBox message={error} />
      {message && <p className="mb-4 text-sm text-slate-600" role="status">{message}</p>}

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
        {stats.map(([label, value]) => (
          <div key={label} className="card p-3">
            <p className="text-xl font-semibold tabular-nums text-slate-900">{value}</p>
            <p className="text-xs text-slate-500">{label}</p>
          </div>
        ))}
      </div>

      <div className="mb-3 flex gap-2">
        {(["data", "project"] as const).map((k) => (
          <button key={k} className={`btn-secondary ${tab === k ? "ring-2 ring-blue-600" : ""}`} aria-pressed={tab === k} onClick={() => setTab(k)}>
            {k === "data" ? "Dữ liệu" : "Theo dự án"}
          </button>
        ))}
      </div>
      <div className="mb-3 grid gap-2 sm:grid-cols-3 xl:grid-cols-7">
        <input className={input} type="search" placeholder="Tìm mã, cửa hàng, nhà thầu…" aria-label="Tìm kiếm" value={query} onChange={(e) => setQuery(e.target.value)} />
        {filters.map(([key, all, options]) => (
          <select key={key} className={input} aria-label={all} value={filter[key] ?? ""} onChange={(e) => setFilter({ ...filter, [key]: e.target.value })}>
            <option value="">{all}</option>
            {options.map((o) => <option key={o}>{o}</option>)}
          </select>
        ))}
      </div>

      <div className="card max-h-[70vh] overflow-auto">
        {!rows.length ? (
          <EmptyState text={items.length ? "Không có dòng khớp bộ lọc." : "Chưa có dữ liệu. Bấm “Nhập Excel” hoặc “+ Thêm dòng”."} />
        ) : tab === "data" ? (
          <table className="w-full">
            <thead>
              <tr>
                {["Dự án", "Hạng mục", "Nhà thầu", "Trạng thái", "Deadline", "Vướng mắc"].map((h) => <th key={h} className={th}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((t) => {
                const late = alerts(t).includes("Quá hạn");
                return (
                  <tr key={t.id} className="cursor-pointer hover:bg-slate-50" onClick={() => open(t)}>
                    <td className={`${td} min-w-40`}>
                      <button className="text-left font-semibold text-blue-700">{str(t.project)}</button>
                    </td>
                    <td className={`${td} min-w-48`}>{str(t.package)}</td>
                    <td className={`${td} min-w-32`}>{str(t.vendor)}</td>
                    <td className={`${td} whitespace-nowrap`}>{str(t.status)}</td>
                    <td className={`${td} whitespace-nowrap ${late ? "font-semibold text-red-700" : ""}`}>
                      {formatDate(str(t.due_date))}
                      {late && <div className="text-xs">Quá hạn</div>}
                    </td>
                    <td className={`${td} min-w-56`}>
                      <div className="line-clamp-2">{str(t.issue)}</div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <table className="w-full">
            <thead>
              <tr>
                {["Tên dự án", "Số dòng", "Ngân sách (triệu)", "Đã chi (triệu)", "Tiến độ TB", "Deadline muộn nhất", "Dòng có cảnh báo"].map((h) => <th key={h} className={th}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {[...new Set(rows.map((t) => str(t.project)))].map((p) => {
                const r = rows.filter((t) => t.project === p);
                const last = r.map((t) => str(t.due_date)).sort().at(-1);
                return (
                  <tr key={p}>
                    <td className={td}>
                      <button className="text-left font-semibold text-blue-700" onClick={() => { setFilter({ ...filter, project: p }); setTab("data"); }}>{p}</button>
                    </td>
                    <td className={td}>{r.length}</td>
                    <td className={td}>{formatNumber(sum(r, "budget"))}</td>
                    <td className={td}>{formatNumber(sum(r, "spent"))}</td>
                    <td className={td}>{average(r)}</td>
                    <td className={td}>{formatDate(last)}</td>
                    <td className={td}>{r.filter((t) => alerts(t).length).length}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <Modal
        wide
        open={editing !== null}
        title={editing === "new" ? "Thêm dòng nhà thầu" : "Cập nhật dòng"}
        onClose={() => setEditing(null)}
        footer={
          <>
            {isAdmin && editing !== "new" && <button className="btn-secondary mr-auto text-red-700" onClick={remove}>Xoá</button>}
            <button className="btn-secondary" onClick={() => setEditing(null)}>Đóng</button>
            <button className="btn-secondary font-semibold text-blue-700" disabled={busy} onClick={save}>Lưu</button>
          </>
        }
      >
        <ErrorBox message={formError} />
        <div className="grid gap-3 sm:grid-cols-2">
          {FIELDS.map(([k, label, kind, options]) => {
            const props = {
              className: input,
              value: form[k] ?? "",
              onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm({ ...form, [k]: e.target.value }),
            };
            return (
              <label key={k} className={`grid gap-1 text-xs text-slate-500 ${kind === "area" ? "sm:col-span-2" : ""}`}>
                {label}
                {kind === "select" ? (
                  <select {...props}>
                    <option value="">—</option>
                    {options!.map((o) => <option key={o}>{o}</option>)}
                  </select>
                ) : kind === "area" ? (
                  <textarea rows={3} {...props} />
                ) : (
                  <input type={kind} min={kind === "number" ? 0 : undefined} step={kind === "number" ? "any" : undefined} {...props} />
                )}
              </label>
            );
          })}
        </div>
      </Modal>
    </div>
  );
}
