"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth-context";
import { addDays, formatDate, todayISO } from "@/lib/format";
import { EmptyState, ErrorBox, Modal, PageHeader, Spinner } from "@/components/ui";

// Hạn tính từ ngày D (ngày Brand chốt đầu tư), theo ngày lịch
const DESIGN_DAYS = 7;
const CONFIRM_DAYS = 10;
const BUILD_DAYS = 20;
const SOON_DAYS = 3; // còn từ 0 đến 3 ngày là "sắp đến hạn"
const CATEGORIES = ["AV", "ICT", "SDA", "RAC", "WM", "REF"];

type Field = "project" | "location" | "category" | "brand_wall" | "brand_island" | "d_date" | "design1_date" | "design2_date" | "confirm_date" | "drawing_url" | "build_date" | "done_date" | "note";
type Item = { id: string } & Record<Field, string | null>;

const FIELDS: [Field, string, "text" | "date" | "url" | "area" | "select"][] = [
  ["project", "Dự án *", "text"],
  ["location", "Địa điểm", "text"],
  ["category", "Ngành hàng *", "select"],
  ["brand_wall", "Brand quầy VÁCH", "text"],
  ["brand_island", "Brand quầy ĐẢO", "text"],
  ["d_date", "Ngày D – Brand chốt đầu tư *", "date"],
  ["design1_date", "Ngày gửi thiết kế lần 1", "date"],
  ["design2_date", "Ngày gửi thiết kế lần 2", "date"],
  ["confirm_date", "Ngày I&D chốt thiết kế", "date"],
  ["drawing_url", "Link bản vẽ đã chốt", "url"],
  ["build_date", "Ngày Brand vào thi công", "date"],
  ["done_date", "Ngày hoàn thành lắp quầy kệ", "date"],
  ["note", "Ghi chú / vướng mắc", "area"],
];

const STATUSES = ["Chờ thiết kế", "Chờ chốt thiết kế", "Chờ link bản vẽ", "Chờ thi công", "Đang thi công", "Hoàn thành"];

function status(t: Item) {
  if (t.done_date) return "Hoàn thành";
  if (t.build_date) return "Đang thi công";
  if (t.drawing_url) return "Chờ thi công";
  if (t.confirm_date) return "Chờ link bản vẽ";
  if (t.design1_date || t.design2_date) return "Chờ chốt thiết kế";
  return "Chờ thiết kế";
}

/** Một mốc: hạn kế hoạch và ngày thực tế. Trễ nếu làm sau hạn, hoặc quá hạn mà chưa làm. */
function milestones(t: Item) {
  const d = t.d_date!;
  const make = (name: string, plan: string, actual: string | null) => ({
    name,
    plan,
    actual,
    late: (actual ?? todayISO()) > plan,
  });
  return {
    design: make("Gửi thiết kế", addDays(d, DESIGN_DAYS), t.design1_date ?? t.design2_date),
    confirm: make("Chốt thiết kế", addDays(d, CONFIRM_DAYS), t.confirm_date),
    // chỉ tính hạn thi công khi đã có link bản vẽ
    build: t.drawing_url ? make("Thi công", addDays(d, BUILD_DAYS), t.build_date) : null,
  };
}

/** Mốc đang trễ mà chưa làm xong (việc cần đôn đốc ngay) */
function overdue(t: Item) {
  if (t.done_date) return [];
  return Object.values(milestones(t)).filter((m) => m && !m.actual && m.late).map((m) => m!.name);
}

/** Mốc chưa làm, hạn trong vài ngày tới (không tính dòng đã trễ) */
function dueSoon(t: Item) {
  if (t.done_date || overdue(t).length) return false;
  const limit = addDays(todayISO(), SOON_DAYS);
  return Object.values(milestones(t)).some((m) => m && !m.actual && m.plan >= todayISO() && m.plan <= limit);
}

/** Số Brand trong một dòng: vách và đảo khác tên tính là 2, còn lại tính là 1 */
function brandCount(t: Item) {
  const names = new Set([t.brand_wall, t.brand_island].filter(Boolean).map((n) => n!.trim().toLowerCase()));
  return names.size || 1;
}
const totalBrands = (r: Item[]) => r.reduce((s, t) => s + brandCount(t), 0);
const notConfirmed = (t: Item) => !t.confirm_date && !t.build_date && !t.done_date;

