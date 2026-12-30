// Kiểm ghép chuyến khi đưa Excel lên (MAIN, 31/12/2026): không nhân đôi khi lệch STT; hoàn tác từ màn cũ gỡ trọn đợt.
// Chạy: node src/tests/excelSyncGhep20261231.test.mjs (DAI=1 để in cả mục đạt)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import * as XLSX from "xlsx";
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "xl-"));
process.env.NODE_ENV = "test";
Object.assign(process.env, { DB_PATH: path.join(temp, "x.db"), GROUP_ALLOCATIONS_PATH: path.join(temp, "g.json"), EXCEL_PATH: path.join(temp, "k.xlsx"), JWT_SECRET: randomBytes(48).toString("hex"), SUPABASE_URL: "", SUPABASE_SERVICE_ROLE_KEY: "", SUPABASE_SECRET_KEY: "" });
new DatabaseSync(process.env.DB_PATH).close();
const log = console.log;
console.log = () => {
};
const { default: app } = await import("../index.js"), { db } = await import("../db/database.js"), { default: bcrypt } = await import("bcryptjs"), D = await import("../services/directorData.service.js"), M = await import("../services/excelMonthService.js"), { ExcelImportService: E } = await import("../services/excelImportService.js");
const mk = randomBytes(12).toString("base64url"), now = (/* @__PURE__ */ new Date()).toISOString();
for (const [n, r] of [["gd_thu", "DIRECTOR"], ["kt_thu", "ACCOUNTANT"], ["tk_thu", "SECRETARY"], ["kv_thu", "AREA_MANAGER"]]) db.prepare("INSERT INTO users(id,username,password_hash,full_name,role,area_id,is_active,created_at,updated_at) VALUES(?,?,?,?,?,?,1,?,?)").run(n, n, bcrypt.hashSync(mk, 4), n, r, r === "AREA_MANAGER" ? "KV" : null, now, now);
const user = { id: "gd_thu", userId: "gd_thu", username: "gd_thu", role: "DIRECTOR" };
let hong = 0, dat = 0;
const ok = (t, d, x = "") => {
  d ? dat++ : hong++;
  if (!d || process.env.DAI) log(`${d ? "DAT " : "HONG"} ${t}${x !== "" ? " | " + JSON.stringify(x)?.slice(0, 700) : ""}`);
};
const nhom = async (t, f) => {
  const a = hong;
  try {
    await f();
  } catch (e) {
    ok(t + " (văng lỗi)", false, e.stack?.split("\n").slice(0, 4).join(" "));
  }
  log(`-- ${t}: ${hong === a ? "đạt" : "CÓ LỖI"}`);
};
const H = ["STT", "NGÀY", "CHỦ HÀNG", "TUYẾN", "SỐ CONT", "BKS", "LOẠI", "DẦU", "TIỀN ĐƯỜNG", "NX NGOÀI", "PHÁT SINH", "CƯỚC RA", "CƯỚC VÀO", "ĐÃ TT", "TƯƠI", "GHI CHÚ", "NÂNG HẠ"];
const dong = (i, m, d = {}) => ({ STT: i, "NGÀY": `${String(i % 27 + 1).padStart(2, "0")}/${m}/2026`, "CHỦ HÀNG": "KHÁCH " + "ABCDE"[i % 5], "TUYẾN": i % 2 ? "HP - HN" : "HP - BN", "SỐ CONT": "ABCU" + (m * 1e5 + i + 1e6), BKS: "15C-111.1" + i % 3, "LOẠI": "40HC", "DẦU": 100, "TIỀN ĐƯỜNG": 5e5, "CƯỚC VÀO": 5e6 + i * 1e5, "TƯƠI": "CN 30 NGÀY", ...d });
const sheet = (ds2, tieu = H, them) => {
  const s = XLSX.utils.aoa_to_sheet([tieu, ...ds2.map((o) => tieu.map((h) => o[h] ?? null))]);
  them?.(s);
  return s;
}, wb = (o) => {
  const w = XLSX.utils.book_new();
  for (const [n, s] of Object.entries(o)) XLSX.utils.book_append_sheet(w, s, n);
  return XLSX.write(w, { type: "buffer", bookType: "xlsx" });
};
const sv = await new Promise((r) => {
  const s = app.listen(0, "127.0.0.1", () => r(s));
}), goc = `http://127.0.0.1:${sv.address().port}`, tk = {};
const api = async (ai, m, u, b) => {
  const f = b instanceof FormData, r = await fetch(goc + "/api/v1" + u, { method: m, headers: { ...f ? {} : { "content-type": "application/json" }, "idempotency-key": randomBytes(8).toString("hex"), ...tk[ai] ? { authorization: "Bearer " + tk[ai] } : {} }, body: f ? b : b && JSON.stringify(b) });
  return { ma: r.status, ...await r.json().catch(() => ({})) };
};
for (const n of ["gd_thu", "kt_thu", "tk_thu", "kv_thu"]) tk[n] = (await api("", "POST", "/auth/login", { username: n, password: mk })).data?.token;
const gui = (ai, b, ten = "KE HOACH.xlsx") => {
  const f = new FormData();
  f.append("file", new Blob([b]), ten);
  return api(ai, "POST", "/excel/sync/preview", f);
}, ap = (ai, p, s, o = {}) => api(ai, "POST", "/excel/sync/apply", { plan_id: p.plan_id, sheet: s, run_id: o.run_id ?? randomUUID(), confirm: false, choices: {}, ...o }), ds = () => {
  M.invalidateExcelMonthCache();
  return D.listEntity("trips").filter((t) => !t.is_cancelled);
}, tong = (k = "cuoc_goc") => ds().reduce((s, t) => s + (t[k] || 0), 0), cont = (c) => ds().find((t) => t.container_number === c), dem = (p, s) => p.sheets.find((x) => x.sheet === s)?.counts, muc = (p, k) => p.items.find((i) => i.key === k);
const BO = ["_version", "updated_at", "raw_data"];
const anh = () => JSON.stringify([ds().map((t) => Object.fromEntries(Object.entries(t).filter(([k, v]) => !BO.includes(k) && v !== null && v !== "" && v !== void 0).map(([k, v]) => [k, typeof v === "boolean" ? +v : v]).sort((a, b) => a[0] < b[0] ? -1 : 1))).sort((a, b) => a.id < b.id ? -1 : 1), db.prepare("SELECT trip_id,customer_name,advance_amount,refunded_amount FROM eir_advances ORDER BY trip_id").all(), db.prepare("SELECT id,json_extract(raw_data,'$.excel_base') b FROM trips ORDER BY id").all()]);
const sua = (a, f) => {
  const b = a.map((x) => ({ ...x }));
  f(b);
  return b;
};
await nhom("B15. chèn dòng làm lệch STT rồi sửa ô nhận dạng: hỏi, không nhân đôi", async () => {
  const k = (i, m, o = {}) => ({ ...dong(i, m), "CHỦ HÀNG": "KHÁCH LỆCH " + i, ...o }), fx = (m, a) => wb({ [`T${m}-26`]: sheet(a.map((x, i) => ({ ...x, STT: i + 1 }))) }), dsm = (m) => ds().filter((t) => t.trip_date?.startsWith("2026-" + String(m).padStart(2, "0")));
  const v6 = Array.from({ length: 8 }, (_, i) => k(i + 1, 6, i < 4 ? { "SỐ CONT": null } : {}));
  let p = (await gui("gd_thu", fx(6, v6))).data, r = await ap("gd_thu", p, "T6-26");
  ok("nền tháng 6", dsm(6).length === 8, r.error);
  const doi = sua(v6, (a) => {
    a[1]["SỐ CONT"] = "DIEU1234567";
    a[2]["CƯỚC VÀO"] = 88e5;
    a[5]["SỐ CONT"] = "SUAU7654321";
    a.unshift(k(20, 6, { "SỐ CONT": "MOIU0000001" }));
  });
  p = (await gui("gd_thu", fx(6, doi))).data;
  const s = p.sheets[0].counts, nghi = p.items.filter((i) => i.suspect);
  ok("chỉ 1 chuyến mới, 3 dòng được hỏi", s.new === 1 && nghi.length === 3 && nghi.every((i) => i.kind === "HELD"), [s, p.items.filter((i) => i.kind !== "SAME").map((i) => [i.key, i.kind, i.suspect?.trip_id])]);
  r = await ap("gd_thu", p, "T6-26");
  ok("ghi khi chưa trả lời: không nhân đôi", dsm(6).length === 9, [dsm(6).length, r.error]);
  r = await ap("gd_thu", p, "T6-26", { choices: Object.fromEntries(nghi.map((i) => [i.key, { suspect: "SAME" }])) });
  ok("chọn chuyến cũ: sửa đúng chuyến, vẫn 9", dsm(6).length === 9 && r.data?.updated === 3 && !!cont("DIEU1234567") && !!cont("SUAU7654321") && dsm(6).some((t) => t.cuoc_goc === 88e5), [r.error, r.data?.updated, dsm(6).length]);
  p = (await gui("gd_thu", fx(6, doi))).data;
  ok("đưa lại: không hỏi nữa", p.sheets[0].counts.same === 9, p.sheets[0].counts);
  const t5 = k(1, 5, { "CHỦ HÀNG": "KHÁCH TAY" });
  D.saveEntity("trips", null, { trip_date: "2026-05-02", customer_name: "KHÁCH TAY", route_name: t5["TUYẾN"], vehicle_plate: t5.BKS, cuoc_goc: 51e5, customer_payment_status: "CHUA_TT" }, null, user, "nhập tay");
  p = (await gui("gd_thu", fx(5, [t5, k(2, 5)]))).data;
  ok("chuyến nhập tay chưa có số cont: hỏi, không thêm bản thứ hai", p.sheets[0].counts.new === 1 && p.items.filter((i) => i.suspect).length === 1, [p.sheets[0].counts, p.items.map((i) => [i.key, i.kind])]);
  const n = p.items.find((i) => i.suspect);
  r = n && await ap("gd_thu", p, "T5-26", { choices: { [n.key]: { suspect: "NEW" } } });
  p = (await gui("gd_thu", fx(5, [t5, k(2, 5)]))).data;
  ok("chọn chuyến mới: thêm, lần sau không hỏi lại", dsm(5).length === 3 && p.sheets[0].counts.same === 2 && !p.items.some((i) => i.suspect), [r?.error, dsm(5).length, p.sheets[0].counts]);
});
await nhom("B16. nút hoàn tác ở màn cũ cũng gỡ trọn đợt mới", async () => {
  const v4 = Array.from({ length: 4 }, (_, i) => dong(i + 1, 4)), f4 = (a) => wb({ "T4-26": sheet(a) });
  let p = (await gui("gd_thu", f4(v4))).data, r = await ap("gd_thu", p, "T4-26");
  const g = anh();
  p = (await gui("gd_thu", f4([...sua(v4, (a) => {
    a[0]["TIỀN ĐƯỜNG"] = 77e4;
  }), dong(5, 4)]))).data;
  r = await ap("gd_thu", p, "T4-26");
  ok("đợt thêm 1, sửa 1", r.data?.added === 1 && r.data.updated === 1, r.error);
  const u = await api("gd_thu", "POST", `/excel/batches/${r.data?.batch_id}/rollback`, {});
  ok("hoàn tác từ màn cũ: về y như trước", u.ma === 200 && anh() === g, [u.ma, u.error, cont("ABCU1400001")?.tien_duong]);
});
await nhom("B17. ghi chuyến khác vào đúng dòng cũ: hỏi, không tự đè", async () => {
  const v3 = Array.from({ length: 4 }, (_, i) => dong(i + 1, 3)), f3 = (a) => wb({ "T3-26": sheet(a) });
  let p = (await gui("gd_thu", f3(v3))).data, r = await ap("gd_thu", p, "T3-26");
  const g = anh();
  p = (await gui("gd_thu", f3(sua(v3, (a) => {
    a[1]["SỐ CONT"] = "KHAC1234567";
    a[1]["CƯỚC VÀO"] = 91e5;
    a[2]["SỐ CONT"] = "SUAU1234567";
  })))).data;
  const c = p.sheets[0].counts, n = p.items.filter((i) => i.suspect);
  ok("đổi cả cont lẫn cước thì hỏi; chỉ đổi cont thì tự cập nhật", c.new === 0 && c.changed === 1 && c.missing === 0 && n.length === 1 && n[0].key === "T3-26#3", [c, p.items.map((i) => [i.key, i.kind])]);
  r = await ap("gd_thu", p, "T3-26", { choices: { "T3-26#3": { suspect: "NEW" } } });
  ok("chọn chuyến mới: thêm, chuyến cũ còn nguyên", cont("KHAC1234567")?.cuoc_goc === 91e5 && cont("ABCU1300002")?.cuoc_goc === 52e5, [r.error, r.data?.added]);
});
await nhom("B18. ô phơi ghi chữ có số tiền thì giữ lại; các ô đáng ngờ chỉ nhắc", async () => {
  const H2 = ["STT", "NGÀY", "CHỦ HÀNG", "TUYẾN", "SỐ CONT", "BKS", "LOẠI", "NÂNG", "PHÍ NÂNG", "HẠ", "PHÍ HẠ", "PHƠI NÂNG HẠ", "DẦU", "TIỀN ĐƯỜNG", "NX NGOÀI", "PHÁT SINH", "CƯỚC RA", "CƯỚC VÀO", "ĐÃ TT", "TƯƠI"];
  const g = (i, o = {}) => ({ STT: i, "NGÀY": `${10 + i}/04/2026`, "CHỦ HÀNG": "KHÁCH NHẮC " + i, "TUYẾN": "HP - HN", "SỐ CONT": "NHAC100000" + i, BKS: "15C-111.11", "LOẠI": "40HC", "NÂNG": "CẢNG A", "PHÍ NÂNG": 6e5, "HẠ": "BÃI B", "PHÍ HẠ": 4e5, "PHƠI NÂNG HẠ": 1e6, "TIỀN ĐƯỜNG": 3e5, "CƯỚC VÀO": 4e6, "ĐÃ TT": "ĐÃ TT", ...o });
  const v = [g(1, { "PHƠI NÂNG HẠ": "1tr2" }), g(2, { "PHƠI NÂNG HẠ": "K MẤT" }), g(3, { "CƯỚC VÀO": 36e4 }), g(4, { "SỐ CONT": "NHAC 88991" }), g(5, { "SỐ CONT": null }), g(6, { "ĐÃ TT": "ĐẪ TT" }), g(7, { "TƯƠI": "CHƯA" }), g(8, { "NX NGOÀI": "NHÀ XE B", "CƯỚC RA": 5e6 }), g(9, { "PHƠI NÂNG HẠ": 12e5 }), g(10, { "SỐ CONT": "NHAC1000010", "NGÀY": "19/03/2026" }), g(11, { "SỐ CONT": "NHAC 100001-1" }), g(12, { "SỐ CONT": "NHAC1000012", "PHƠI NÂNG HẠ": "PNH-0701" }), g(13, { "SỐ CONT": "NHAC1000013", "PHƠI NÂNG HẠ": "1.200.000 chưa về" })];
  const p = (await gui("gd_thu", wb({ "T4-26": sheet(v, H2) }))).data, r = await ap("gd_thu", p, "T4-26");
  const x = (n) => (E.parseSheetForSync({ buffer: wb({ "T4-26": sheet(v, H2) }), filename: "k.xlsx", sheetName: "T4-26" }).rows.find((o) => o.source_row === n + 1)?.issues || []).map((i) => i.level + ":" + i.field + (i.suggest ? "=" + i.suggest : "")).join();
  ok("chỉ ô phơi có số tiền bị giữ, 11 chuyến còn lại vẫn vào, kể cả ô ghi số phiếu", p.sheets[0].counts.held === 2 && p.sheets[0].counts.new === 11 && !cont("NHAC1000001"), [r.error, p.sheets[0].counts]);
  const mong = ["LOI:phoi=1200000", "", "NHAC:cuoc_goc", "NHAC:container_number", "NHAC:container_number", "NHAC:customer_payment_status", "NHAC:payment_terms", "NHAC:cuoc_ra", "NHAC:phoi", "NHAC:trip_date", "", "", "LOI:phoi=1200000"];
  ok("mỗi ô đúng một lời nhắc, K MẤT và cont có dấu cách không nhắc", mong.every((m, i) => x(i + 1) === m), mong.map((m, i) => [i + 1, m, x(i + 1)]).filter((a) => a[1] !== a[2]));
});
sv.close?.();
log(`KẾT QUẢ: ${dat} đạt, ${hong} hỏng`);
try {
  db.close?.();
  fs.rmSync(temp, { recursive: true, force: true });
} catch {
}
process.exit(hong ? 1 : 0);