const safeLink = (u: string | null) => (u && /^https?:\/\//i.test(u) ? u : null);

export default function BrandPage() {
  const { isAdmin } = useAuth();
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"list" | "project">("list");
  const [query, setQuery] = useState("");
  const [project, setProject] = useState("");
  const [state, setState] = useState("");
  const [category, setCategory] = useState("");
  const [editing, setEditing] = useState<Item | "new" | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const { data, error } = await supabase.from("brand_items").select("*").order("d_date").order("created_at");
    setError(error ? error.message : null);
    if (!error) setItems((data ?? []) as Item[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    refresh();
    const channel = supabase
      .channel("brand-changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "brand_items" }, () => refresh())
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [refresh]);

  const projects = [...new Set(items.map((t) => t.project!))].sort((a, b) => a.localeCompare(b, "vi"));
  const q = query.trim().toLowerCase();
  const scope = items.filter(
    (t) => (!project || t.project === project) && (!q || FIELDS.map(([k]) => t[k] ?? "").join(" ").toLowerCase().includes(q))
  );
  const inCategory = scope.filter((t) => !category || t.category === category);
  const matches = (t: Item, key: string) =>
    key === "late" ? overdue(t).length > 0 : key === "soon" ? dueSoon(t) : key === "unconfirmed" ? notConfirmed(t) : status(t) === key;
  const rows = inCategory.filter((t) => !state || matches(t, state));

  function open(t: Item | "new") {
    setFormError(null);
    setEditing(t);
    setForm(Object.fromEntries(FIELDS.map(([k]) => [k, t === "new" ? "" : (t[k] ?? "")])));
  }

  async function save() {
    const v = Object.fromEntries(FIELDS.map(([k]) => [k, (form[k] ?? "").trim() || null])) as Record<Field, string | null>;
    if (!v.project || !v.category || !v.d_date) return setFormError("Vui lòng nhập dự án, ngành hàng và ngày D.");
    if (v.drawing_url && !safeLink(v.drawing_url)) return setFormError("Link bản vẽ phải bắt đầu bằng http:// hoặc https://");
    // vừa dán link mà chưa ghi ngày chốt thì lấy hôm nay
    const newLink = v.drawing_url && (editing === "new" || !editing?.drawing_url);
    if (newLink && !v.confirm_date) v.confirm_date = todayISO();
    // chỉ ghi các ô vừa sửa, để không đè lên phần người khác vừa nhập
    const changes =
      editing && editing !== "new" ? Object.fromEntries(Object.entries(v).filter(([k, x]) => x !== editing[k as Field])) : v;
    if (editing !== "new" && !Object.keys(changes).length) return setEditing(null);
    setBusy(true);
    const { error } =
      editing === "new"
        ? await supabase.from("brand_items").insert(changes)
        : await supabase.from("brand_items").update(changes).eq("id", editing!.id);
    setBusy(false);
    if (error) return setFormError(error.message);
    setEditing(null);
    refresh();
  }

  async function remove() {
    if (!editing || editing === "new" || !confirm("Xoá dòng này?")) return;
    const { error } = await supabase.from("brand_items").delete().eq("id", editing.id);
    if (error) return setFormError(error.message);
    setEditing(null);
    refresh();
  }

  async function exportExcel() {
    const XLSX = await import("xlsx");
    const date = (d: string | null | undefined) => (d ? formatDate(d) : "");
    const data = rows.map((t) => {
      const m = milestones(t);
      return {
        "Dự án": t.project,
        "Địa điểm": t.location ?? "",
        "Ngành hàng": t.category ?? "",
        "VÁCH": t.brand_wall ?? "",
        "ĐẢO": t.brand_island ?? "",
        "Brand xác nhận đầu tư (D)": date(t.d_date),
        "Hạn gửi thiết kế (D+7)": date(m.design.plan),
        "Gửi thiết kế lần 1": date(t.design1_date),
        "Gửi thiết kế lần 2": date(t.design2_date),
        "Hạn chốt thiết kế (D+10)": date(m.confirm.plan),
        "I&D xác nhận thiết kế": date(t.confirm_date),
        "Link bản vẽ": t.drawing_url ?? "",
        "Hạn thi công (D+20)": date(m.build?.plan),
        "Brand vào thi công": date(t.build_date),
        "Hoàn thành lắp quầy kệ": date(t.done_date),
        "Trạng thái": status(t),
        "Đang trễ": overdue(t).join(", "),
        "Sắp đến hạn": dueSoon(t) ? "Có" : "",
        "Ghi chú": t.note ?? "",
      };
    });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data), "Brand");
    XLSX.writeFile(wb, `brand-dau-tu-${todayISO()}.xlsx`);
  }

  if (loading) return <Spinner />;

  const stats: [string, number, string][] = [
    ...["Chờ thiết kế", "Chờ chốt thiết kế", "Chờ link bản vẽ", "Chờ thi công", "Hoàn thành"].map(
      (label) => [label, inCategory.filter((t) => matches(t, label)).length, label] as [string, number, string]
    ),
    ["Sắp đến hạn", inCategory.filter(dueSoon).length, "soon"],
    ["Đang trễ hạn", inCategory.filter((t) => overdue(t).length).length, "late"],
  ];
  // Các dòng cũ chưa chọn ngành hàng được gom riêng để tổng không bị thiếu
  const groups = [...CATEGORIES, ...(scope.some((t) => !t.category) ? [""] : [])];
  const th = "whitespace-nowrap border-b border-slate-200 bg-slate-50 px-3 py-2 text-left text-xs font-semibold text-slate-500";
  const td = "border-t border-slate-100 px-3 py-2 align-top text-sm";
  const input = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900";

  // ô mốc thời gian: ngày thực tế (nếu có) và hạn kế hoạch
  const cell = (m: ReturnType<typeof milestones>["build"]) =>
    !m ? (
      <span className="text-slate-400">Chờ link</span>
    ) : (
      <div className="whitespace-nowrap">
        <div className={m.late ? "font-semibold text-red-700" : m.actual ? "text-green-700" : m.plan <= addDays(todayISO(), SOON_DAYS) ? "font-semibold text-orange-700" : "text-slate-900"}>
          {m.actual ? `✓ ${formatDate(m.actual)}` : m.late ? "Quá hạn" : m.plan <= addDays(todayISO(), SOON_DAYS) ? "Sắp đến hạn" : "Chưa làm"}
        </div>
        <div className="text-xs text-slate-500">Hạn {formatDate(m.plan)}</div>
      </div>
    );

  return (
    <div>
      <PageHeader
        title="Brand đầu tư quầy kệ"
        subtitle={`Ngày D là ngày Brand chốt đầu tư. Hạn gửi thiết kế D+${DESIGN_DAYS}, chốt thiết kế D+${CONFIRM_DAYS}, thi công D+${BUILD_DAYS}.`}
        actions={
          <>
            <button className="btn-secondary" onClick={exportExcel}>Xuất Excel</button>
            <button className="btn-secondary" onClick={() => open("new")}>+ Thêm Brand</button>
          </>
        }
      />
      <ErrorBox message={error} />

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
        {stats.map(([label, value, key]) => (
          <button
            key={label}
            className={`card p-3 text-left ${state === key ? "ring-2 ring-blue-600" : ""}`}
            aria-pressed={state === key}
            onClick={() => { setState(state === key ? "" : key); setTab("list"); }}
          >
            <p className={`text-xl font-semibold tabular-nums ${!value ? "text-slate-900" : key === "late" ? "text-red-700" : key === "soon" ? "text-orange-700" : "text-slate-900"}`}>{value}</p>
            <p className="text-xs text-slate-500">{label}</p>
          </button>
        ))}
      </div>

      <div className="card mb-4 p-3">
        <p className="mb-2 text-sm font-semibold text-slate-900">
          Brand chưa chốt thiết kế / tổng: {totalBrands(scope.filter(notConfirmed))}/{totalBrands(scope)}
        </p>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
          {groups.map((c) => {
            const r = scope.filter((t) => (t.category ?? "") === c);
            const active = !!c && category === c && state === "unconfirmed";
            return (
              <button
                key={c}
                disabled={!c}
                aria-pressed={active}
                className={`rounded-lg border border-slate-200 p-2 text-left ${active ? "ring-2 ring-blue-600" : ""}`}
                onClick={() => { setCategory(active ? "" : c); setState(active ? "" : "unconfirmed"); setTab("list"); }}
              >
                <p className="text-xs text-slate-500">{c || "Chưa phân loại"}</p>
                <p className="text-lg font-semibold tabular-nums text-slate-900">
                  {totalBrands(r.filter(notConfirmed))}<span className="text-slate-400">/{totalBrands(r)}</span>
                </p>
              </button>
            );
          })}
        </div>
      </div>

      <div className="mb-3 flex flex-wrap gap-2">
        {(["list", "project"] as const).map((k) => (
          <button key={k} className={`btn-secondary ${tab === k ? "ring-2 ring-blue-600" : ""}`} aria-pressed={tab === k} onClick={() => setTab(k)}>
            {k === "list" ? "Danh sách" : "Tổng hợp theo dự án"}
          </button>
        ))}
        <input className={`${input} sm:w-64`} type="search" placeholder="Tìm dự án, địa điểm, Brand…" aria-label="Tìm kiếm" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select className={`${input} sm:w-56`} aria-label="Dự án" value={project} onChange={(e) => setProject(e.target.value)}>
          <option value="">Mọi dự án</option>
          {projects.map((p) => <option key={p}>{p}</option>)}
        </select>
        <select className={`${input} sm:w-44`} aria-label="Ngành hàng" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">Mọi ngành hàng</option>
          {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
        </select>
      </div>

      <div className="card overflow-x-auto">
        {!(tab === "list" ? rows : inCategory).length ? (
          <EmptyState text={items.length ? "Không có dòng khớp bộ lọc." : "Chưa có dữ liệu. Bấm “+ Thêm Brand” để nhập."} />
        ) : tab === "list" ? (
          <table className="w-full">
            <thead>
              <tr>
                {["Dự án / địa điểm", "Ngành", "VÁCH", "ĐẢO", "Ngày D", "Gửi thiết kế (D+7)", "Chốt thiết kế (D+10)", "Bản vẽ", "Thi công (D+20)", "Hoàn thành", "Trạng thái"].map((h) => <th key={h} className={th}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((t) => {
                const m = milestones(t);
                const link = safeLink(t.drawing_url);
                return (
                  <tr key={t.id} className="cursor-pointer hover:bg-slate-50" onClick={() => open(t)}>
                    <td className={`${td} min-w-44`}>
                      <button className="text-left font-semibold text-blue-700">{t.project}</button>
                      <div className="text-xs text-slate-500">{t.location}</div>
                    </td>
                    <td className={td}>{t.category}</td>
                    <td className={td}>{t.brand_wall}</td>
                    <td className={td}>{t.brand_island}</td>
                    <td className={`${td} whitespace-nowrap`}>{formatDate(t.d_date)}</td>
                    <td className={td}>
                      {cell(m.design)}
                      {t.design2_date && <div className="whitespace-nowrap text-xs text-slate-500">Lần 2: {formatDate(t.design2_date)}</div>}
                    </td>
                    <td className={td}>{cell(m.confirm)}</td>
                    <td className={td}>
                      {link ? (
                        <a className="whitespace-nowrap text-blue-700 underline" href={link} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>Mở bản vẽ</a>
                      ) : "—"}
                    </td>
                    <td className={td}>{cell(m.build)}</td>
                    <td className={`${td} whitespace-nowrap`}>{t.done_date ? formatDate(t.done_date) : "—"}</td>
                    <td className={`${td} whitespace-nowrap`}>{status(t)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <table className="w-full">
            <thead>
              <tr>
                {["Dự án", "Số dòng", ...STATUSES, "Sắp đến hạn", "Đang trễ"].map((h) => <th key={h} className={th}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {[...new Set(inCategory.map((t) => t.project!))].map((p) => {
                const r = inCategory.filter((t) => t.project === p);
                const late = r.filter((t) => overdue(t).length).length;
                return (
                  <tr key={p}>
                    <td className={td}>
                      <button className="text-left font-semibold text-blue-700" onClick={() => { setProject(p); setState(""); setTab("list"); }}>{p}</button>
                    </td>
                    <td className={td}>{r.length}</td>
                    {STATUSES.map((s) => <td key={s} className={td}>{r.filter((t) => status(t) === s).length}</td>)}
                    <td className={td}>{r.filter(dueSoon).length}</td>
                    <td className={`${td} ${late ? "font-semibold text-red-700" : ""}`}>{late}</td>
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
        title={editing === "new" ? "Thêm Brand đầu tư" : "Cập nhật tiến độ Brand"}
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
        {form.d_date && (
          <p className="mb-3 rounded-lg bg-blue-50 p-3 text-sm text-blue-700">
            Hạn gửi thiết kế {formatDate(addDays(form.d_date, DESIGN_DAYS))} · chốt thiết kế {formatDate(addDays(form.d_date, CONFIRM_DAYS))}
            {form.drawing_url ? ` · thi công ${formatDate(addDays(form.d_date, BUILD_DAYS))}` : " · hạn thi công hiện khi có link bản vẽ"}
          </p>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          {FIELDS.map(([k, label, kind]) => (
            <label key={k} className={`grid gap-1 text-xs text-slate-500 ${kind === "area" || kind === "url" ? "sm:col-span-2" : ""}`}>
              {label}
              {kind === "select" ? (
                <select className={input} value={form[k] ?? ""} onChange={(e) => setForm({ ...form, [k]: e.target.value })}>
                  <option value="">— Chọn ngành hàng —</option>
                  {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
                </select>
              ) : kind === "area" ? (
                <textarea rows={3} className={input} value={form[k] ?? ""} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
              ) : (
                <input type={kind} className={input} value={form[k] ?? ""} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
              )}
            </label>
          ))}
        </div>
      </Modal>
    </div>
  );
}
